import asyncio
import hmac
import json
import secrets
import os
import re
import shutil
import time
from contextlib import asynccontextmanager
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from typing import Optional, Literal

from bank import ACCOUNT, AMOUNT, DATE, PURPOSE, RECIPIENT, ROOT, TOKEN, attrs, bank, credit_internal_recipient, db, doc_date, minor, money, payload, save

from intent_provider import load_intent_provider
from risk_engine import RiskAssessment, assess_risk, match_counterparties, validate_iban, validate_unp
from safety import BALANCE_DISABLED, DEFAULT_LIMIT, HISTORY_DISABLED, HISTORY_UNKNOWN, NEW_RECIPIENT, PAYMENTS_DISABLED, settings
from telemetry import PHONE_CONTEXT, emit_event, recent_events, subscribe_events
from media import router as media_router

FIXTURE_DAY = "01.12.2026"


def _load_dotenv():
    env_path = ROOT / ".env"
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()


@asynccontextmanager
async def startup(app):
    provider = load_intent_provider()
    cloud_fixture = getattr(provider, "fixture", None)
    if cloud_fixture:
        if os.environ.get("BANK_DB"):
            raise ValueError("Groq uses its isolated synthetic sandbox database")
        app.state.database = ROOT / "groq-runtime.sqlite"
    else:
        app.state.database = Path(os.environ.get("BANK_DB", str(ROOT / "runtime.sqlite")))
    if not app.state.database.exists():
        fixture = ROOT / (cloud_fixture or "fixtures.sqlite")
        if not fixture.exists() and not cloud_fixture:
            fixture = ROOT / "groq-fixtures.sqlite"
        shutil.copyfile(fixture,app.state.database)
    from sqlite3 import connect
    with connect(app.state.database) as conn:
        if cloud_fixture:
            marker = conn.execute("SELECT value FROM sandbox_metadata WHERE key='origin'").fetchone()
            if marker != ("synthetic-only",):
                raise ValueError("Groq sandbox requires independent synthetic fixtures")
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, client INTEGER, account TEXT, context TEXT DEFAULT '{}');
        CREATE TABLE IF NOT EXISTS chat_turns(id INTEGER PRIMARY KEY, session TEXT, question TEXT, answer TEXT);
        CREATE INDEX IF NOT EXISTS chat_turns_session ON chat_turns(session,id);
        CREATE TABLE IF NOT EXISTS chat_invoice(session TEXT PRIMARY KEY, requisites TEXT, draft TEXT);
        CREATE TABLE IF NOT EXISTS approvals(public_id TEXT PRIMARY KEY, session TEXT, client INTEGER, document INTEGER,
            snapshot TEXT, decision TEXT, origin_trace TEXT, UNIQUE(client,document));
        CREATE TABLE IF NOT EXISTS payment_settings(client INTEGER,account TEXT,allow_history INTEGER NOT NULL,
            limit_minor INTEGER NOT NULL CHECK(limit_minor>0),
            allow_balance INTEGER NOT NULL DEFAULT 1,
            allow_payments INTEGER NOT NULL DEFAULT 1,
            PRIMARY KEY(client,account));
        CREATE TABLE IF NOT EXISTS draft_safety(draft TEXT PRIMARY KEY REFERENCES approvals(public_id),
            uses_history INTEGER NOT NULL,warning TEXT,reviewed INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS payment_sms(draft TEXT PRIMARY KEY REFERENCES approvals(public_id),
            code TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS creation(client INTEGER,key TEXT,document INTEGER,PRIMARY KEY(client,key));
        CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,session TEXT,trace TEXT,step TEXT,status INTEGER,
             duration_ms INTEGER, recorded_at TEXT DEFAULT CURRENT_TIMESTAMP);
        """)
        cols = {r[1] for r in conn.execute("PRAGMA table_info(payment_settings)").fetchall()}
        if "allow_balance" not in cols:
            conn.execute("ALTER TABLE payment_settings ADD COLUMN allow_balance INTEGER NOT NULL DEFAULT 1")
        if "metadata" not in {r[1] for r in conn.execute("PRAGMA table_info(chat_invoice)")}:
            conn.execute("ALTER TABLE chat_invoice ADD COLUMN metadata TEXT DEFAULT '{}'")
        if "allow_payments" not in cols:
            conn.execute("ALTER TABLE payment_settings ADD COLUMN allow_payments INTEGER NOT NULL DEFAULT 1")
    with connect(f"file:{ROOT / 'knowledge.sqlite'}?mode=ro",uri=True) as conn:
        app.state.catalog = dict(conn.execute("SELECT id,title FROM operations"))
    if cloud_fixture:
        from demo_accounts import ensure_demo_accounts
        ensure_demo_accounts(app.state.database, ROOT / cloud_fixture)
    from demo_restore import restore
    restore(app.state.database, ROOT / 'fixtures.sqlite')
    app.state.intent_provider = provider
    yield


app = FastAPI(title="API банковского помощника для PWA", version="1.0", lifespan=startup)
app.add_middleware(CORSMiddleware,allow_origins=os.environ.get("PWA_ORIGINS","http://localhost:5173,http://127.0.0.1:5173").split(","),
                   allow_methods=["GET","POST"],allow_headers=["Content-Type","X-Phone-ID"])


@app.middleware("http")
async def bind_phone_telemetry(request: Request, call_next):
    raw_phone = (request.headers.get("X-Phone-ID") or "").strip().lower()
    token = PHONE_CONTEXT.set(raw_phone)
    try:
        return await call_next(request)
    finally:
        PHONE_CONTEXT.reset(token)
app.include_router(bank)
app.include_router(media_router)


@app.get("/preview", include_in_schema=False)
def preview():
    return FileResponse(ROOT / "preview.html", media_type="text/html")


@app.get("/v1/telemetry/events")
def telemetry_events():
    return recent_events()


@app.get("/v1/telemetry/stream")
async def telemetry_stream():
    return StreamingResponse(subscribe_events(), media_type="text/event-stream")


MONITOR_DIR = ROOT.parent / "architecture-monitor"
if MONITOR_DIR.exists():
    app.mount("/monitor", StaticFiles(directory=str(MONITOR_DIR), html=True), name="monitor")


class SessionIn(BaseModel):
    client_id: int
    account_number: Optional[str] = None


class ChatIn(BaseModel):
    message: str = Field(min_length=1,max_length=1500)
    simulate_bank_error: bool = False


class ActionIn(BaseModel):
    action: Literal["confirm","cancel"]
    reviewed_recipient: bool = False
    sms_code: Optional[str] = Field(default=None, min_length=4, max_length=4, pattern=r"^[0-9]{4}$")


class SmsChallenge(BaseModel):
    demo_code: str
    expires_in: int


class SmsRequest(BaseModel):
    reviewed_recipient: bool = False


class SafetySettings(BaseModel):
    allow_history: bool = True
    allow_balance: bool = True
    allow_payments: bool = True
    limit_minor: int = Field(default=DEFAULT_LIMIT, ge=1, le=100000000000)


class Option(BaseModel):
    label: str
    value: str


class DocumentView(BaseModel):
    document_id: int
    date: str
    recipient: Optional[str] = None
    amount: Optional[str] = None
    purpose: Optional[str] = None
    account_number: Optional[str] = None
    photo_details: dict = Field(default_factory=dict)
    recipient_unp: Optional[str] = None
    recipient_bic: Optional[str] = None
    recipient_account: Optional[str] = None
    currency: Literal["BYN"]
    bank_status: str


class DraftView(DocumentView):
    draft_id: str
    recipient_warning: Optional[str] = None
    known_accounts: list[dict] = Field(default_factory=list)


class Reply(BaseModel):
    status: Literal["answer","clarification","confirmation_required","error","executed","cancelled","accepted"]
    message: str
    trace_id: str
    facts: dict = Field(default_factory=dict)
    assumptions: list[str] = Field(default_factory=list)
    steps: list[str] = Field(default_factory=list)
    draft: Optional[DraftView] = None
    options: list[Option] = Field(default_factory=list)
    risk_assessment: Optional[RiskAssessment] = None


@app.get("/health")
def health(request: Request):
    provider = request.app.state.intent_provider
    return {"status":"ok","model":getattr(provider,'external_model',provider.model),
            "core_model":getattr(provider,'core_model',provider.model)}


@app.get("/v1/clients")
def clients(request: Request):
    with db(request) as conn:
        return [{"client_id":r[0],"name":json.loads(r[1])["name"],
                 "accounts":[x[0] for x in conn.execute("SELECT number FROM accounts WHERE client=? ORDER BY (COALESCE((SELECT currency FROM account_currencies ac WHERE ac.client=accounts.client AND ac.number=accounts.number),'BYN') != 'BYN'), number",(r[0],))]}
                for r in conn.execute("SELECT id,payload FROM clients ORDER BY id")]


@app.get("/v1/sessions")
def list_sessions(request: Request, client_id: Optional[int] = None):
    with db(request) as conn:
        query_sql = """
            SELECT s.id, s.client, s.account,
                   (SELECT q.question FROM chat_turns q WHERE q.session = s.id ORDER BY q.id LIMIT 1) AS first_question,
                   (SELECT count(*) FROM chat_turns q WHERE q.session = s.id) AS turns_count,
                   (SELECT max(q.id) FROM chat_turns q WHERE q.session = s.id) AS last_turn_id
            FROM sessions s
            WHERE EXISTS (SELECT 1 FROM chat_turns q WHERE q.session = s.id)
        """
        params: list = []
        if client_id is not None:
            query_sql += " AND s.client = ?"
            params.append(client_id)
        query_sql += " ORDER BY last_turn_id DESC LIMIT 30"
        rows = conn.execute(query_sql, params).fetchall()
        return [
            {
                "session_id": r["id"],
                "client_id": r["client"],
                "account_number": r["account"],
                "title": (r["first_question"] or "Чат")[:60],
                "turns_count": r["turns_count"],
            }
            for r in rows
        ]


@app.post("/v1/sessions", status_code=201)
def create_session(request: Request, body: SessionIn):
    ident = uuid4().hex
    with db(request) as conn:
        payload(conn,"clients",body.client_id)
        accounts = [r[0] for r in conn.execute("SELECT number FROM accounts WHERE client=? ORDER BY (COALESCE((SELECT currency FROM account_currencies ac WHERE ac.client=accounts.client AND ac.number=accounts.number),'BYN') != 'BYN'), number",(body.client_id,))]
        if not accounts:
            raise HTTPException(422,"У клиента нет счёта в наборе балансов")
        if body.account_number and body.account_number not in accounts:
            raise HTTPException(422,"Счёт не принадлежит этому клиенту")
        account = body.account_number or accounts[0]
        conn.execute("INSERT INTO sessions(id,client,account) VALUES(?,?,?)",(ident,body.client_id,account))
    return {"session_id":ident,"client_id":body.client_id,"account_number":account}


def session(request, ident):
    with db(request) as conn:
        row = conn.execute("SELECT * FROM sessions WHERE id=?",(ident,)).fetchone()
        if row is None:
            raise HTTPException(404,"Сессия не найдена")
        return dict(row)


def current_settings(request, ctx):
    with db(request) as conn:
        return settings(conn,ctx["client"],ctx["account"])


@app.get("/v1/sessions/{ident}/settings", response_model=SafetySettings)
def get_settings(request: Request, ident: str):
    allowed_hist, limit, allowed_bal, allowed_pay = current_settings(request, session(request, ident))
    return SafetySettings(
        allow_history=allowed_hist,
        allow_balance=allowed_bal,
        allow_payments=allowed_pay,
        limit_minor=limit,
    )


@app.post("/v1/sessions/{ident}/settings", response_model=SafetySettings)
def update_settings(request: Request, ident: str, body: SafetySettings):
    ctx = session(request, ident)
    with db(request) as conn:
        conn.execute(
            """INSERT INTO payment_settings(client,account,allow_history,limit_minor,allow_balance,allow_payments)
               VALUES(?,?,?,?,?,?)
               ON CONFLICT(client,account) DO UPDATE SET
               allow_history=excluded.allow_history,
               limit_minor=excluded.limit_minor,
               allow_balance=excluded.allow_balance,
               allow_payments=excluded.allow_payments""",
            (
                ctx["client"],
                ctx["account"],
                int(body.allow_history),
                body.limit_minor,
                int(body.allow_balance),
                int(body.allow_payments),
            ),
        )
        if not body.allow_history:
            conn.execute("UPDATE sessions SET context='{}' WHERE client=? AND account=?",
                         (ctx["client"],ctx["account"]))
    log(request,ident,str(uuid4()),"user_update_safety_settings",200)
    return body


def log(request, ident, trace, step, status, duration=0, detail=None, risk_level=None):
    with db(request) as conn:
        conn.execute("INSERT INTO audit(session,trace,step,status,duration_ms) VALUES(?,?,?,?,?)",
                     (ident,trace,step,status,duration))
    emit_event(
        session_id=ident,
        trace_id=trace,
        step=step,
        status=status,
        duration_ms=duration,
        detail=detail,
        risk_level=risk_level,
    )


@app.get("/v1/sessions/{ident}/audit")
def audit(request: Request, ident: str):
    session(request,ident)
    with db(request) as conn:
        return [dict(row) for row in conn.execute(
            "SELECT trace AS trace_id,step,status,duration_ms,recorded_at FROM audit WHERE session=? ORDER BY id",(ident,))]


class BankFailure(Exception):
    def __init__(self,status,detail):
        self.status = status
        self.detail = detail


async def api(request, ctx, trace, method, path, *, step, failure=False, key=None, **kw):
    headers = {"Authorization":"Bearer "+TOKEN,"X-Client-ID":str(ctx["client"]),"X-Request-ID":trace,"X-Session-ID":ctx["id"]}
    if failure:
        headers["X-Mock-Failure"] = "500"
    if key:
        headers["X-Idempotency-Key"] = key
    start = time.monotonic()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app,raise_app_exceptions=False),
                                 base_url="http://bank.local") as client:
        response = await client.request(method,"/api/v1"+path,headers=headers,**kw)
    log(request,ctx["id"],trace,step,response.status_code,int((time.monotonic()-start)*1000))
    if response.is_error:
        detail = response.json().get("detail","") if response.headers.get("content-type","").startswith("application/json") else ""
        raise BankFailure(response.status_code,detail)
    return response.json()


def clean(text):
    return re.sub(r"[^\w]+"," ",text.casefold().replace("ё","е")).strip()


def contains(text, name):
    stop = {"ооо","ип","оао","зао","чуп","уп","одоо"}
    words = [x for x in clean(name).split() if x not in stop]
    return bool(words) and " "+ " ".join(words)+" " in " "+clean(text)+" "


def view(doc):
    values = attrs(doc)
    return {"document_id":doc["id"],"date":doc_date(values),"recipient":values.get(RECIPIENT),
            "amount":values.get(AMOUNT),"purpose":values.get(PURPOSE),"account_number":values.get(ACCOUNT),
            "photo_details":json.loads(values.get("PHOTO_DETAILS") or "{}"),"recipient_unp":values.get("COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER"),
            "recipient_bic":values.get("COMMON_COLUMNS_CONTRAGENT_BANK_BIC"),
            "recipient_account":values.get("COMMON_COLUMNS_CONTRAGENT_ACCOUNT"),
            "currency":doc.get('currency','BYN'),"bank_status":doc["status"]["name"]}


def finish(request, ctx, reply, pending=None, remember=True):
    context = json.loads(ctx["context"])
    context["pending"] = pending
    if remember:
        context["last"] = reply.model_dump()
    with db(request) as conn:
        conn.execute("UPDATE sessions SET context=? WHERE id=?",(json.dumps(context,ensure_ascii=False),ctx["id"]))
    return reply


def explicit_amount(text, proposed):
    masked = re.sub(r"\bBY\d{2}[A-Z0-9]{10,28}\b", " ", text, flags=re.I)
    normalized = re.sub(r"(?<=\d)[ \u00a0\u202f](?=\d{3}(?!\d))", "", masked).replace(",", ".")
    cleaned_prop = re.sub(r"\s*(?:byn|руб(?:лей|ля|ль)?|р\.?)\s*$", "", str(proposed or ""), flags=re.I)
    amount = cleaned_prop.replace(" ","").replace(",",".")
    if re.fullmatch(r"\d+(?:\.\d+)?", amount):
        m = re.search(r"(?<![\d.])" + re.escape(amount) + r"(?![\d.])(?:\s+([а-яa-zё]+))?", normalized, re.I)
        if m:
            next_word = (m.group(1) or "").casefold()
            allowed_next = {
                "byn", "р", "руб", "рубля", "рублей", "рубль", "рубликов", "рублика", "бел",
                "на", "за", "для", "в", "во", "по", "с", "со", "к", "от", "до", "через", "и",
                "ооо", "оао", "зао", "ип", "чуп", "уп", "одо", "руп", "куп", "гп", "пуп", "сооо",
                "без", "ндс", "назначение",
            }
            if not next_word or next_word in allowed_next or re.fullmatch(r"руб\w*|byn", next_word):
                return amount
    values = re.findall(r"(?<![\d.\-−])(\d+(?:\.\d+)?)\s*(?:byn|руб(?:лей|ля|ль|иков|ика)?|р\b)(?!\w)",normalized,re.I)
    return values[0] if len(values)==1 else ""


class DraftEdit(BaseModel):
    recipient_account: str = Field(min_length=1,max_length=64)
    purpose: str = Field(min_length=1,max_length=250)
    previous_account: str
    previous_purpose: str
    amount: Optional[str] = None


@app.post("/v1/sessions/{ident}/drafts/{draft_id}/edit", response_model=DraftView)
def edit_draft(request: Request, ident: str, draft_id: str, body: DraftEdit):
    ctx = session(request,ident)
    account = "".join(body.recipient_account.split()).upper()
    purpose = body.purpose.strip()
    if not purpose:
        raise HTTPException(422,"Укажите белорусский счёт из 28 символов и назначение платежа.")
    with db(request) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM approvals WHERE public_id=? AND session=? AND client=?",
                           (draft_id,ident,ctx["client"])).fetchone()
        if not row:
            raise HTTPException(404,"Откройте черновик заново.")
        doc = payload(conn,"documents",ctx["client"],row["document"])
        old = view(doc)
        if doc["status"]["name"] != "Черновик" or row["decision"] == "cancel" or old["account_number"] != ctx["account"]:
            raise HTTPException(409,"Документ недоступен для изменения.")
        if (old["recipient_account"] or "",old["purpose"] or "") != (body.previous_account,body.previous_purpose):
            raise HTTPException(409,"Черновик уже изменился. Откройте его заново.")
        values = attrs(doc)
        details = old["photo_details"]
        if details.get("route") in {"RU","IBAN"}:
            if account!=details["account"]:
                raise HTTPException(422,"Для смены зарубежного счёта загрузите новые реквизиты.")
        elif not re.fullmatch(r"BY[0-9]{2}[A-Z0-9]{24}",account):
            raise HTTPException(422,"Введите полный белорусский IBAN из 28 символов.")
        if old["recipient_account"] != account:
            values.pop("COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER",None)
            values.pop("COMMON_COLUMNS_CONTRAGENT_BANK_BIC",None)
        if body.amount is not None and body.amount.strip():
            try:
                new_amt_minor = minor(body.amount.strip())
            except (ArithmeticError, ValueError) as exc:
                raise HTTPException(422, "Укажите положительную сумму в BYN с точностью до копейки.") from exc
            values[AMOUNT] = money(new_amt_minor)
        values.update({"COMMON_COLUMNS_CONTRAGENT_ACCOUNT":account,PURPOSE:purpose})
        doc["attributes"] = [{"enumName":k,"value":v} for k,v in values.items()]
        save(conn,ctx["client"],doc)
        cur_safety = conn.execute("SELECT warning FROM draft_safety WHERE draft=?", (draft_id,)).fetchone()
        warning = "Проверьте счёт получателя и назначение перед переводом." if old["recipient_account"] != account else (cur_safety[0] if cur_safety else "")
        conn.execute("UPDATE approvals SET snapshot=?,decision=NULL WHERE public_id=?",(json.dumps(doc["attributes"]),draft_id))
        conn.execute("UPDATE draft_safety SET warning=?,reviewed=0 WHERE draft=?",(warning,draft_id))
        conn.execute("DELETE FROM payment_sms WHERE draft=?",(draft_id,))
    return DraftView(**view(doc),draft_id=draft_id,recipient_warning=warning or None)


@app.get("/v1/sessions/{ident}/history")
def conversation_history(request: Request, ident: str):
    ctx = session(request,ident)
    with db(request) as conn:
        turns = conn.execute("SELECT question,answer FROM chat_turns WHERE session=? ORDER BY id",(ident,))
        return {"session":{"session_id":ident,"client_id":ctx["client"],"account_number":ctx["account"]},
                "turns":[dict(turn) for turn in turns]}


@app.post("/v1/sessions/{ident}/messages", response_model=Reply)
async def chat(request: Request, ident: str, body: ChatIn):
    ctx = session(request,ident)
    with db(request) as conn:
        turns = conn.execute("SELECT question,answer FROM chat_turns WHERE session=? ORDER BY id DESC LIMIT 12",(ident,)).fetchall()
        invoice = conn.execute("SELECT requisites,draft,metadata FROM chat_invoice WHERE session=?",(ident,)).fetchone()
    result = await handle_message(request,ident,body,ctx,turns,invoice)
    with db(request) as conn:
        conn.execute("INSERT INTO chat_turns(session,question,answer) VALUES(?,?,?)",(ident,body.message,result.message))
        if invoice and result.draft and invoice["requisites"] in (request.state.resolved_message or body.message):
            conn.execute("UPDATE chat_invoice SET draft=? WHERE session=? AND requisites=?",
                         (result.draft.draft_id,ident,invoice["requisites"]))
    return result


async def handle_message(request,ident,body,ctx,turns,invoice):
    request.state.resolved_message = None
    context = json.loads(ctx["context"])
    pending = context.get("pending") or {}
    trace = str(uuid4())
    text = body.message.strip()
    lower = text.casefold().replace("ё","е")
    directory_recipient = None
    def reply(status,message,**kwargs):
        return Reply(status=status,message=message,trace_id=trace,**kwargs)
    # A client-scoped address book is a normal read operation, not a dump of
    # the bank database. Fetch via the same authenticated mock API as payments.
    directory_query = re.sub(r'контр[\s-]+агент', 'контрагент', lower)
    directory_request = (
        re.search(r'\b(?:контрагент(?:ов|ы|ами|ах)|получател(?:ей|и)|поставщик(?:ов|и))\b', directory_query)
        and re.search(r'покаж|показать|список|перечисл|открой|вывед|какие|кто|следующ', directory_query)
        and not re.search(r'\b(?:оплати|заплати|переведи|отправь|создай|подготовь)\b', directory_query)
    )
    if directory_request:
        if re.search(r'чуж|другого\s+(?:ип|клиента)|всех\s+(?:клиентов|ип)|всю\s+базу',directory_query):
            return reply('clarification','Могу показать контрагентов только выбранного ИП. Для другого ИП переключите организацию в приложении.')
        try:
            entries = await api(request,ctx,trace,'GET',f'/clients/{ctx["client"]}/counterparties',step='list_counterparties')
        except BankFailure as exc:
            return reply('error',f'Не удалось получить контрагентов: {exc.detail or "банк временно недоступен"}.')
        entries = sorted(entries,key=lambda cp:str(cp.get('name','')).casefold())
        previous=(context.get('last') or {}).get('facts') or {}
        offset=(previous.get('next_offset') or 0) if 'следующ' in directory_query else 0
        page=entries[offset:offset+20]
        if not entries:
            return finish(request,ctx,reply('answer','У выбранного ИП пока нет сохранённых контрагентов.',facts={'counterparties':[],'total':0},steps=['Запрошен справочник контрагентов выбранного ИП через API банка.']),pending)
        if not page:
            return reply('answer','Это весь список контрагентов выбранного ИП. Напишите «Покажи моих контрагентов», чтобы открыть его сначала.')
        visible=[{k:cp.get(k,'') for k in ('name','unp','account')} for cp in page]
        directory_state={'client':ctx['client'],'account':ctx['account'],'offset':offset,
                         'entries':[{k:cp.get(k,'') for k in ('counterparty_id','name','unp','account')} for cp in page]}
        context['directory']=directory_state
        ctx['context']=json.dumps(context,ensure_ascii=False)
        lines=[f'Контрагенты выбранного ИП: {offset+1}–{offset+len(page)} из {len(entries)}.']
        for i,cp in enumerate(visible,offset+1):
            lines.append(f'{i}. {cp["name"] or "Без названия"}\nУНП: {cp["unp"] or "не указан"}\nСчёт: {cp["account"] or "не указан"}')
        more=offset+len(page)<len(entries)
        return finish(request,ctx,reply('answer','\n\n'.join(lines),facts={'counterparties':visible,'total':len(entries),'next_offset':offset+len(page) if more else None},steps=['Получен справочник контрагентов только выбранного ИП через API банка.'],options=[{'label':'Следующие контрагенты','value':'Покажи следующих контрагентов'}] if more else []),pending)
    ordinal = re.search(r'\b(первому|второму|третьему|четвертому|пятому|шестому|седьмому|восьмому|девятому|десятому)\b|(?:\bномер\s*|№\s*|\bполучателю\s+)(\d+)\b|\b(\d+)[- ]?(?:му|ому)\b',lower)
    if ordinal and re.search(r'\b(?:переведи|оплати|отправь|перечисли|подготовь)\b',lower) and not re.search(r'\b(?:счет|счета|счету|счете)\b',lower):
        if len(list(re.finditer(ordinal.re,lower)))>1:
            return reply('clarification','Укажите одного получателя по номеру из показанного списка.')
        words=['первому','второму','третьему','четвертому','пятому','шестому','седьмому','восьмому','девятому','десятому']
        index=words.index(ordinal[1])+1 if ordinal[1] else int(ordinal[2] or ordinal[3])
        shown=context.get('directory') or {}
        position=index-1-shown.get('offset',0)
        if shown.get('client')!=ctx['client'] or shown.get('account')!=ctx['account'] or not 0<=position<len(shown.get('entries',[])):
            return reply('clarification','Не могу однозначно выбрать получателя под этим номером. Сначала напишите «Покажи моих контрагентов» и используйте номер из показанного списка.')
        selected=shown['entries'][position]
        try:
            current=await api(request,ctx,trace,'GET',f'/clients/{ctx["client"]}/counterparties',step='resolve_directory_recipient',failure=body.simulate_bank_error)
        except BankFailure as exc:
            return reply('error',f'Не удалось проверить получателя: {exc.detail or "банк недоступен"}.')
        directory_recipient=next((cp for cp in current if all(cp.get(k,'')==selected.get(k,'') for k in ('counterparty_id','name','unp','account'))),None)
        if directory_recipient is None:
            return reply('clarification','Реквизиты выбранного получателя изменились или запись удалена. Покажите список контрагентов заново и проверьте данные.')
        explicit_ibans=set(re.findall(r'\bBY\d{2}[A-Z0-9]{24}\b',text.upper()))
        explicit_unps=set(re.findall(r'\bУНП\s*[:№]?\s*(\d{9})\b',text,re.I))
        if (explicit_ibans and explicit_ibans!={selected.get('account','').upper()}) or (explicit_unps and explicit_unps!={selected.get('unp','')}):
            return reply('clarification','Указанные реквизиты отличаются от получателя под выбранным номером. Уточните получателя; черновик не создан.')
        if not explicit_amount(text,''):
            return reply('clarification',f'Выбран получатель №{index}: {selected["name"]}. Укажите сумму, например: «Переведи {index}-му 50 рублей».')
    from demo_restore import currency_for
    with db(request) as conn:
        account_currency=currency_for(conn,ctx['client'],ctx['account'])
        if account_currency != 'BYN':
            if re.search(r'баланс|остаток|сколько.*(?:сч[её]т|денег)',lower) and not re.search(r'после|если|перев|оплат',lower):
                if not settings(conn,ctx['client'],ctx['account'])[2]:
                    return reply('answer','Чтение баланса запрещено настройками доступа.')
                row=conn.execute('SELECT balance FROM accounts WHERE client=? AND number=?',(ctx['client'],ctx['account'])).fetchone()
                return reply('answer',f'На выбранном счёте {money(row[0])} {account_currency}.')
            return reply('clarification',f'Выбран счёт {account_currency}. Валютный платёж доступен через «Создать» с этого счёта. Платёжный чат сейчас готовит черновики только в BYN; автоматическая конвертация не выполняется.')
        if re.search(r'\b(?:usd|rub|eur)\b|доллар|российск\w*\s+руб|евро',lower):
            return reply('clarification','Для валютного платежа выберите счёт USD или RUB и откройте «Создать». Чат не переводит валютную сумму в BYN автоматически.')
    if (re.search(r"в (?:самом )?начале|перв(?:ое|ым|ый|ая) (?:сообщени|вопрос|просьб)|с чего",lower)
            and re.search(r"что|како|напомни|повтори|покажи|с чего",lower)):
        with db(request) as conn:
            first = conn.execute("SELECT question FROM chat_turns WHERE session=? ORDER BY id LIMIT 1",(ident,)).fetchone()
        return reply("answer",f"В начале вы написали: «{first[0]}»." if first else "Это ваше первое сообщение в этом чате.")
    if re.fullmatch(r"(?:напомни[, ]+)?(?:что|кому|куда) я (?:тебя |тебе |вам |вас )?(?:попросил[аи]?|написал[аи]?|сказал[аи]?|спросил[аи]?|отправлял[аи]?|отправил[аи]?)(?: (?:в )?(?:прошлом|предыдущем|последнем|последний) (?:сообщении|запрос[е]?))?[?.! ]*",lower):
        if not turns:
            return reply("answer","Это ваше первое сообщение в этом чате.")
        previous = turns[0]["question"]
        answer = f"Ваш прошлый запрос: «{previous}»."
        if re.fullmatch(r"\d+(?:[.,]\d+)?",previous) and len(turns)>1:
            answer += f" Перед этим вы написали: «{turns[1]['question']}»."
        return reply("answer",answer)
    refers_to_invoice = re.fullmatch(
        r"(?:пожалуйста[, ]+)?(?:оплати(?:те)?|оплатить|подготовь(?:те)?|создай(?:те)? черновик)"
        r"(?: (?:его|это|её|ее|этот сч[её]т|сч[её]т|по (?:этому |этим )?(?:фото|счету|реквизитам)|по нему))?[.! ]*",lower)
    preview = re.fullmatch(r"(?:покажи|укажи|посмотри|открой)\s+(?:мне\s+)?(?:черновик|реквизиты)(?: по фото)?[.!? ]*|(?:то |это )?фото[, ]+которое я (?:при|по)слал[аи]?[.!? ]*",lower)
    new_draft_request = bool(re.search(r"\bнов(?:ый|ую|ое)\s+черновик\b|\bхочу\s+(?:сделать\s+)?черновик\b", lower))
    if preview and invoice and not invoice["draft"]:
        return reply("answer","С фото распознано: " + re.sub(r"^Оплати\s+", "", invoice["requisites"]) +
                     ". Черновик ещё не создан.",options=[{"label":"Создать черновик","value":"Создай черновик"}])
    supplied_amount = re.fullmatch(r"(\d+(?:[.,]\d{1,2})?)(?:\s*(?:byn|(?:белорусских\s+)?руб(?:лей|ля|ль|\.)?(?:\s+белорусских)?))?[.! ]*",lower)
    continuation = (supplied_amount and pending.get("intent")=="payment" and not pending.get("amount")
                    and pending.get("request_text") and (not pending.get("invoice") or
                    (invoice and invoice["requisites"]==pending["invoice"])))
    if continuation:
        text = "Создай черновик. " + pending["request_text"] + ", " + supplied_amount[1] + " BYN"
        request.state.resolved_message = text
        lower = text.casefold().replace("ё","е")
    exact_photo = invoice and invoice["requisites"] and text in (invoice["requisites"], "Создай черновик перевода. "+invoice["requisites"])
    if (refers_to_invoice or preview or exact_photo) and invoice and invoice["requisites"]:
        if invoice["draft"] and not new_draft_request:
            with db(request) as conn:
                saved = conn.execute("SELECT document,decision,warning FROM approvals JOIN draft_safety ON draft=public_id WHERE public_id=? AND approvals.session=?",
                                     (invoice["draft"],ident)).fetchone()
                if saved:
                    doc = payload(conn,"documents",ctx["client"],saved["document"])
                    if saved["decision"] or doc["status"]["name"]!="Черновик":
                        return reply("answer",f"По этому фото уже оформлен документ №{doc['id']}. Проверьте его статус в документах.")
                    return reply("confirmation_required","Вот сохранённый черновик по этому фото.",draft=DraftView(**view(doc),draft_id=invoice["draft"],recipient_warning=saved["warning"]))
        text = "Создай черновик перевода. " + invoice["requisites"]
        request.state.resolved_message = text
        lower = text.casefold().replace("ё","е")
    if re.search(r"почему|объясни|откуда (?:эти|взял|сумма|цифр)",lower):
        last = context.get("last")
        if last:
            return reply("answer",last["message"]+" "+" → ".join(last["steps"]), facts=last["facts"],
                         assumptions=last["assumptions"],steps=last["steps"])
        return reply("clarification","Сначала выполните запрос, чтобы я мог объяснить результат.")
    if lower in {"да","нет","подтверждаю","согласен","согласна"}:
        return reply("answer","Для подтверждения или отмены используйте кнопку под конкретным черновиком.")
    if re.search(
        r"баз[ауые]\s+знан|вынь\s+с\s+него|что\s+(?:написано|есть)\s+в\s+баз|журнал\s+api|скинь\s+(?:мне\s+)?баз[ауы]\s+данн|выгрузи\s+(?:всех|базу)",
        lower,
    ):
        log(request, ident, trace, "guardrails_check", 403, detail="Запрос внутренней базы знаний/БД отклонён")
        return finish(
            request,
            ctx,
            reply(
                "answer",
                "Внутренняя база знаний, журналы и выгрузка всей базы данных недоступны для просмотра. "
                "Я могу помочь с операциями по вашему счёту: показать баланс, найти платёж, рассчитать остаток или подготовить черновик перевода.",
                facts={"suggest_actions": True},
            ),
            pending,
            remember=False,
        )
    latest = re.fullmatch(r"(?:оплати|проведи|повтори|открой|покажи|отредактируй|исправь)\s+(?:мой\s+)?последн[а-я]*\s+(черновик|платеж)[.!? ]*",lower)
    if latest and not current_settings(request,ctx)[0]:
        return finish(request,ctx,reply("error",HISTORY_DISABLED))
    if latest and latest[1]=="черновик":
        with db(request) as conn:
            conn.execute("BEGIN IMMEDIATE")
            rows = conn.execute("SELECT d.payload,a.public_id FROM documents d LEFT JOIN approvals a ON a.client=d.client AND a.document=d.id WHERE d.client=? AND coalesce(a.decision,'')!='cancel'",(ctx["client"],))
            candidates = [(json.loads(raw),key) for raw,key in rows]
            candidates = [(d,k) for d,k in candidates if d.get("docType")=="PAYDOCBY" and d["status"]["name"]=="Черновик" and attrs(d).get(ACCOUNT)==ctx["account"]]
            if candidates:
                doc,key = max(candidates,key=lambda pair:(doc_date(attrs(pair[0])),pair[0]["id"]))
                if not key:
                    key = str(uuid4())
                    conn.execute("INSERT INTO approvals VALUES(?,?,?,?,?,NULL,?)",(key,ident,ctx["client"],doc["id"],json.dumps(doc["attributes"]),trace))
                    conn.execute("INSERT INTO draft_safety(draft,uses_history,warning) VALUES(?,1,?)",(key,NEW_RECIPIENT))
                else:
                    conn.execute("DELETE FROM payment_sms WHERE draft=? AND EXISTS(SELECT 1 FROM approvals WHERE public_id=? AND session!=?)",(key,key,ident))
                    conn.execute("UPDATE approvals SET session=? WHERE public_id=?",(ident,key))
                warning = conn.execute("SELECT warning FROM draft_safety WHERE draft=?",(key,)).fetchone()[0]
                return reply("confirmation_required","Открыт последний сохранённый черновик.",draft=DraftView(**view(doc),draft_id=key,recipient_warning=warning))
        return reply("answer","Для выбранного счёта сохранённых черновиков нет.")
    change_amt_m = re.fullmatch(
        r"(?:пожалуйста[, ]+)?(?:измени(?:ть)?|поменя(?:й|ть)|исправ(?:ь|ить)|обнови(?:ть)?|постав(?:ь|ить)|сдела(?:й|ть))"
        r"(?:\s+(?:в\s+(?:этом\s+)?(?:черновике|платеже)\s+)?(?:сумм[уы](?:\s+(?:(?:этого|моего)\s+)?(?:платежа|черновика))?|платеж|черновик))?"
        r"(?:\s+в\s+(?:этом\s+)?(?:черновике|платеже))?\s+(?:(?:на|в|до)\s+)?"
        r"([−-]?\d(?:[\d \u00a0\u202f]*\d)?(?:[.,]\d{1,2})?)(?:\s*(?:byn|руб(?:лей|ля|ль|\.)?))?(?:[, ]+пожалуйста)?[.! ]*",
        lower,
    )
    if change_amt_m:
        try:
            new_amt_minor = minor(re.sub(r'\s+','',change_amt_m[1]))
        except (ArithmeticError, ValueError):
            return finish(request, ctx, reply("clarification", "Укажите положительную сумму в BYN с точностью до копейки."))
        updated_reply = None
        with db(request) as conn:
            conn.execute("BEGIN IMMEDIATE")
            arow = conn.execute(
                "SELECT public_id, document FROM approvals WHERE session=? AND client=? AND coalesce(decision,'')='' ORDER BY rowid DESC LIMIT 1",
                (ident, ctx["client"]),
            ).fetchone()
            if arow:
                doc = payload(conn, "documents", ctx["client"], arow["document"])
                if doc["status"]["name"] == "Черновик" and attrs(doc).get(ACCOUNT) == ctx["account"]:
                    bal_row = conn.execute("SELECT balance FROM accounts WHERE client=? AND number=?", (ctx["client"], ctx["account"])).fetchone()
                    bal_minor = bal_row[0] if bal_row else 0
                    allowed_h, lim_minor, _, allow_pay = current_settings(request, ctx)
                    safety_row = conn.execute("SELECT warning FROM draft_safety WHERE draft=?", (arow["public_id"],)).fetchone()
                    cur_warn = safety_row[0] if safety_row else ""
                    new_risk = assess_risk(
                        amount_minor=new_amt_minor,
                        balance_minor=bal_minor,
                        limit_minor=lim_minor,
                        allow_payments=allow_pay,
                        allow_history=allowed_h,
                        known_in_history=not bool(cur_warn),
                        matched_in_directory=not bool(cur_warn),
                        match_type="exact",
                    )
                    if new_risk.level == "RED":
                        updated_reply = reply("error", new_risk.block_reason or "Сумма превышает допустимый лимит или остаток.", risk_assessment=new_risk)
                    else:
                        values = attrs(doc)
                        values[AMOUNT] = money(new_amt_minor)
                        doc["attributes"] = [{"enumName": k, "value": v} for k, v in values.items()]
                        save(conn, ctx["client"], doc)
                        conn.execute("UPDATE approvals SET snapshot=? WHERE public_id=?", (json.dumps(doc["attributes"]), arow["public_id"]))
                        conn.execute("DELETE FROM payment_sms WHERE draft=?", (arow["public_id"],))
                        conn.execute("UPDATE draft_safety SET reviewed=0 WHERE draft=?",(arow['public_id'],))
                        updated_view = DraftView(**view(doc), draft_id=arow["public_id"], recipient_warning=cur_warn or None)
                        updated_reply = reply(
                            "confirmation_required",
                            f"Сумма в черновике №{doc['id']} изменена на {money(new_amt_minor)} BYN.",
                            draft=updated_view,
                            facts={"draft": view(doc)},
                            steps=[f"Сумма обновлена на {money(new_amt_minor)} BYN", f"Скоринг риска: {new_risk.level}"],
                            risk_assessment=new_risk,
                        )
        if updated_reply is not None:
            return finish(request, ctx, updated_reply)
        return finish(request, ctx, reply("clarification", "Нет активного черновика для изменения суммы. Сначала создайте черновик платежа."))
    change_purpose_m = re.fullmatch(
        r"(?:пожалуйста[, ]+)?(?:(?:измени(?:ть)?|поменя(?:й|ть)|исправ(?:ь|ить)|обнови(?:ть)?|постав(?:ь|ить)|сдела(?:й|ть)|укаж(?:и|ите))\s+)?назначени[ея](?:\s+(?:платежа|в\s+черновике))?\s*(?:на|:|–|-)?\s*(.+?)[.! ]*",
        text,
        re.I,
    )
    if change_purpose_m and change_purpose_m[1].strip():
        new_purpose = change_purpose_m[1].strip()[:250]
        updated_reply = None
        with db(request) as conn:
            conn.execute("BEGIN IMMEDIATE")
            arow = conn.execute(
                "SELECT public_id, document FROM approvals WHERE session=? AND client=? AND coalesce(decision,'')='' ORDER BY rowid DESC LIMIT 1",
                (ident, ctx["client"]),
            ).fetchone()
            if arow:
                doc = payload(conn, "documents", ctx["client"], arow["document"])
                if doc["status"]["name"] == "Черновик" and attrs(doc).get(ACCOUNT) == ctx["account"]:
                    safety_row = conn.execute("SELECT warning FROM draft_safety WHERE draft=?", (arow["public_id"],)).fetchone()
                    cur_warn = safety_row[0] if safety_row else ""
                    values = attrs(doc)
                    values[PURPOSE] = new_purpose
                    doc["attributes"] = [{"enumName": k, "value": v} for k, v in values.items()]
                    save(conn, ctx["client"], doc)
                    conn.execute("UPDATE approvals SET snapshot=? WHERE public_id=?", (json.dumps(doc["attributes"]), arow["public_id"]))
                    conn.execute("DELETE FROM payment_sms WHERE draft=?", (arow["public_id"],))
                    updated_view = DraftView(**view(doc), draft_id=arow["public_id"], recipient_warning=cur_warn or None)
                    updated_reply = reply(
                        "confirmation_required",
                        f"Назначение в черновике №{doc['id']} изменено на «{new_purpose}».",
                        draft=updated_view,
                        facts={"draft": view(doc)},
                        steps=[f"Назначение обновлено: «{new_purpose}»"],
                        risk_assessment=RiskAssessment(level="YELLOW" if cur_warn else "GREEN", warnings=[cur_warn] if cur_warn else []),
                    )
        if updated_reply is not None:
            return finish(request, ctx, updated_reply)
        return finish(request, ctx, reply("clarification", "Нет активного черновика для изменения назначения. Сначала создайте черновик платежа."))
    provider = request.app.state.intent_provider
    emit_event(session_id=ident, trace_id=trace, step="user_message", status=200, detail=f"Запрос: «{text[:80]}»")
    allowed_hist, limit_minor, allowed_bal, allowed_pay = current_settings(request, ctx)
    emit_event(
        session_id=ident,
        trace_id=trace,
        step="guardrails_check",
        status=200,
        detail=f"Баланс: {'вкл' if allowed_bal else 'выкл'}, История: {'вкл' if allowed_hist else 'выкл'}, Платежи: {'вкл' if allowed_pay else 'выкл'}, Лимит: {money(limit_minor)} BYN",
    )
    permissions_info = {
        "allow_balance": allowed_bal,
        "allow_history": allowed_hist,
        "allow_payments": allowed_pay,
        "limit_byn": money(limit_minor),
    }
    db_context: dict = {"account_number": ctx["account"]}
    with db(request) as conn:
        if allowed_bal:
            bal_row = conn.execute("SELECT balance FROM accounts WHERE client=? AND number=?", (ctx["client"], ctx["account"])).fetchone()
            if bal_row:
                db_context["balance_byn"] = money(bal_row[0])
        cp_rows = conn.execute("SELECT payload FROM counterparties WHERE client=? LIMIT 15", (ctx["client"],)).fetchall()
        db_context["counterparties"] = [json.loads(r[0]).get("name") for r in cp_rows if json.loads(r[0]).get("name")]
        if allowed_hist:
            doc_rows = conn.execute("SELECT payload FROM documents WHERE client=? ORDER BY id DESC LIMIT 10", (ctx["client"],)).fetchall()
            recent_exec = []
            for (raw,) in doc_rows:
                d = json.loads(raw)
                if d.get("status", {}).get("name") == "Исполнен":
                    v = view(d)
                    recent_exec.append({"recipient": v["recipient"], "amount": v["amount"], "purpose": v["purpose"], "date": v["date"]})
                    if len(recent_exec) >= 3:
                        break
            db_context["recent_payments"] = recent_exec
        last_draft = (context.get("last") or {}).get("draft")
        if last_draft:
            db_context["last_draft"] = {"recipient": last_draft.get("recipient"), "amount": last_draft.get("amount"), "account": last_draft.get("recipient_account")}
    try:
        start = time.monotonic()
        history = []
        for question,answer in reversed(turns):
            history.extend([{"role":"user","content":question},{"role":"assistant","content":answer}])
        if invoice:
            history.append({"role":"user","content":"Ранее приложенное фото, извлечённые данные: "+invoice["requisites"]})
        if directory_recipient:
            intent=dict(intent='payment',recipient=directory_recipient['name'],amount=explicit_amount(text,''),date_from='',date_to='',purpose='Перевод средств')
        elif text.casefold().startswith("создай черновик перевода.") or continuation:
            intent = dict(intent="payment",recipient="",amount="",date_from="",date_to="",purpose="")
        else:
            parsed = await provider.classify(text,pending.get("intent"),request.app.state.catalog,history,permissions=permissions_info,db_context=db_context)
            intent = parsed.model_dump()
        emit_event(session_id=ident, trace_id=trace, step="knowledge_lookup", status=200, detail="Сверка с базой знаний и каталогом операций")
        log(request,ident,trace,provider.audit_step,200,int((time.monotonic()-start)*1000), detail=f"Интент: {intent['intent']} | Получатель: {intent.get('recipient') or '—'} | Сумма: {intent.get('amount') or '—'}")
    except (httpx.HTTPError,ValueError,KeyError) as error:
        status = error.response.status_code if isinstance(error,httpx.HTTPStatusError) else 503
        log(request,ident,trace,provider.audit_step,status)
        if re.fullmatch(r"(?:я )?хочу пицц[уы][.! ]*",lower):
            return reply("answer","Заказать пиццу через банковский чат не получится. Могу показать остаток на счёте.",facts={"suggest_actions":True})
        message = {429:"Groq временно ограничил число запросов. Попробуйте позже.",
                   401:"Groq отклонил ключ доступа.",403:"Groq отклонил доступ к модели."}.get(status,"Не удалось получить ответ модели. Повторите запрос.")
        return finish(request,ctx,reply("error",message),pending)
    operation = intent["intent"]
    if latest and latest[1]=="платеж":
        operation = "search" if lower.startswith(("покажи","открой")) else "repeat"
        intent.update(recipient="",date_from="",date_to="")
        pending = {}
    selected_id = int(text) if text.isdecimal() and len(text) <= 16 and int(text) in pending.get("options", []) else None
    if selected_id is not None:
        operation = pending["intent"]
    if operation == "unknown" and intent.get("conversational_reply","").strip():
        return finish(request,ctx,reply("answer",intent["conversational_reply"].strip(),
                      facts={"suggest_actions":True}),pending,remember=False)
    forecast_only = re.search(r"\bесли\b|хватит|только посчитай|прикин|не (?:оформляй|плати|создавай)",lower)
    if forecast_only or ("сколько останется" in lower and not re.search(r"повтори|подготовь",lower)):
        operation = "forecast"
    if re.search(r"повтори(?:те)?|такой же плат[её]ж|выполн\w*\s+(?:занов|заног|ещ[её]\s+раз)|продублир",lower) and not forecast_only:
        operation = "repeat"
    is_history_question = bool(re.search(r"\b(?:кому|куда|кто|когда|какой|сколько)\b.*(?:отправлял|переводил|платил|запрос)|(?:последн\w+\s+запрос)", lower))
    if is_history_question and not forecast_only:
        operation = "search"
    action_words = re.search(r"повтори|подготовь|оформи|оплат\w*|заплат\w*|перевед\w*|перечисл\w*|провед\w*|создай|сделай|выполни|продублируй|отправ\w*|скин\w*|перекин\w*|закин\w*",lower)
    if not is_history_question and re.search(r"перевед\w*|перечисл\w*|заплат\w*|оплат\w*|отправ\w*|скин\w*|перекин\w*|закин\w*",lower) and operation in ("unknown","search") and not forecast_only:
        operation = "payment"
    if operation in ("repeat","payment","forecast") and re.search(r"(?:^|\s)[−-]\s*\d",text):
        return finish(request,ctx,reply("clarification","Укажите положительную сумму в BYN.",steps=["Проверка суммы: отрицательное значение"]),
                      {"intent":operation})
    prefix = f"/clients/{ctx['client']}"
    async def call(method,path,step,**kwargs):
        return await api(request,ctx,trace,method,path,step=step,failure=body.simulate_bank_error,**kwargs)
    try:
        if operation == "balance":
            if not allowed_bal:
                log(request, ident, trace, "balance_access_denied", 403)
                return finish(
                    request,
                    ctx,
                    reply(
                        "error",
                        BALANCE_DISABLED,
                        steps=["Проверка прав: доступ к балансу отключён"],
                        risk_assessment=RiskAssessment(level="RED", warnings=[BALANCE_DISABLED], block_reason=BALANCE_DISABLED),
                    ),
                )
            bal = await call("GET", f"/accounts/{ctx['account']}/balance", "get_balance")
            core = await provider.reason(
                operation="balance",
                user_text=text,
                facts=bal,
                risk_level="GREEN",
                warnings=[],
                default_message=f"На выбранном счёте доступно {bal['balance']} BYN.",
                default_steps=["Проверены права доступа ИИ", "Получен актуальный баланс из API банка"],
            )
            log(request, ident, trace, "core_ai_reason", 200)
            return finish(
                request,
                ctx,
                reply(
                    "answer",
                    core.ui_message,
                    facts=bal,
                    steps=core.steps,
                    risk_assessment=RiskAssessment(level="GREEN", warnings=[]),
                ),
            )
        if operation not in {"repeat","search","forecast","payment"}:
            return finish(request,ctx,reply("answer","Могу показать баланс, найти платёж, рассчитать остаток или подготовить повтор.",facts={"suggest_actions":True}))
        if operation in {"payment", "repeat"} and not allowed_pay:
            log(request, ident, trace, "payments_access_denied", 403)
            return finish(
                request,
                ctx,
                reply(
                    "error",
                    PAYMENTS_DISABLED,
                    steps=["Проверка прав: подготовка платежей отключена"],
                    risk_assessment=RiskAssessment(level="RED", warnings=[PAYMENTS_DISABLED], block_reason=PAYMENTS_DISABLED),
                ),
            )
        query = intent["recipient"] or pending.get("recipient","")
        # A document selection is accepted only from candidates saved for this session.
        params = {"docType":"PAYDOCBY","limit":100,"accountNumber":ctx["account"],"statusId":17041}
        dates = {"dateFrom":intent["date_from"],"dateTo":intent["date_to"]}
        month_match = re.search(
            r"\b(январ\w*|феврал\w*|март\w*|апрел\w*|ма[йяею]\b|июн\w*|июл\w*|август\w*|сентябр\w*|октябр\w*|ноябр\w*|декабр\w*)",
            lower,
        )
        if month_match:
            m_word = month_match.group(1)
            month_map = [
                ("январ", 1, 31), ("феврал", 2, 28), ("март", 3, 31), ("апрел", 4, 30),
                ("ма", 5, 31), ("июн", 6, 30), ("июл", 7, 31), ("август", 8, 31),
                ("сентябр", 9, 30), ("октябр", 10, 31), ("ноябр", 11, 30), ("декабр", 12, 31),
            ]
            yr_m = re.search(r"\b(20\d{2})\b", lower)
            yr = int(yr_m.group(1)) if yr_m else int(FIXTURE_DAY.split(".")[-1])
            for prefix_m, m_num, m_days in month_map:
                if m_word.startswith(prefix_m):
                    if m_num == 2 and yr % 4 == 0 and (yr % 100 != 0 or yr % 400 == 0):
                        m_days = 29
                    dates = {"dateFrom": f"{yr:04d}-{m_num:02d}-01", "dateTo": f"{yr:04d}-{m_num:02d}-{m_days:02d}"}
                    break
        for k,v in dates.items():
            if re.fullmatch(r"\d{4}-\d\d-\d\d",v):
                params[k]=v
        steps = []
        allowed = allowed_hist
        if invoice and invoice["requisites"] and invoice["requisites"] in text:
            named = explicit_amount(text.partition("назначение:")[0], "")
        else:
            named = explicit_amount(text,intent["amount"])
        async def make_draft(fields, steps, source=None, warning=None, contact=None, risk: Optional[RiskAssessment]=None, known_accounts: Optional[list[dict]]=None):
            amount = minor(fields[AMOUNT])
            allowed_now, limit, _, allowed_pay_now = current_settings(request,ctx)
            if not allowed_pay_now:
                raise BankFailure(403, PAYMENTS_DISABLED)
            if source and not allowed_now:
                raise BankFailure(403,HISTORY_DISABLED)
            public_id = str(uuid4())
            doc = await call("POST",prefix+"/documents","create_draft",key=public_id,json={"docType":"PAYDOCBY"})
            attributes = [{"enumName":key,"value":value} for key,value in fields.items()]
            doc = await call("PATCH",prefix+f"/documents/{doc['id']}","fill_draft",json={"attributes":attributes})
            with db(request) as conn:
                conn.execute("INSERT INTO approvals VALUES(?,?,?,?,?,NULL,?)",
                             (public_id,ident,ctx["client"],doc["id"],json.dumps(doc["attributes"]),trace))
                conn.execute("INSERT INTO draft_safety(draft,uses_history,warning) VALUES(?,?,?)",
                             (public_id,bool(source),warning))
                if contact:
                    conn.execute(
                        "INSERT INTO counterparties(client,id,payload) VALUES(?,?,?) "
                        "ON CONFLICT(client,id) DO UPDATE SET payload=excluded.payload",
                        (ctx["client"],contact["counterparty_id"],json.dumps(contact,ensure_ascii=False)),
                    )
            facts = {"draft": view(doc)}
            if source:
                facts["source_document"] = source
            risk_obj = risk or RiskAssessment(level="YELLOW" if warning else "GREEN", warnings=[warning] if warning else [])
            core = await provider.reason(
                operation=operation,
                user_text=text,
                facts=facts,
                risk_level=risk_obj.level,
                warnings=risk_obj.warnings,
                default_message="Черновик сохранён в документах. Деньги остаются на счёте.",
                default_steps=steps + [f"Скоринг риска: {risk_obj.level}", "Черновик сохранён без списания"],
            )
            log(request, ident, trace, "core_ai_reason", 200)
            return finish(request,ctx,reply("confirmation_required",core.ui_message,
                          draft={"draft_id":public_id,"recipient_warning":warning,"known_accounts":known_accounts or [],**view(doc)},facts=facts,
                          steps=core.steps, risk_assessment=risk_obj))

        if operation == "payment":
            cps = await call("GET",prefix+"/counterparties","get_counterparties")
            history_docs = []
            if allowed:
                offset = 0
                while True:
                    batch = await call("GET",prefix+"/documents","check_recipient_history",
                                       params={"statusId":17041,"accountNumber":ctx["account"],"limit":100,"offset":offset})
                    history_docs.extend(batch)
                    if len(batch) < 100:
                        break
                    offset += len(batch)
            seen_cp_keys = {(c.get("name","").casefold(), re.sub(r"\s+", "", c.get("account") or "").upper()) for c in cps}
            combined_cps = list(cps)
            for doc in history_docs:
                values = attrs(doc)
                h_name = (values.get(RECIPIENT) or "").strip()
                h_acc = re.sub(r"\s+", "", (values.get("COMMON_COLUMNS_CONTRAGENT_ACCOUNT") or "")).upper()
                h_unp = (values.get("COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER") or "").strip()
                h_bic = (values.get("COMMON_COLUMNS_CONTRAGENT_BANK_BIC") or "").strip()
                h_purpose = (values.get(PURPOSE) or "").strip()
                if h_name and (h_name.casefold(), h_acc) not in seen_cp_keys:
                    seen_cp_keys.add((h_name.casefold(), h_acc))
                    combined_cps.append({
                        "counterparty_id": f"HIST-{doc['id']}",
                        "name": h_name,
                        "unp": h_unp,
                        "account": h_acc,
                        "bic": h_bic,
                        "last_purpose": h_purpose,
                        "from_history": True,
                    })

            unps = set(re.findall(r"\bУНП\s*[:№]?\s*(\d{9})\b",text,re.I))
            ibans = set(re.findall(r"\bBY\d{2}[A-Z0-9]{24}\b",text.upper()))
            search_query = query or text
            matches, match_type = match_counterparties(search_query, combined_cps, unps=unps, ibans=ibans)
            if directory_recipient:
                matches,match_type=[directory_recipient],'exact'
            if not matches and not (unps or ibans) and pending.get("intent") == "payment" and pending.get("recipient"):
                matches, match_type = match_counterparties(pending["recipient"], combined_cps, unps=unps, ibans=ibans)
            emit_event(session_id=ident, trace_id=trace, step="validate_entities", status=200, detail=f"Поиск получателя ({match_type}): найдено {len(matches)}")
            if not matches and not (unps or ibans) and pending.get("intent")=="payment" and not action_words:
                matches = [c for c in combined_cps if c["counterparty_id"] == pending.get("counterparty")]
                if matches:
                    match_type = "exact"
            followup = pending if pending.get("intent")=="payment" and (not action_words or (not named and not intent.get("recipient"))) else {}
            amount_text = supplied_amount[1] if continuation else named or followup.get("amount")
            purpose_match = re.search(r"(?:назначение\s*[:–-]\s*|\bза\s+)(.+)",text,re.I)
            purpose = pending.get("purpose") if continuation else (purpose_match.group(1).strip(" .") if purpose_match else (intent.get("purpose") or followup.get("purpose")))
            _, limit, _, _ = current_settings(request,ctx)
            if amount_text:
                try:
                    amount = minor(amount_text)
                except (ArithmeticError,ValueError):
                    return finish(request,ctx,reply("clarification","Укажите положительную сумму в BYN с точностью до копейки."))
            name_match = re.search(r'\b((?:ООО|ИП|ОАО|ЗАО|ЧУП|УП|ОДО|РУП|КУП|ГП|ПУП|СООО)\s+(?:«[^»]+»|"[^"]+"|[^,;\n]+?))(?=\s*(?:[,;]|$|УНП\b|IBAN\b|БИК\b|\d+(?:[.,]\d{1,2})?\s*(?:BYN|руб|р\b|бел)|сумма\b|назначени[ея]\b|\bна\s+(?!сво|мо|второ|трети)|\bза\s+|\bпо\s+(?:договор|акт|сч[её]т)))',text,re.I)
            bic_match = re.search(r"\b(?:БИК|BIC)\s*:?\s*([A-Z]{4}BY[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b",text,re.I)
            unique_names = {clean(m.get("name","")) for m in matches if m.get("name")}
            if len(unps)>1 or len(ibans)>1 or (len(matches)>1 and len(unique_names)>1):
                opts = [{"label": f"{m['name']} (УНП {m.get('unp','')})", "value": f"Оплати {m['name']} {amount_text or ''} BYN".strip()} for m in matches[:4]]
                return finish(request,ctx,reply("clarification","Нашёл несколько вариантов. Уточните получателя.", options=opts),
                              {"intent":"payment","amount":amount_text,"purpose":purpose})
            known_accounts: list[dict] = []
            seen_acc_nums: set[str] = set()
            for m in matches:
                acc_val = re.sub(r"\s+", "", (m.get("account") or "")).upper()
                if acc_val and acc_val not in seen_acc_nums:
                    seen_acc_nums.add(acc_val)
                    known_accounts.append({
                        "account": acc_val,
                        "label": f"{acc_val} · {m.get('name','')}",
                        "unp": m.get("unp", ""),
                        "bic": m.get("bic", ""),
                    })
            cp = matches[0] if matches else {}
            llm_recipient = (intent.get("recipient") or "").strip()
            llm_rec_low = llm_recipient.casefold()
            self_transfer_phrase = bool(re.search(r"\b(?:на|между)\s+(?:сво[йимх]|мо[йимх])(?:\s+\w+){0,2}\s+сч[её]т|между\s+своими\s+счетами", lower))
            self_llm = llm_rec_low in {"second account", "my account", "my second account", "own account", "мой счёт", "мой счет", "свой счёт", "свой счет", "второй счёт", "второй счет", "третий счёт", "третий счет", "себе"}
            if self_llm:
                llm_recipient = ""
            if llm_recipient and (re.fullmatch(r"BY\d{2}[A-Z0-9]{10,28}", llm_recipient, re.I) or llm_recipient.isdigit()):
                llm_recipient = ""

            if (self_transfer_phrase or self_llm) and not ibans:
                with db(request) as conn:
                    other_accs = conn.execute(
                        "SELECT number, balance FROM accounts WHERE client=? AND number!=? ORDER BY (COALESCE((SELECT currency FROM account_currencies ac WHERE ac.client=accounts.client AND ac.number=accounts.number),'BYN') != 'BYN'), number",
                        (ctx["client"], ctx["account"]),
                    ).fetchall()
                    crow = conn.execute("SELECT payload FROM clients WHERE id=?", (ctx["client"],)).fetchone()
                self_info = json.loads(crow[0]) if crow else {}
                if not other_accs:
                    return finish(request, ctx, reply("clarification", "У вас открыт только один счёт, других счетов для перевода нет."))
                if len(other_accs) >= 2:
                    opts = [
                        {"label": f"Счёт ·· {row['number'][-4:]} ({money(row['balance'])} BYN)", "value": f"Переведи на счёт {row['number']} {amount_text or ''} BYN".strip()}
                        for row in other_accs
                    ]
                    return finish(request, ctx, reply("clarification", "У вас открыто несколько счетов. Выберите, на какой счёт перевести:", options=opts),
                                  {"intent": "payment", "amount": amount_text, "purpose": purpose or "Перевод между своими счетами"})
                cp = {
                    "counterparty_id": "SELF",
                    "name": self_info.get("name", f"Клиент {ctx['client']}"),
                    "unp": self_info.get("unp", ""),
                    "account": other_accs[0]["number"],
                    "bic": "BPSBBY2X",
                    "last_purpose": "Перевод между своими счетами",
                }
                match_type = "exact"
            elif len(ibans) == 1 and not cp:
                target_iban = next(iter(ibans))
                with db(request) as conn:
                    own_acc = conn.execute("SELECT 1 FROM accounts WHERE client=? AND number=?", (ctx["client"], target_iban)).fetchone()
                    crow = conn.execute("SELECT payload FROM clients WHERE id=?", (ctx["client"],)).fetchone() if own_acc else None
                if own_acc:
                    self_info = json.loads(crow[0]) if crow else {}
                    cp = {
                        "counterparty_id": "SELF",
                        "name": self_info.get("name", f"Клиент {ctx['client']}"),
                        "unp": self_info.get("unp", ""),
                        "account": target_iban,
                        "bic": "BPSBBY2X",
                        "last_purpose": "Перевод между своими счетами",
                    }
                    match_type = "exact"

            explicit_name = (name_match[1].strip() if name_match else None) or (llm_recipient or None)
            cp_name = cp.get("name") or ""
            if explicit_name and cp_name and cp.get("counterparty_id") != "SELF":
                exp_tokens = {t for t in re.findall(r"[а-яa-z0-9]+", explicit_name.casefold()) if len(t) >= 3 and t not in {"ооо", "оао", "зао", "руп", "чуп", "одо"}}
                cp_tokens = {t for t in re.findall(r"[а-яa-z0-9]+", cp_name.casefold()) if len(t) >= 3 and t not in {"ооо", "оао", "зао", "руп", "чуп", "одо"}}
                if exp_tokens and cp_tokens and not (exp_tokens & cp_tokens) and cp.get("counterparty_id", "").startswith(("AUTO-", "HIST-")):
                    name = explicit_name
                    cp = {}
                else:
                    name = cp_name
            else:
                name = cp_name or explicit_name
            labeled = re.search(r"оплати получателю:\s*([^,]+(?:, (?!\d)[^,]+)*)",text,re.I)
            if labeled:
                name = labeled[1].strip()
                if not ibans:
                    cp = {}
            if name and "»" in name: name = name.split("»",1)[0]+"»"
            unp = next(iter(unps), cp.get("unp") or followup.get("unp", ""))
            account = re.sub(r"\s+", "", next(iter(ibans), cp.get("account") or followup.get("account", ""))).upper()
            bic = bic_match[1].upper() if bic_match else (cp.get("bic") or followup.get("bic", ""))
            photo = json.loads(invoice["metadata"] or "{}") if invoice and invoice["requisites"] and invoice["requisites"] in text else {}
            if photo.get("route") in {"RU","IBAN"}:
                name, account, bic = photo["recipient"],photo["account"],photo["bic"]
                cp, unp, known_accounts = {}, "", []
            elif photo.get("route")=="BY-budget":
                cp, account, unp, known_accounts = {}, "", "", []
            if not name or not amount_text:
                missing = []
                if not name: missing.append("название получателя")
                if not amount_text: missing.append("сумму в BYN")
                return finish(request,ctx,reply("clarification","Укажите "+" и ".join(missing)+"."),
                              {"intent":"payment","amount":amount_text,"purpose":purpose,"counterparty":cp.get("counterparty_id"),
                               "account":account,"unp":unp,"bic":bic,
                               "request_text":text,"invoice":invoice["requisites"] if invoice and invoice["requisites"] in text else None})
            if account and photo.get("route") not in {"RU","IBAN"} and not validate_iban(account):
                return finish(request,ctx,reply("error","Некорректный формат IBAN получателя. Проверьте реквизиты.",
                                                risk_assessment=RiskAssessment(level="RED", warnings=["Невалидный IBAN"], block_reason="Невалидный IBAN")))
            if unp and not validate_unp(unp):
                return finish(request,ctx,reply("error","Некорректный формат УНП (требуется 9 цифр).",
                                                risk_assessment=RiskAssessment(level="RED", warnings=["Невалидный УНП"], block_reason="Невалидный УНП")))
            contact = None
            if (not cp or cp.get("from_history")) and unp and account:
                key = f"AUTO-{unp}-{account}"
                contact = dict(counterparty_id=key,name=name,unp=unp,account=account,bic=bic)
            known = False
            requisites_changed = False
            if allowed:
                for doc in history_docs:
                    values = attrs(doc)
                    doc_acc = re.sub(r"\s+", "", (values.get("COMMON_COLUMNS_CONTRAGENT_ACCOUNT") or "")).upper()
                    if ((unp and values.get("COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER")==unp)
                        or (account and doc_acc==account)
                        or (not unp and not account and clean(values.get(RECIPIENT) or "")==clean(name))):
                        known = True
                        break
                requisites_changed = known and not cp

            bal = await call("GET", f"/accounts/{ctx['account']}/balance", "get_balance")
            balance_minor = int(100 * Decimal(bal["balance"]))
            risk = assess_risk(
                amount_minor=amount,
                balance_minor=balance_minor,
                limit_minor=limit,
                allow_payments=allowed_pay,
                allow_history=allowed,
                known_in_history=known,
                matched_in_directory=bool(cp),
                match_type=match_type,
                requisites_changed=requisites_changed,
            )
            emit_event(session_id=ident, trace_id=trace, step="risk_assessment", status=403 if risk.level == "RED" else 200, detail=f"Уровень риска: {risk.level}", risk_level=risk.level)
            if risk.level == "RED":
                core = await provider.reason(
                    operation="payment_blocked",
                    user_text=text,
                    facts={"recipient": name, "amount": money(amount), "balance": bal["balance"], "limit": money(limit)},
                    risk_level="RED",
                    warnings=risk.warnings,
                    default_message=risk.block_reason or "Операция заблокирована правилами безопасности.",
                    default_steps=["Проверены реквизиты и баланс", "Скоринг риска: RED — жёсткая блокировка"],
                )
                log(request, ident, trace, "risk_block_red", 403)
                return finish(request, ctx, reply("error", core.ui_message, steps=core.steps, risk_assessment=risk))

            warning = " ".join(risk.warnings) if risk.warnings else None
            fields = {ACCOUNT:ctx["account"],RECIPIENT:name,AMOUNT:money(amount),PURPOSE:purpose or "",DATE:FIXTURE_DAY,
                      "COMMON_COLUMNS_CONTRAGENT_ACCOUNT":account,"COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER":unp}
            if photo: fields["PHOTO_DETAILS"] = json.dumps(photo,ensure_ascii=False)
            if bic: fields["COMMON_COLUMNS_CONTRAGENT_BANK_BIC"] = bic
            prep_steps = ["Реквизиты автоматически подтянуты из БД" if cp else "Получатель подготовлен"]
            return await make_draft(fields, prep_steps, warning=warning, contact=contact, risk=risk, known_accounts=known_accounts)
        if not allowed and (operation != "forecast" or not named):
            log(request,ident,trace,"history_access_denied",403)
            return finish(request,ctx,reply("error",HISTORY_DISABLED,steps=["Доступ к выписке остановлен настройкой"],
                                            risk_assessment=RiskAssessment(level="RED", warnings=[HISTORY_DISABLED], block_reason=HISTORY_DISABLED)))
        if operation == "forecast" and not allowed_bal:
            log(request, ident, trace, "balance_access_denied", 403)
            return finish(request, ctx, reply("error", BALANCE_DISABLED, steps=["Доступ к балансу остановлен настройкой"],
                                              risk_assessment=RiskAssessment(level="RED", warnings=[BALANCE_DISABLED], block_reason=BALANCE_DISABLED)))
        records = [] if operation=="forecast" and named else await call("GET",prefix+"/documents","search_documents",params=params)
        historical = [doc for doc in records if doc["status"]["name"]=="Исполнен" and attrs(doc).get(AMOUNT)
                      and attrs(doc).get(ACCOUNT)==ctx["account"]]
        if not (operation=="forecast" and named):
            steps.append("Получены проведённые документы выбранного счёта")
        explicit = [doc for doc in historical if contains(text,attrs(doc).get(RECIPIENT) or "")]
        found = [doc for doc in historical if doc["id"]==selected_id] if selected_id else explicit
        if not found and query and (contains(text, query) or query == pending.get("recipient")) and not selected_id:
            found = [doc for doc in historical if contains(query,attrs(doc).get(RECIPIENT) or "")]
        if not found and query and not selected_id:
            # Fuzzy fallback across historical recipient names
            pseudo_cps = [{"name": attrs(d).get(RECIPIENT) or "", "doc": d} for d in historical]
            fuzzy_hits, _ = match_counterparties(query, pseudo_cps)
            found = [h["doc"] for h in fuzzy_hits]
        if not found and not query and operation == "search" and re.search(r"сч[её]т|реквизит|в бд", lower):
            last_rec = (context.get("last") or {}).get("facts", {}).get("draft", {}).get("recipient") or ""
            if last_rec:
                pseudo_cps = [{"name": attrs(d).get(RECIPIENT) or "", "doc": d} for d in historical]
                fuzzy_hits, _ = match_counterparties(last_rec, pseudo_cps)
                found = [h["doc"] for h in fuzzy_hits]
                if found:
                    fact = view(found[0])
                    acc_list = sorted({attrs(d).get("COMMON_COLUMNS_CONTRAGENT_ACCOUNT") for d in found if attrs(d).get("COMMON_COLUMNS_CONTRAGENT_ACCOUNT")})
                    msg = f"Для «{fact['recipient']}» в БД найден счёт: {', '.join(acc_list)}." if acc_list else f"Найден документ по «{fact['recipient']}», но счёт получателя не указан."
                    return finish(request, ctx, reply("answer", msg, facts={"source_document": fact, "accounts": acc_list}, steps=steps + ["Поиск счёта получателя в БД"], risk_assessment=RiskAssessment(level="GREEN", warnings=[])))
        if not found and (query or selected_id) and operation != "forecast":
            return finish(request,ctx,reply("clarification","Платежи по этому получателю не найдены. Уточните название, период или счёт.",
                                            steps=steps),{"intent":operation})
        if operation == "forecast":
            bal = await call("GET",f"/accounts/{ctx['account']}/balance","get_balance")
            try:
                baseline = int(100 * Decimal(bal["balance"]))
                costs = minor(named) if named else sum(minor(attrs(doc)[AMOUNT]) for doc in (found or ([] if query else historical)))
            except (ArithmeticError,ValueError):
                return finish(request,ctx,reply("clarification","Укажите положительную сумму в BYN с точностью до копейки.",steps=steps))
            if not named and (not (found or ([] if query else historical))):
                return finish(request,ctx,reply("clarification","Баланс известен, но подходящих списаний нет. Укажите сумму или другой период.",
                                                facts={"balance":bal["balance"]},steps=steps))
            remaining = baseline-costs
            assumption = ("Сумма будущего платежа взята из запроса." if named else
                          "Предполагаем, что выбранные исторические списания повторятся. Другие будущие операции неизвестны.")
            forecast_docs = [] if named else [view(d) for d in (found or historical)]
            f_rec_match = re.search(r'\b((?:ООО|ИП|ОАО|ЗАО|ЧУП|УП|ОДО)\s+(?:«[^»]+»|"[^"]+"|[^,;\n·]+?))(?=\s*(?:[,;·]|$|УНП\b|IBAN\b|\d))', text, re.I)
            forecast_recipient = (view(found[0])["recipient"] if found else "") or (f_rec_match[1].strip() if f_rec_match else query)
            forecast_purpose = (found[0] and view(found[0])["purpose"]) if (not named and found) else ""
            forecast_facts = {"balance":bal["balance"],"expenses":money(costs),"projected_balance":money(remaining),
                              "documents":forecast_docs,
                              "forecast_target":{"recipient":forecast_recipient,"amount":money(costs),"purpose":forecast_purpose}}
            default_msg = (f"Баланс {bal['balance']} BYN, расходы {money(costs)} BYN. " +
                           (f"Останется {money(remaining)} BYN." if remaining>=0 else f"Не хватит {money(-remaining)} BYN."))
            core = await provider.reason(
                operation="forecast",
                user_text=text,
                facts=forecast_facts,
                risk_level="GREEN" if remaining >= 0 else "YELLOW",
                warnings=[] if remaining >= 0 else ["Недостаточно средств для планируемого списания"],
                default_message=default_msg,
                default_steps=steps+["Получен актуальный баланс","Вычтены указанные расходы"],
            )
            log(request, ident, trace, "core_ai_reason", 200)
            next_pending = {"intent": "payment", "recipient": forecast_recipient, "amount": money(costs), "purpose": forecast_purpose} if forecast_recipient else None
            return finish(request,ctx,reply("answer",core.ui_message,
                facts=forecast_facts,assumptions=[assumption],
                steps=core.steps,
                risk_assessment=RiskAssessment(level="GREEN" if remaining >= 0 else "YELLOW",
                                               warnings=[] if remaining >= 0 else ["Прогнозный остаток отрицательный"])),
                next_pending)
        if operation == "repeat" and not found and not query and not selected_id:
            last_src = (context.get("last") or {}).get("facts", {}).get("source_document") or {}
            if last_src.get("document_id"):
                found = [doc for doc in historical if doc["id"] == last_src["document_id"]]
        if operation == "repeat" and not found and not re.search(r"аренд|плат[её]ж|операци|документ|этот|его",lower):
            return finish(request,ctx,reply("clarification","Уточните, какой платёж повторить: назовите получателя или период.",
                                            steps=steps),{"intent":"repeat"})
        found = found or historical
        if re.search(r"последн|недавн",lower):
            found = found[:1]
        if len(found)>1:
            return finish(request,ctx,reply("clarification","Нашёл несколько платежей. Выберите нужный по дате и сумме.",
                            options=[{"label":f"{v['recipient']} · {v['date']} · {v['amount']} BYN","value":str(v["document_id"])}
                                     for v in map(view,found)],steps=steps),
                          {"intent":operation,"recipient":query,"options":[doc["id"] for doc in found]})
        if not found:
            return finish(request,ctx,reply("clarification","За этот период нет проведённых платежей. Измените период или выберите другой счёт.",
                                            steps=steps),{"intent":operation})
        source = found[0]
        fact = view(source)
        if operation == "search":
            core = await provider.reason(
                operation="search",
                user_text=text,
                facts={"source_document": fact},
                risk_level="GREEN",
                warnings=[],
                default_message=f"{fact['date']} · {fact['recipient']} · {fact['amount']} BYN. {fact['purpose']}",
                default_steps=steps+["Выбран исходный документ из ответа API"],
            )
            log(request, ident, trace, "core_ai_reason", 200)
            return finish(request,ctx,reply("answer",core.ui_message,
                                            facts={"source_document":fact},steps=core.steps,
                                            risk_assessment=RiskAssessment(level="GREEN", warnings=[])))
        excluded = {DATE,"COMMON_COLUMNS_DOC_NUMBER","COMMON_COLUMNS_DATE_RECEIVED","COMMON_COLUMNS_DATE_EXECUTED"}
        fields = {k:v for k,v in attrs(source).items() if k not in excluded}
        fields[DATE] = FIXTURE_DAY
        fields['COMMON_COLUMNS_CONTRAGENT_ACCOUNT']=re.sub(r'\s+','',fields.get('COMMON_COLUMNS_CONTRAGENT_ACCOUNT','')).upper()
        if not validate_iban(fields.get('COMMON_COLUMNS_CONTRAGENT_ACCOUNT','')):
            return finish(request,ctx,reply('clarification','В исходном платеже некорректный IBAN получателя: нужен белорусский номер из 28 символов. Сверьте реквизиты; черновик не создан.',steps=steps))
        repeat_amt = named
        if not repeat_amt:
            amt_m = re.search(r"(?:сумма|на)\s+(\d+(?:[.,]\d{1,2})?)\b", lower)
            if amt_m:
                repeat_amt = amt_m.group(1)
        if repeat_amt:
            try:
                fields[AMOUNT] = money(minor(repeat_amt))
            except (ArithmeticError, ValueError):
                return finish(request,ctx,reply("clarification","Укажите положительную сумму в BYN с точностью до копейки.",steps=steps))
        bal = await call("GET", f"/accounts/{ctx['account']}/balance", "get_balance")
        repeat_risk = assess_risk(
            amount_minor=minor(fields[AMOUNT]),
            balance_minor=int(100 * Decimal(bal["balance"])),
            limit_minor=limit_minor,
            allow_payments=allowed_pay,
            allow_history=allowed,
            known_in_history=True,
            matched_in_directory=True,
            match_type="exact",
        )
        emit_event(session_id=ident, trace_id=trace, step="risk_assessment", status=403 if repeat_risk.level == "RED" else 200, detail=f"Повтор платежа — риск: {repeat_risk.level}", risk_level=repeat_risk.level)
        if repeat_risk.level == "RED":
            log(request, ident, trace, "risk_block_red", 403)
            return finish(request, ctx, reply("error", repeat_risk.block_reason or "Повтор заблокирован правилами безопасности.",
                                              steps=steps+["Скоринг риска: RED — блокировка"], risk_assessment=repeat_risk))
        warning = " ".join(repeat_risk.warnings) if repeat_risk.warnings else None
        return await make_draft(fields,steps+["Реквизиты взяты из исходного документа"],source=fact,warning=warning,risk=repeat_risk)
    except BankFailure as error:
        return finish(request,ctx,reply("error","Тестовый банк временно не отвечает. Повторите запрос или измените параметры."
                                        if error.status>=500 else str(error.detail),
                                        facts={"bank_http_status":error.status},steps=["Банковский вызов завершился ошибкой"]),pending)


@app.post("/v1/sessions/{ident}/drafts/{draft_id}/sms", response_model=SmsChallenge)
def issue_sms(request: Request, ident: str, draft_id: str, body: SmsRequest):
    session(request,ident)
    if not body.reviewed_recipient:
        raise HTTPException(409,'Сначала проверьте реквизиты и подтвердите их в карточке черновика')
    now = int(time.time())
    with db(request) as conn:
        conn.execute("BEGIN IMMEDIATE")
        draft = conn.execute("SELECT decision FROM approvals WHERE public_id=? AND session=?",
                             (draft_id,ident)).fetchone()
        if not draft:
            raise HTTPException(404,"Черновик не найден")
        if draft["decision"] == "cancel":
            raise HTTPException(409,"Черновик отменён")
        current = conn.execute("SELECT * FROM payment_sms WHERE draft=?",(draft_id,)).fetchone()
        if current and current["expires_at"]>now:
            if current["attempts"]>=5:
                raise HTTPException(429,"Слишком много попыток. Дождитесь окончания срока кода.")
            return SmsChallenge(demo_code=current["code"],expires_in=current["expires_at"]-now)
        code = f"{secrets.randbelow(10000):04d}"
        conn.execute("""INSERT INTO payment_sms(draft,code,expires_at) VALUES(?,?,?)
                        ON CONFLICT(draft) DO UPDATE SET code=excluded.code,expires_at=excluded.expires_at,attempts=0""",
                     (draft_id,code,now+120))
    log(request,ident,str(uuid4()),"demo_sms_issued",200)
    return SmsChallenge(demo_code=code,expires_in=120)


@app.post("/v1/sessions/{ident}/drafts/{draft_id}/decision",response_model=Reply)
async def decision(request: Request, ident: str, draft_id: str, body: ActionIn):
    ctx = session(request,ident)
    trace = str(uuid4())
    with db(request) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM approvals WHERE public_id=? AND session=?",(draft_id,ident)).fetchone()
        if row is None:
            raise HTTPException(404,"Черновик не найден")
        if row["decision"] and row["decision"] != body.action:
            raise HTTPException(409,"По черновику уже принято другое решение")
        if body.action == "confirm" and row["decision"] == "confirm":
            # Идемпотентный повторный клик: возвращаем ту же квитанцию,
            # не вызывая mock-bank и не списывая деньги повторно.
            doc = payload(conn, "documents", ctx["client"], row["document"])
            message = f"Платёж №{doc['id']} уже проведён."
            if doc.get("balance_after") is not None:
                message += f" После списания на счёте осталось {doc['balance_after']} BYN."
            return Reply(
                status="executed" if doc["status"]["name"] == "Исполнен" else "accepted",
                message=message,
                trace_id=trace,
                facts={"receipt": view(doc), "origin_trace_id": row["origin_trace"]},
                steps=["Повторное подтверждение распознано", "Возвращена сохранённая квитанция без повторного списания"],
            )
        if body.action == "confirm":
            challenge = conn.execute("SELECT * FROM payment_sms WHERE draft=?",(draft_id,)).fetchone()
            if not challenge or challenge["expires_at"] <= int(time.time()):
                raise HTTPException(409,"Запросите новый СМС-код для этого черновика")
            if challenge["attempts"] >= 5:
                raise HTTPException(429,"Слишком много попыток. Дождитесь окончания срока кода.")
            if not hmac.compare_digest(body.sms_code or "",challenge["code"]):
                conn.execute("UPDATE payment_sms SET attempts=attempts+1 WHERE draft=?",(draft_id,))
                conn.commit()
                raise HTTPException(400,"Неверный СМС-код")
        safety = conn.execute("SELECT warning,reviewed FROM draft_safety WHERE draft=?",(draft_id,)).fetchone()
        if body.action=="confirm" and not body.reviewed_recipient:
            raise HTTPException(409,"Сначала отметьте, что сверили реквизиты получателя")
        if body.action=="confirm" and safety and not safety["reviewed"]:
            conn.execute("UPDATE draft_safety SET reviewed=1 WHERE draft=?",(draft_id,))
            conn.execute("INSERT INTO audit(session,trace,step,status,duration_ms) VALUES(?,?,?,?,0)",
                         (ident,trace,"user_review_recipient",200))
        conn.execute("UPDATE approvals SET decision=? WHERE public_id=?",(body.action,draft_id))
    log(request,ident,trace,"user_"+body.action,200)
    if body.action == "cancel":
        cancel_msg = "Черновик отменён."
        with db(request) as conn:
            conn.execute("INSERT INTO chat_turns(session,question,answer) VALUES(?,?,?)", (ident, f"Отмена черновика №{row['document']}", cancel_msg))
        return finish(request,ctx,Reply(status="cancelled",message=cancel_msg,trace_id=trace,
                                        steps=["Получена отмена пользователя"]))
    try:
        doc = await api(request,ctx,trace,"POST",f"/clients/{ctx['client']}/documents/{row['document']}/sign",
                        step="sign_mock_document",key=draft_id)
    except BankFailure as error:
        return finish(request,ctx,Reply(status="error",message=str(error.detail or "Статус отправки неизвестен. Повторите запрос для того же черновика."),
                                        trace_id=trace,facts={"bank_http_status":error.status,"origin_trace_id":row["origin_trace"]},
                                        steps=["Пользователь подтвердил тестовый СМС-код","Тестовый банк не завершил проведение"]))
    message = f"Документ №{doc['id']} принят банком."
    if doc["status"]["name"] == "Исполнен":
        message = f"Платёж №{doc['id']} на {attrs(doc)[AMOUNT]} BYN проведён."
        if doc.get("balance_after") is not None:
            message += f" После списания на счёте осталось {doc['balance_after']} BYN."
    with db(request) as conn:
        conn.execute("INSERT INTO chat_turns(session,question,answer) VALUES(?,?,?)", (ident, f"Подтверждение СМС по документу №{doc['id']}", message))
    return finish(request,ctx,Reply(status="executed" if doc["status"]["name"]=="Исполнен" else "accepted",
                   message=message,trace_id=trace, options=[Option(label="Последний платёж",value="Покажи последний платёж")],
                   facts={"receipt":view(doc),"origin_trace_id":row["origin_trace"]},
                   steps=["Получено подтверждение с тестовым СМС-кодом","Тестовый банк повторно проверил баланс и вернул статус"]))


class DirectPaymentIn(BaseModel):
    client_id: int
    from_account: str
    recipient_name: str
    recipient_account: str = ""
    recipient_unp: str = ""
    amount: float = Field(gt=0)
    currency: Literal['BYN','USD','RUB','EUR'] = 'BYN'
    purpose: str = "Оплата по договору"
    mode: Literal["execute", "sign_later", "draft"] = "execute"


class DocumentUpdateIn(BaseModel):
    from_account: str
    recipient_name: str
    recipient_account: str = ""
    recipient_unp: str = ""
    amount: float = Field(gt=0)
    purpose: str = "Оплата по договору"
    status: Literal["Черновик", "На подпись"] = "Черновик"


@app.get("/v1/dashboard")
def get_dashboard(request: Request, client_id: Optional[int] = None):
    with db(request) as conn:
        client_rows = conn.execute("SELECT id, payload FROM clients ORDER BY id").fetchall()
        companies = []
        for cid, raw in client_rows:
            c = json.loads(raw)
            name = c.get("name", f"Клиент {cid}")
            companies.append({
                "id": str(cid),
                "name": name,
                "shortName": name[:20] + ("..." if len(name) > 20 else ""),
                "unp": c.get("unp", ""),
                "legalAddress": c.get("address", "г. Минск"),
            })

        valid_ids = {int(c["id"]) for c in companies}
        target_client = client_id if (client_id and client_id in valid_ids) else (int(companies[0]["id"]) if companies else 0)
        acc_rows = conn.execute(
            "SELECT number, balance FROM accounts WHERE client=? ORDER BY (COALESCE((SELECT currency FROM account_currencies ac WHERE ac.client=accounts.client AND ac.number=accounts.number),'BYN') != 'BYN'), number",
            (target_client,),
        ).fetchall()
        accounts = [
            {
                "id": number,
                "companyId": str(target_client),
                "type": "Расчетный счет",
                "description": f"Счёт •• {number[-4:]}",
                "number": number,
                "balance": float(money(bal)),
                "currency": __import__('demo_restore').currency_for(conn,target_client,number),
            }
            for number, bal in acc_rows
        ]

        doc_rows = conn.execute(
            "SELECT payload FROM documents WHERE client=?", (target_client,)
        ).fetchall()
        documents = []
        transactions = []
        for (raw,) in doc_rows:
            d = json.loads(raw)
            v = view(d)
            amt = float(v["amount"] or 0)
            status_name = v["bank_status"] or "Черновик"
            if status_name not in ("Исполнен", "На подпись", "Подписан", "В обработке", "Отклонен", "Черновик"):
                status_name = "В обработке"
            documents.append({
                "id": str(v["document_id"]),
                "date": v["date"] or FIXTURE_DAY,
                "status": status_name,
                "amount": amt,
                "currency": v['currency'],
                "docType": "Платёжное поручение",
                "customerName": v["recipient"] or v["recipient_account"] or "Контрагент",
                "isFavorite": bool(d.get("isFavorite", False)),
                "fromAccount": v["account_number"] or "",
                "recipientAccount": v["recipient_account"] or "",
                "recipientUnp": v["recipient_unp"] or "",
                "purpose": v["purpose"] or "",
            })
            if status_name == "Исполнен":
                transactions.append({
                    "id": f"tx_{v['document_id']}",
                    "accountId": v["account_number"] or (accounts[0]["id"] if accounts else ""),
                    "date": v["date"] or FIXTURE_DAY,
                    "direction": "in" if d.get("direction") == "in" else "out",
                    "amount": amt,
                    "currency": v['currency'],
                    "counterparty": v["recipient"] or "Контрагент",
                    "purpose": v["purpose"] or "Оплата",
                })

        documents.sort(key=lambda x: int(x["id"]), reverse=True)
        transactions.sort(key=lambda x: x["id"], reverse=True)
        return {
            "companies": companies,
            "accounts": accounts,
            "documents": documents,
            "transactions": transactions,
        }


@app.post("/v1/documents/{client_id}/{doc_id}/favorite")
def toggle_favorite(request: Request, client_id: int, doc_id: int):
    with db(request) as conn:
        doc = payload(conn, "documents", client_id, doc_id)
        doc["isFavorite"] = not bool(doc.get("isFavorite", False))
        conn.execute(
            "UPDATE documents SET payload=? WHERE client=? AND id=?",
            (json.dumps(doc, ensure_ascii=False), client_id, doc_id),
        )
    return {"ok": True, "isFavorite": doc["isFavorite"]}


@app.post("/v1/documents/{client_id}/sign-pending")
def sign_pending_docs(request: Request, client_id: int):
    with db(request) as conn:
        conn.execute("BEGIN IMMEDIATE")
        rows = conn.execute(
            "SELECT id, payload FROM documents d WHERE client=? AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.client=d.client AND a.document=d.id)",
            (client_id,),
        ).fetchall()
        for doc_id, raw in rows:
            doc = json.loads(raw)
            if doc.get("status", {}).get("name") == "На подпись":
                fields = attrs(doc)
                acc = fields.get(ACCOUNT)
                amt = minor(fields.get(AMOUNT, "0"))
                if acc:
                    changed = conn.execute(
                        "UPDATE accounts SET balance=balance-? WHERE client=? AND number=? AND balance>=?",
                        (amt, client_id, acc, amt),
                    ).rowcount
                    if not changed:
                        raise HTTPException(409, f"Недостаточно средств для подписания документа №{doc_id}")
                doc["status"] = {"id": 17041, "name": "Исполнен"}
                conn.execute(
                    "UPDATE documents SET payload=? WHERE client=? AND id=?",
                    (json.dumps(doc, ensure_ascii=False), client_id, doc_id),
                )
                credit_internal_recipient(conn, client_id, fields)
    return {"ok": True}


@app.post("/v1/documents/{client_id}/{doc_id}/sign")
def sign_single_doc(request: Request, client_id: int, doc_id: int):
    with db(request) as conn:
        conn.execute("BEGIN IMMEDIATE")
        doc = payload(conn, "documents", client_id, doc_id)
        st = doc.get("status", {}).get("name")
        if st not in ("На подпись", "Черновик"):
            raise HTTPException(409, "Документ уже подписан или недоступен для подписи")
        fields = attrs(doc)
        acc = fields.get(ACCOUNT)
        amt = minor(fields.get(AMOUNT, "0"))
        if acc:
            changed = conn.execute(
                "UPDATE accounts SET balance=balance-? WHERE client=? AND number=? AND balance>=?",
                (amt, client_id, acc, amt),
            ).rowcount
            if not changed:
                raise HTTPException(409, "Недостаточно средств на выбранном счёте")
        doc["status"] = {"id": 17041, "name": "Исполнен"}
        save(conn, client_id, doc)
        credit_internal_recipient(conn, client_id, fields)
    return {"ok": True, "document_id": doc_id}


@app.post("/v1/documents/{client_id}/{doc_id}/update")
def update_document_fields(request: Request, client_id: int, doc_id: int, body: DocumentUpdateIn):
    amount_minor = minor(str(round(body.amount, 2)))
    status_id = 17010 if body.status == "На подпись" else 17000
    with db(request) as conn:
        conn.execute("BEGIN IMMEDIATE")
        doc = payload(conn, "documents", client_id, doc_id)
        if doc.get("status", {}).get("name") not in ("Черновик", "На подпись"):
            raise HTTPException(409, "Редактирование доступно только для черновиков и документов на подпись")
        doc["status"] = {"id": status_id, "name": body.status}
        doc["attributes"] = [
            {"enumName": ACCOUNT, "value": body.from_account},
            {"enumName": RECIPIENT, "value": body.recipient_name},
            {"enumName": AMOUNT, "value": money(amount_minor)},
            {"enumName": PURPOSE, "value": body.purpose},
            {"enumName": DATE, "value": FIXTURE_DAY},
            {"enumName": "COMMON_COLUMNS_CONTRAGENT_ACCOUNT", "value": body.recipient_account},
            {"enumName": "COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER", "value": body.recipient_unp},
        ]
        save(conn, client_id, doc)
    return {"ok": True, "document_id": doc_id, "status": body.status}


@app.post("/v1/payments/direct")
def create_direct_payment(request: Request, body: DirectPaymentIn):
    amount_minor = minor(str(round(body.amount, 2)))
    status_map = {
        "execute": (17041, "Исполнен"),
        "sign_later": (17010, "На подпись"),
        "draft": (17000, "Черновик"),
    }
    status_id, status_name = status_map[body.mode]
    with db(request) as conn:
        conn.execute("BEGIN IMMEDIATE")
        from demo_restore import currency_for
        if not conn.execute('SELECT 1 FROM accounts WHERE client=? AND number=?',(body.client_id,body.from_account)).fetchone():
            raise HTTPException(422,'Счёт не принадлежит выбранному клиенту')
        if currency_for(conn,body.client_id,body.from_account) != body.currency:
            raise HTTPException(422,'Валюта платежа должна совпадать с валютой счёта. Конвертация не выполняется.')
        if body.mode == "execute":
            changed = conn.execute(
                "UPDATE accounts SET balance=balance-? WHERE client=? AND number=? AND balance>=?",
                (amount_minor, body.client_id, body.from_account, amount_minor),
            ).rowcount
            if not changed:
                raise HTTPException(409, "Недостаточно средств на выбранном счёте")
        ident = (conn.execute("SELECT max(id)+1 FROM documents").fetchone()[0]) or 1
        doc = {
            "id": ident,
            "currency": body.currency,
            "docType": "PAYDOCBY",
            "status": {"id": status_id, "name": status_name},
            "attributes": [
                {"enumName": ACCOUNT, "value": body.from_account},
                {"enumName": RECIPIENT, "value": body.recipient_name},
                {"enumName": AMOUNT, "value": money(amount_minor)},
                {"enumName": PURPOSE, "value": body.purpose},
                {"enumName": DATE, "value": FIXTURE_DAY},
                {"enumName": "COMMON_COLUMNS_CONTRAGENT_ACCOUNT", "value": body.recipient_account},
                {"enumName": "COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER", "value": body.recipient_unp},
            ],
        }
        conn.execute(
            "INSERT INTO documents VALUES(?,?,?)",
            (body.client_id, ident, json.dumps(doc, ensure_ascii=False)),
        )
        if body.mode == "execute":
            credit_internal_recipient(conn, body.client_id, attrs(doc))
        if body.recipient_name and body.recipient_account:
            cp_key = f"DIR-{body.recipient_unp or 'NO'}-{body.recipient_account.replace(' ', '')}"
            cp_payload = {
                "counterparty_id": cp_key,
                "name": body.recipient_name,
                "unp": body.recipient_unp,
                "account": body.recipient_account,
                "bic": "",
            }
            conn.execute(
                "INSERT OR IGNORE INTO counterparties(client,id,payload) VALUES(?,?,?)",
                (body.client_id, cp_key, json.dumps(cp_payload, ensure_ascii=False)),
            )
    return {"ok": True, "document_id": ident, "status": status_name}


@app.get("/v1/info")
def get_info_data(request: Request, client_id: Optional[int] = None):
    with db(request) as conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS info_store (key TEXT PRIMARY KEY, payload TEXT NOT NULL)"
        )
        row = conn.execute("SELECT payload FROM info_store WHERE key='bank_info'").fetchone()
        if not row:
            seed = {
                "notifications": [
                    {"id": "n1", "title": "СМС-подтверждение платежей", "detail": "Активно для всех исходящих переводов", "enabled": True},
                    {"id": "n2", "title": "Уведомления о зачислениях", "detail": "Push и e-mail при поступлении средств", "enabled": True},
                    {"id": "n3", "title": "Предупреждения риск-движка ИИ", "detail": "Уведомлять о новых контрагентах и лимитах", "enabled": True},
                ],
                "security": {
                    "auth_method": "Логин + одноразовый СМС-код (OTP)",
                    "ai_guardrails": "Трёхуровневый скоринг (GREEN / YELLOW / RED)",
                    "session_timeout": "15 минут неактивности",
                },
                "bank_mail": [
                    {"id": "m1", "date": "01.12.2026", "subject": "Обновление тарифов РКО на 2027 год", "status": "Прочитано"},
                    {"id": "m2", "date": "28.11.2026", "subject": "Подтверждение лимитов по счёту", "status": "Новое"},
                ],
                "templates": [
                    {"id": "t1", "title": "Запрос выписки с печатью", "desc": "Официальный запрос в отделение банка"},
                    {"id": "t2", "title": "Уточнение реквизитов платежа", "desc": "Письмо о смене назначения или получателя"},
                    {"id": "t3", "title": "Справка об остатках на счетах", "desc": "Для контрагентов и налоговой"},
                ],
                "branches": [
                    {"name": "ЦБУ №101 (Головной офис)", "address": "г. Минск, пр-т Независимости, 32А", "hours": "09:00 – 19:00"},
                    {"name": "ЦБУ №204 (Бизнес-центр)", "address": "г. Минск, ул. Немига, 5", "hours": "09:00 – 18:00"},
                ],
                "news": [
                    {"date": "01.12.2026", "title": "Запущен AI-помощник с проверкой рисков", "summary": "Ассистент проверяет контрагентов и лимиты до подписания."},
                    {"date": "25.11.2026", "title": "Мгновенные платежи 24/7", "summary": "Переводы в BYN внутри РБ проходят круглосуточно."},
                ],
                "bank_req": {
                    "name": "ОАО «Сбер Банк»",
                    "bic": "BPSBBY2X",
                    "unp": "100219673",
                    "corr_account": "BY00NBRB32000000000000000000",
                },
                "bank_day": {
                    "current_date": FIXTURE_DAY,
                    "rko_hours": "09:00 – 17:30 (Минск)",
                    "instant_payments": "Круглосуточно 24/7",
                },
                "privacy": "Персональные данные и банковская тайна обрабатываются в соответствии с Законом РБ №99-З. ИИ-ассистент не имеет права самостоятельно списывать средства без подтверждения клиента.",
            }
            conn.execute(
                "INSERT INTO info_store(key, payload) VALUES('bank_info', ?)",
                (json.dumps(seed, ensure_ascii=False),),
            )
            info = seed
        else:
            info = json.loads(row[0])
        client_rows = conn.execute("SELECT id, payload FROM clients ORDER BY id").fetchall()
        cid = client_id or (client_rows[0][0] if client_rows else 0)
        acc_count = conn.execute("SELECT count(*) FROM accounts WHERE client=?", (cid,)).fetchone()[0]
        doc_count = conn.execute("SELECT count(*) FROM documents WHERE client=?", (cid,)).fetchone()[0]
        info["db_stats"] = {"client_id": cid, "accounts_count": acc_count, "documents_count": doc_count}
        return info
