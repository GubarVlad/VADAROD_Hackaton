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
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from typing import Optional, Literal

from bank import ACCOUNT, AMOUNT, DATE, PURPOSE, RECIPIENT, ROOT, TOKEN, attrs, bank, db, doc_date, minor, money, payload

from intent_provider import load_intent_provider
from safety import HISTORY_DISABLED, HISTORY_UNKNOWN, NEW_RECIPIENT, settings
from media import router as media_router

FIXTURE_DAY = "01.12.2026"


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
        CREATE TABLE IF NOT EXISTS approvals(public_id TEXT PRIMARY KEY, session TEXT, client INTEGER, document INTEGER,
            snapshot TEXT, decision TEXT, origin_trace TEXT, UNIQUE(client,document));
        CREATE TABLE IF NOT EXISTS payment_settings(client INTEGER,account TEXT,allow_history INTEGER NOT NULL,
            limit_minor INTEGER NOT NULL CHECK(limit_minor>0),PRIMARY KEY(client,account));
        CREATE TABLE IF NOT EXISTS draft_safety(draft TEXT PRIMARY KEY REFERENCES approvals(public_id),
            uses_history INTEGER NOT NULL,warning TEXT,reviewed INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS payment_sms(draft TEXT PRIMARY KEY REFERENCES approvals(public_id),
            code TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS creation(client INTEGER,key TEXT,document INTEGER,PRIMARY KEY(client,key));
        CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,session TEXT,trace TEXT,step TEXT,status INTEGER,
             duration_ms INTEGER, recorded_at TEXT DEFAULT CURRENT_TIMESTAMP);
        """)
    with connect(f"file:{ROOT / 'knowledge.sqlite'}?mode=ro",uri=True) as conn:
        app.state.catalog = dict(conn.execute("SELECT id,title FROM operations"))
    app.state.intent_provider = provider
    yield


app = FastAPI(title="API банковского помощника для PWA", version="1.0", lifespan=startup)
app.add_middleware(CORSMiddleware,allow_origins=os.environ.get("PWA_ORIGINS","http://localhost:5173,http://127.0.0.1:5173").split(","),
                   allow_methods=["GET","POST"],allow_headers=["Content-Type"])
app.include_router(bank)
app.include_router(media_router)


@app.get("/preview", include_in_schema=False)
def preview():
    return FileResponse(ROOT / "preview.html", media_type="text/html")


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


class SafetySettings(BaseModel):
    allow_history: bool
    limit_minor: int = Field(ge=1,le=100000000000)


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
    recipient_account: Optional[str] = None
    currency: Literal["BYN"]
    bank_status: str


class DraftView(DocumentView):
    draft_id: str
    recipient_warning: Optional[str] = None


class Reply(BaseModel):
    status: Literal["answer","clarification","confirmation_required","error","executed","cancelled","accepted"]
    message: str
    trace_id: str
    facts: dict = Field(default_factory=dict)
    assumptions: list[str] = Field(default_factory=list)
    steps: list[str] = Field(default_factory=list)
    draft: Optional[DraftView] = None
    options: list[Option] = Field(default_factory=list)


@app.get("/health")
def health(request: Request):
    return {"status":"ok","model":request.app.state.intent_provider.model}


@app.get("/v1/clients")
def clients(request: Request):
    with db(request) as conn:
        return [{"client_id":r[0],"name":json.loads(r[1])["name"],
                 "accounts":[x[0] for x in conn.execute("SELECT number FROM accounts WHERE client=? ORDER BY number",(r[0],))]}
                for r in conn.execute("SELECT id,payload FROM clients ORDER BY id")]


@app.post("/v1/sessions", status_code=201)
def create_session(request: Request, body: SessionIn):
    ident = uuid4().hex
    with db(request) as conn:
        payload(conn,"clients",body.client_id)
        accounts = [r[0] for r in conn.execute("SELECT number FROM accounts WHERE client=? ORDER BY number",(body.client_id,))]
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
    allowed, limit = current_settings(request,session(request,ident))
    return SafetySettings(allow_history=allowed,limit_minor=limit)


@app.post("/v1/sessions/{ident}/settings", response_model=SafetySettings)
def update_settings(request: Request, ident: str, body: SafetySettings):
    ctx = session(request,ident)
    with db(request) as conn:
        conn.execute("""INSERT INTO payment_settings VALUES(?,?,?,?)
                        ON CONFLICT(client,account) DO UPDATE SET allow_history=excluded.allow_history,
                        limit_minor=excluded.limit_minor""",
                     (ctx["client"],ctx["account"],body.allow_history,body.limit_minor))
        if not body.allow_history:
            conn.execute("UPDATE sessions SET context='{}' WHERE client=? AND account=?",
                         (ctx["client"],ctx["account"]))
    log(request,ident,str(uuid4()),"user_update_safety_settings",200)
    return body


def log(request, ident, trace, step, status, duration=0):
    with db(request) as conn:
        conn.execute("INSERT INTO audit(session,trace,step,status,duration_ms) VALUES(?,?,?,?,?)",
                     (ident,trace,step,status,duration))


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
            "recipient_account":values.get("COMMON_COLUMNS_CONTRAGENT_ACCOUNT"),
            "currency":"BYN","bank_status":doc["status"]["name"]}


def finish(request, ctx, reply, pending=None, remember=True):
    context = json.loads(ctx["context"])
    context["pending"] = pending
    if remember:
        context["last"] = reply.model_dump()
    with db(request) as conn:
        conn.execute("UPDATE sessions SET context=? WHERE id=?",(json.dumps(context,ensure_ascii=False),ctx["id"]))
    return reply


def explicit_amount(text, proposed):
    normalized = re.sub(r"(?<=\d)[ \u00a0\u202f](?=\d{3}(?!\d))", "",text).replace(",",".")
    amount = proposed.replace(" ","").replace(",",".")
    if re.fullmatch(r"\d+(?:\.\d+)?",amount) and re.search(
            r"(?<![\d.])"+re.escape(amount)+r"(?![\d.])",normalized):
        return amount
    values = re.findall(r"(?<![\d.\-−])(\d+(?:\.\d+)?)\s*(?:byn|руб(?:лей|ля)?)(?!\w)",normalized,re.I)
    return values[0] if len(values)==1 else ""


@app.post("/v1/sessions/{ident}/messages", response_model=Reply)
async def chat(request: Request, ident: str, body: ChatIn):
    ctx = session(request,ident)
    context = json.loads(ctx["context"])
    pending = context.get("pending") or {}
    trace = str(uuid4())
    text = body.message.strip()
    lower = text.casefold().replace("ё","е")
    def reply(status,message,**kwargs):
        return Reply(status=status,message=message,trace_id=trace,**kwargs)
    if re.search(r"почему|объясни|откуда (?:эти|взял|сумма|цифр)",lower):
        last = context.get("last")
        if last:
            return reply("answer",last["message"]+" "+" → ".join(last["steps"]), facts=last["facts"],
                         assumptions=last["assumptions"],steps=last["steps"])
        return reply("clarification","Сначала выполните запрос, чтобы я мог объяснить результат.")
    if lower in {"да","нет","подтверждаю","согласен","согласна"}:
        return reply("answer","Для подтверждения или отмены используйте кнопку под конкретным черновиком.")
    provider = request.app.state.intent_provider
    try:
        start = time.monotonic()
        parsed = await provider.classify(text,pending.get("intent"),request.app.state.catalog)
        intent = parsed.model_dump()
        log(request,ident,trace,provider.audit_step,200,int((time.monotonic()-start)*1000))
    except (httpx.HTTPError,ValueError,KeyError):
        log(request,ident,trace,provider.audit_step,503)
        return finish(request,ctx,reply("error","Модель недоступна. Проверьте настройки провайдера и повторите запрос."),pending)
    operation = intent["intent"]
    selected_id = int(text) if text.isdecimal() and len(text) <= 16 and int(text) in pending.get("options", []) else None
    if selected_id is not None:
        operation = pending["intent"]
    forecast_only = re.search(r"\bесли\b|хватит|только посчитай|прикин|не (?:оформляй|плати|создавай)",lower)
    if forecast_only or ("сколько останется" in lower and not re.search(r"повтори|подготовь",lower)):
        operation = "forecast"
    if re.search(r"повтори(?:те)?|такой же плат[её]ж",lower) and not forecast_only:
        operation = "repeat"
    action_words = re.search(r"повтори|подготовь|оформи|оплати|заплати|переведи|перечисли|создай|сделай",lower)
    if re.search(r"переведи|перечисли|заплати|оплати",lower) and operation in ("unknown","search") and not forecast_only:
        operation = "payment"
    if operation in ("repeat","payment") and not action_words and pending.get("intent") != operation:
        operation = "search"
    if operation in ("repeat","payment","forecast") and re.search(r"(?:^|\s)[−-]\s*\d",text):
        return finish(request,ctx,reply("clarification","Укажите положительную сумму в BYN.",steps=["Проверка суммы: отрицательное значение"]),
                      {"intent":operation})
    prefix = f"/clients/{ctx['client']}"
    async def call(method,path,step,**kwargs):
        return await api(request,ctx,trace,method,path,step=step,failure=body.simulate_bank_error,**kwargs)
    try:
        if operation == "balance":
            bal = await call("GET",f"/accounts/{ctx['account']}/balance","get_balance")
            return finish(request,ctx,reply("answer",f"На выбранном счёте доступно {bal['balance']} BYN.",
                                            facts=bal,steps=["Получен актуальный баланс из API"]))
        if operation not in {"repeat","search","forecast","payment"}:
            if hasattr(provider, "chat_reply"):
                with db(request) as conn:
                    bal_row = conn.execute("SELECT balance FROM accounts WHERE client=? AND number=?", (ctx["client"], ctx["account"])).fetchone()
                    client_obj = payload(conn, "clients", ctx["client"])
                    docs_rows = [json.loads(r[0]) for r in conn.execute("SELECT payload FROM documents WHERE client=?", (ctx["client"],))]
                bal_str = money(bal_row[0]) if bal_row else "0.00"
                ctx_summary = (
                    f"Клиент: {client_obj.get('name')}, УНП: {client_obj.get('unp')}, "
                    f"Счёт: {ctx['account']}, Баланс: {bal_str} BYN, "
                    f"Всего документов в истории: {len(docs_rows)}."
                )
                llm_answer = await provider.chat_reply(text, ctx_summary)
                if llm_answer:
                    return finish(request, ctx, reply("answer", llm_answer, steps=["Сформирован ответ локальной LLM с учётом данных счёта"]))
            return finish(request,ctx,reply("answer","Могу показать баланс, найти платёж, рассчитать остаток или подготовить повтор."))
        query = intent["recipient"] or pending.get("recipient","")
        # A document selection is accepted only from candidates saved for this session.
        params = {"docType":"PAYDOCBY","limit":100}
        dates = {"dateFrom":intent["date_from"],"dateTo":intent["date_to"]}
        if "ноябр" in lower:
            dates = {"dateFrom":"2026-11-01","dateTo":"2026-11-30"}
        for k,v in dates.items():
            if re.fullmatch(r"\d{4}-\d\d-\d\d",v):
                params[k]=v
        steps = []
        allowed, _ = current_settings(request,ctx)
        named = explicit_amount(text,intent["amount"])
        async def make_draft(fields, steps, source=None, warning=None):
            amount = minor(fields[AMOUNT])
            allowed_now, limit = current_settings(request,ctx)
            if source and not allowed_now:
                raise BankFailure(403,HISTORY_DISABLED)
            if amount > limit:
                log(request,ident,trace,"payment_limit",409)
                return finish(request,ctx,reply("error",f"Платёж {money(amount)} BYN превышает лимит {money(limit)} BYN.",
                              facts={"payment_limit":money(limit)},steps=steps+["Проверен лимит до создания черновика"]))
            bal = await call("GET",f"/accounts/{ctx['account']}/balance","get_balance")
            if amount > int(100 * Decimal(bal["balance"])):
                return finish(request,ctx,reply("error",f"Для платежа нужно {money(amount)} BYN, доступно {bal['balance']} BYN.",
                                                facts={"balance":bal["balance"]},steps=steps+["Проверен баланс"]))
            public_id = str(uuid4())
            doc = await call("POST",prefix+"/documents","create_draft",key=public_id,json={"docType":"PAYDOCBY"})
            attributes = [{"enumName":key,"value":value} for key,value in fields.items()]
            doc = await call("PATCH",prefix+f"/documents/{doc['id']}","fill_draft",json={"attributes":attributes})
            with db(request) as conn:
                conn.execute("INSERT INTO approvals VALUES(?,?,?,?,?,NULL,?)",
                             (public_id,ident,ctx["client"],doc["id"],json.dumps(doc["attributes"]),trace))
                conn.execute("INSERT INTO draft_safety(draft,uses_history,warning) VALUES(?,?,?)",
                             (public_id,bool(source),warning))
            facts = {"balance":bal["balance"]}
            if source:
                facts["source_document"] = source
            return finish(request,ctx,reply("confirmation_required","Черновик готов. Проверьте сумму, получателя и назначение.",
                          draft={"draft_id":public_id,"recipient_warning":warning,**view(doc)},facts=facts,
                          steps=steps+["Проверены лимит и остаток","Создан и заполнен черновик"]))

        if operation == "payment":
            cps = await call("GET",prefix+"/counterparties","get_counterparties")
            matches = [c for c in cps if contains(text,c["name"]) or c["unp"] in text]
            if not matches and pending.get("intent")=="payment" and not action_words:
                matches = [c for c in cps if c["counterparty_id"] == pending.get("counterparty")]
            followup = pending if pending.get("intent")=="payment" and not action_words else {}
            amount_text = named or followup.get("amount")
            purpose_match = re.search(r"(?:назначение\s*[:–-]\s*|\bза\s+)(.+)",text,re.I)
            purpose = purpose_match.group(1).strip(" .") if purpose_match else followup.get("purpose")
            if len(matches) != 1 or not amount_text or not purpose:
                return finish(request,ctx,reply("clarification","Укажите получателя, сумму в BYN и назначение платежа.",
                                   options=[{"label":c["name"],"value":c["name"]} for c in matches] if len(matches)>1 else [],
                                   steps=["Проверен справочник контрагентов"]),
                              {"intent":"payment","amount":amount_text,"purpose":purpose,
                               "counterparty":matches[0]["counterparty_id"] if len(matches)==1 else None})
            try:
                amount = minor(amount_text)
            except (ArithmeticError,ValueError):
                return finish(request,ctx,reply("clarification","Укажите положительную сумму в BYN с точностью до копейки."))
            cp = matches[0]
            if not re.fullmatch(r"BY[A-Z0-9]{26}",cp.get("account","")) or not re.fullmatch(r"\d{9}",cp.get("unp","")):
                return finish(request,ctx,reply("error","Реквизиты получателя в справочнике неполные."))
            _, limit = current_settings(request,ctx)
            warning = HISTORY_UNKNOWN
            if allowed and amount <= limit:
                history = await call("GET",prefix+"/documents","check_recipient_history",params={"statusId":17041,"limit":100})
                known = any(attrs(d).get(ACCOUNT)==ctx["account"] and
                            attrs(d).get("COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER")==cp["unp"] and
                            attrs(d).get("COMMON_COLUMNS_CONTRAGENT_ACCOUNT")==cp["account"] for d in history)
                warning = None if known else NEW_RECIPIENT
            fields = {ACCOUNT:ctx["account"],RECIPIENT:cp["name"],AMOUNT:money(amount),PURPOSE:purpose,DATE:FIXTURE_DAY,
                      "COMMON_COLUMNS_CONTRAGENT_ACCOUNT":cp["account"],
                      "COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER":cp["unp"]}
            if cp.get("bic"):
                fields["COMMON_COLUMNS_CONTRAGENT_BANK_BIC"] = cp["bic"]
            return await make_draft(fields,["Получатель и реквизиты взяты из справочника"],warning=warning)
        if not allowed and (operation != "forecast" or not named):
            log(request,ident,trace,"history_access_denied",403)
            return finish(request,ctx,reply("error",HISTORY_DISABLED,steps=["Доступ к выписке остановлен настройкой"]))
        records = [] if operation=="forecast" and named else await call("GET",prefix+"/documents","search_documents",params=params)
        historical = [doc for doc in records if doc["status"]["name"]=="Исполнен" and attrs(doc).get(AMOUNT)
                      and attrs(doc).get(ACCOUNT)==ctx["account"]]
        if not (operation=="forecast" and named):
            steps.append("Получены проведённые документы выбранного счёта")
        explicit = [doc for doc in historical if contains(text,attrs(doc).get(RECIPIENT) or "")]
        found = [doc for doc in historical if doc["id"]==selected_id] if selected_id else explicit
        if not found and query and (contains(text, query) or query == pending.get("recipient")) and not selected_id:
            found = [doc for doc in historical if contains(query,attrs(doc).get(RECIPIENT) or "")]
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
            return finish(request,ctx,reply("answer",f"Баланс {bal['balance']} BYN, расходы {money(costs)} BYN. " +
                (f"Останется {money(remaining)} BYN." if remaining>=0 else f"Не хватит {money(-remaining)} BYN."),
                facts={"balance":bal["balance"],"expenses":money(costs),"projected_balance":money(remaining),
                       "documents":[] if named else [view(d) for d in (found or historical)]},assumptions=[assumption],
                steps=steps+["Получен актуальный баланс","Вычтены указанные расходы"]))
        if operation == "repeat" and not found and not re.search(r"аренд|плат[её]ж|операци|документ",lower):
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
            return finish(request,ctx,reply("answer",f"{fact['date']} · {fact['recipient']} · {fact['amount']} BYN. {fact['purpose']}",
                                            facts={"source_document":fact},steps=steps+["Выбран исходный документ из ответа API"]))
        excluded = {DATE,"COMMON_COLUMNS_DOC_NUMBER","COMMON_COLUMNS_DATE_RECEIVED","COMMON_COLUMNS_DATE_EXECUTED"}
        fields = {k:v for k,v in attrs(source).items() if k not in excluded}
        fields[DATE] = FIXTURE_DAY
        return await make_draft(fields,steps+["Реквизиты взяты из исходного документа"],source=fact)
    except BankFailure as error:
        return finish(request,ctx,reply("error","Тестовый банк временно не отвечает. Повторите запрос или измените параметры."
                                        if error.status>=500 else str(error.detail),
                                        facts={"bank_http_status":error.status},steps=["Банковский вызов завершился ошибкой"]),pending)


@app.post("/v1/sessions/{ident}/drafts/{draft_id}/sms", response_model=SmsChallenge)
def issue_sms(request: Request, ident: str, draft_id: str):
    session(request,ident)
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
        if body.action=="confirm" and safety and safety["warning"] and not safety["reviewed"]:
            if not body.reviewed_recipient:
                raise HTTPException(409,"Сначала отметьте, что сверили реквизиты получателя")
            conn.execute("UPDATE draft_safety SET reviewed=1 WHERE draft=?",(draft_id,))
            conn.execute("INSERT INTO audit(session,trace,step,status,duration_ms) VALUES(?,?,?,?,0)",
                         (ident,trace,"user_review_recipient",200))
        conn.execute("UPDATE approvals SET decision=? WHERE public_id=?",(body.action,draft_id))
    log(request,ident,trace,"user_"+body.action,200)
    if body.action == "cancel":
        return finish(request,ctx,Reply(status="cancelled",message="Черновик отменён.",trace_id=trace,
                                        steps=["Получена отмена пользователя"]))
    try:
        doc = await api(request,ctx,trace,"POST",f"/clients/{ctx['client']}/documents/{row['document']}/sign",
                        step="sign_mock_document",key=draft_id)
    except BankFailure as error:
        return finish(request,ctx,Reply(status="error",message=str(error.detail or "Статус отправки неизвестен. Повторите запрос для того же черновика."),
                                        trace_id=trace,facts={"bank_http_status":error.status,"origin_trace_id":row["origin_trace"]},
                                        steps=["Пользователь подтвердил тестовый СМС-код","Тестовый банк не завершил проведение"]))
    return finish(request,ctx,Reply(status="executed" if doc["status"]["name"]=="Исполнен" else "accepted",
                   message=f"Тестовый документ №{doc['id']}. Статус: {doc['status']['name']}.",trace_id=trace,
                   facts={"receipt":view(doc),"origin_trace_id":row["origin_trace"]},
                   steps=["Получено подтверждение с тестовым СМС-кодом","Тестовый банк повторно проверил баланс и вернул статус"]))


class DirectPaymentIn(BaseModel):
    client_id: int
    from_account: str
    recipient_name: str
    recipient_account: str = ""
    recipient_unp: str = ""
    amount: float = Field(gt=0)
    purpose: str = "Оплата по договору"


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

        target_client = client_id or (int(companies[0]["id"]) if companies else 0)
        acc_rows = conn.execute(
            "SELECT number, balance FROM accounts WHERE client=? ORDER BY number",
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
                "currency": "BYN",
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
                "currency": "BYN",
                "docType": "Платёжное поручение",
                "customerName": v["recipient"] or v["recipient_account"] or "Контрагент",
                "isFavorite": bool(d.get("isFavorite", False)),
            })
            if status_name == "Исполнен":
                transactions.append({
                    "id": f"tx_{v['document_id']}",
                    "accountId": v["account_number"] or (accounts[0]["id"] if accounts else ""),
                    "date": v["date"] or FIXTURE_DAY,
                    "direction": "out",
                    "amount": amt,
                    "currency": "BYN",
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
        rows = conn.execute("SELECT id, payload FROM documents WHERE client=?", (client_id,)).fetchall()
        for doc_id, raw in rows:
            doc = json.loads(raw)
            if doc.get("status", {}).get("name") in ("На подпись", "Черновик"):
                doc["status"] = {"id": 17041, "name": "Исполнен"}
                conn.execute(
                    "UPDATE documents SET payload=? WHERE client=? AND id=?",
                    (json.dumps(doc, ensure_ascii=False), client_id, doc_id),
                )
    return {"ok": True}


@app.post("/v1/payments/direct")
def create_direct_payment(request: Request, body: DirectPaymentIn):
    amount_minor = minor(str(round(body.amount, 2)))
    with db(request) as conn:
        conn.execute("BEGIN IMMEDIATE")
        changed = conn.execute(
            "UPDATE accounts SET balance=balance-? WHERE client=? AND number=? AND balance>=?",
            (amount_minor, body.client_id, body.from_account, amount_minor),
        ).rowcount
        if not changed:
            raise HTTPException(409, "Недостаточно средств на выбранном счёте")
        ident = (conn.execute("SELECT max(id)+1 FROM documents").fetchone()[0]) or 1
        doc = {
            "id": ident,
            "docType": "PAYDOCBY",
            "status": {"id": 17041, "name": "Исполнен"},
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
    return {"ok": True, "document_id": ident}
