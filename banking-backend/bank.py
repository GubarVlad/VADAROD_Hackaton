import json
import re
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request

from safety import HISTORY_DISABLED, settings

ROOT = Path(__file__).parent
bank = APIRouter(prefix="/api/v1", tags=["Mock банк"])
TOKEN = uuid4().hex
ACCOUNT = "COMMON_COLUMNS_CUSTOMER_ACCOUNT"
RECIPIENT = "COMMON_COLUMNS_CONTRAGENT"
AMOUNT = "COMMON_COLUMNS_AMOUNT"
PURPOSE = "PAYMENT_PURPOSE"
DATE = "COMMON_COLUMNS_DOC_DATE"
STATUS = {"Черновик": 17000, "Принят банком": 17020, "Исполнен": 17041}


@contextmanager
def db(request):
    conn = sqlite3.connect(request.app.state.database, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def attrs(doc):
    return {entry["enumName"]: entry["value"] for entry in doc["attributes"]}


def minor(value):
    amount = Decimal(str(value).replace(",", "."))
    if not amount.is_finite() or amount <= 0 or amount > Decimal("1000000000") or amount * 100 != (amount * 100).to_integral_value():
        raise ValueError("Invalid amount")
    return int(amount * 100)


def money(amount):
    return f"{Decimal(amount) / 100:.2f}"


def doc_date(fields):
    value = fields.get(DATE)
    return datetime.strptime(value, "%d.%m.%Y").date().isoformat() if value else ""


def authorize(request, client):
    if request.headers.get("Authorization") != "Bearer " + TOKEN or request.headers.get("X-Client-ID") != str(client):
        raise HTTPException(403, "Требуется контекст тестового банка")
    if request.headers.get("X-Mock-Failure") == "500":
        raise HTTPException(500, "Ошибка тестового банка")


def payload(conn, table, client, key=None):
    if table == "clients":
        row = conn.execute("SELECT payload FROM clients WHERE id=?", (client,)).fetchone()
    else:
        row = conn.execute(f"SELECT payload FROM {table} WHERE client=? AND id=?", (client,key)).fetchone()
    if row is None:
        raise HTTPException(404, "Запись не найдена")
    return json.loads(row[0])


@bank.get("/clients/{client}")
def client_info(request: Request, client: int):
    authorize(request, client)
    with db(request) as conn:
        return payload(conn,"clients",client)


@bank.get("/clients/{client}/counterparties")
def counterparties(request: Request, client: int):
    authorize(request, client)
    with db(request) as conn:
        payload(conn,"clients",client)
        return [json.loads(row[0]) for row in conn.execute("SELECT payload FROM counterparties WHERE client=?", (client,))]


@bank.get("/accounts/{number}/balance")
def balance(request: Request, number: str):
    try:
        client = int(request.headers.get("X-Client-ID",""))
    except ValueError:
        raise HTTPException(403, "Не выбран клиент")
    authorize(request, client)
    with db(request) as conn:
        row = conn.execute("SELECT balance FROM accounts WHERE client=? AND number=?", (client,number)).fetchone()
        if row is None:
            raise HTTPException(404, "Счёт не найден")
        from demo_restore import currency_for
        currency=currency_for(conn,client,number)
        return {"clientId":client,"accountNumber":number,"currency":{"code":{'BYN':'933','USD':'840','RUB':'643'}.get(currency,''),"alphaCode":currency},"balance":money(row[0])}


@bank.get("/clients/{client}/documents")
def documents(request: Request, client: int, docType: str = "", statusId: int = 0, dateFrom: str = "",
              dateTo: str = "", accountNumber: str = "", limit: int = 20, offset: int = 0, isFavorite: bool = None):
    authorize(request, client)
    with db(request) as conn:
        payload(conn,"clients",client)
        context = conn.execute("SELECT account FROM sessions WHERE id=? AND client=?",
                               (request.headers.get("X-Session-ID"),client)).fetchone()
        if not context:
            raise HTTPException(403,"Нет контекста счёта")
        if not settings(conn,client,context["account"])[0]:
            raise HTTPException(403,HISTORY_DISABLED)
        docs = [json.loads(row[0]) for row in conn.execute("SELECT payload FROM documents WHERE client=?", (client,))]
    selected = []
    for doc in docs:
        if doc.get("direction") == "in":
            continue
        date = doc_date(attrs(doc))
        if (accountNumber and attrs(doc).get(ACCOUNT) != accountNumber or docType and doc.get("docType") != docType or statusId and doc["status"]["id"] != statusId
                or dateFrom and date < dateFrom or dateTo and date > dateTo
                or isFavorite is not None and doc.get("isFavorite",False) != isFavorite):
            continue
        selected.append(doc)
    return sorted(selected, key=lambda x:(doc_date(attrs(x)),x["id"]), reverse=True)[max(0,offset):max(0,offset)+max(1,min(100,limit))]


def save(conn, client, doc):
    conn.execute("INSERT INTO documents VALUES(?,?,?) ON CONFLICT(client,id) DO UPDATE SET payload=excluded.payload",
                 (client,doc["id"],json.dumps(doc,ensure_ascii=False)))


def credit_internal_recipient(conn, sender_client: int, fields: dict) -> None:
    """Credit internal recipient account and record an incoming document if the IBAN belongs to this bank."""
    target_account = re.sub(r"\s+", "", fields.get("COMMON_COLUMNS_CONTRAGENT_ACCOUNT") or "").upper()
    from_account = re.sub(r"\s+", "", fields.get(ACCOUNT) or "").upper()
    if not target_account or (target_account == from_account):
        return
    amount = minor(fields[AMOUNT])
    recipient_rows = conn.execute(
        "SELECT client FROM accounts WHERE number=?",
        (target_account,),
    ).fetchall()
    if not recipient_rows:
        return
    recipient_client = recipient_rows[0][0]
    from demo_restore import currency_for
    payment_currency=currency_for(conn,sender_client,from_account)
    if currency_for(conn,recipient_client,target_account) != payment_currency:
        raise HTTPException(422,'Валюты счетов различаются. Автоматическая конвертация не выполняется.')
    if len(recipient_rows) > 1:
        target_name = (fields.get(RECIPIENT) or "").casefold().strip()
        target_tokens = {t for t in re.findall(r"[а-яa-z0-9]+", target_name) if len(t) >= 3 and t not in {"ооо", "оао", "зао", "руп", "чуп", "одо"}}
        best_score = -1
        for (cid,) in recipient_rows:
            crow = conn.execute("SELECT payload FROM clients WHERE id=?", (cid,)).fetchone()
            cname = (json.loads(crow[0]).get("name", "") if crow else "").casefold()
            ctokens = {t for t in re.findall(r"[а-яa-z0-9]+", cname) if len(t) >= 3}
            score = len(target_tokens & ctokens) * 10 + (1 if cid != sender_client else 0)
            if score > best_score:
                best_score = score
                recipient_client = cid
    conn.execute(
        "UPDATE accounts SET balance=balance+? WHERE client=? AND number=?",
        (amount, recipient_client, target_account),
    )
    sender_row = conn.execute("SELECT payload FROM clients WHERE id=?", (sender_client,)).fetchone()
    sender_name = json.loads(sender_row[0]).get("name", f"Клиент {sender_client}") if sender_row else f"Клиент {sender_client}"
    sender_unp = json.loads(sender_row[0]).get("unp", "") if sender_row else ""
    next_id = (conn.execute("SELECT max(id)+1 FROM documents").fetchone()[0]) or 1
    in_doc = {
        "id": next_id,
        "currency": payment_currency,
        "docType": "PAYDOCBY",
        "direction": "in",
        "status": {"id": STATUS["Исполнен"], "name": "Исполнен"},
        "attributes": [
            {"enumName": ACCOUNT, "value": target_account},
            {"enumName": RECIPIENT, "value": sender_name},
            {"enumName": AMOUNT, "value": money(amount)},
            {"enumName": PURPOSE, "value": fields.get(PURPOSE) or "Поступление средств"},
            {"enumName": DATE, "value": fields.get(DATE) or datetime.now().strftime("%d.%m.%Y")},
            {"enumName": "COMMON_COLUMNS_CONTRAGENT_ACCOUNT", "value": from_account},
            {"enumName": "COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER", "value": sender_unp},
        ],
    }
    save(conn, recipient_client, in_doc)


@bank.post("/clients/{client}/documents",status_code=201)
def create(request: Request, client: int, body: dict):
    authorize(request,client)
    key = request.headers.get("X-Idempotency-Key")
    if not key:
        raise HTTPException(400,"Требуется X-Idempotency-Key")
    with db(request) as conn:
        conn.execute("BEGIN IMMEDIATE")
        payload(conn,"clients",client)
        row = conn.execute("SELECT document FROM creation WHERE client=? AND key=?", (client,key)).fetchone()
        if row:
            return payload(conn,"documents",client,row[0])
        ident = conn.execute("SELECT max(id)+1 FROM documents").fetchone()[0]
        doc = {"id":ident,"docType":"PAYDOCBY","attributes":[],"status":{"id":STATUS["Черновик"],"name":"Черновик"}}
        save(conn,client,doc)
        conn.execute("INSERT INTO creation VALUES(?,?,?)",(client,key,ident))
        return doc


@bank.patch("/clients/{client}/documents/{ident}")
def fill(request: Request, client: int, ident: int, body: dict):
    authorize(request,client)
    with db(request) as conn:
        conn.execute("BEGIN IMMEDIATE")
        doc = payload(conn,"documents",client,ident)
        if doc["status"]["name"] != "Черновик":
            raise HTTPException(409,"Документ недоступен для изменения")
        doc["attributes"] = body["attributes"]
        save(conn,client,doc)
        return doc


@bank.post("/clients/{client}/documents/{ident}/sign")
def sign(request: Request, client: int, ident: int):
    authorize(request,client)
    with db(request) as conn:
        conn.execute("BEGIN IMMEDIATE")
        doc = payload(conn,"documents",client,ident)
        approval = conn.execute("SELECT decision, snapshot, public_id FROM approvals WHERE client=? AND document=?",
                                (client,ident)).fetchone()
        if not approval or approval["decision"] != "confirm" or request.headers.get("X-Idempotency-Key") != approval["public_id"]:
            raise HTTPException(409,"Нет явного подтверждения")
        if doc["status"]["name"] in ("Принят банком","Исполнен"):
            return doc
        if doc["status"]["name"] != "Черновик" or json.loads(approval["snapshot"]) != doc["attributes"]:
            raise HTTPException(409,"Черновик изменился")
        fields = attrs(doc)
        amount = minor(fields[AMOUNT])
        allowed, limit, _, allow_payments = settings(conn,client,fields[ACCOUNT])
        if not allow_payments:
            raise HTTPException(403,"Подготовка и проведение платежей отключены в настройках доступа ИИ.")
        safety = conn.execute("SELECT * FROM draft_safety WHERE draft=?",(approval["public_id"],)).fetchone()
        if not allowed and (not safety or safety["uses_history"]):
            raise HTTPException(403,HISTORY_DISABLED)
        if safety and safety["warning"] and not safety["reviewed"]:
            raise HTTPException(409,"Сначала отметьте, что сверили реквизиты получателя")
        if amount > limit:
            raise HTTPException(409,f"Платёж {money(amount)} BYN превышает текущий лимит {money(limit)} BYN.")
        if not fields.get(PURPOSE) or not fields.get("COMMON_COLUMNS_CONTRAGENT_ACCOUNT"):
            raise HTTPException(409,"Черновик сохранён. Для проведения нужны проверенные реквизиты и назначение платежа.")
        details = json.loads(fields.get("PHOTO_DETAILS") or "{}")
        from risk_engine import validate_iban
        if details.get('route') not in ('RU','IBAN') and not validate_iban(fields.get('COMMON_COLUMNS_CONTRAGENT_ACCOUNT','')):
            raise HTTPException(409,'Некорректный IBAN получателя: требуется 28 символов. Сверьте реквизиты.')
        if details.get("route")=="RU" and not all(details.get(k) for k in ("account","inn","bic","correspondent")):
            raise HTTPException(409,"Неполные российские реквизиты: нужны счёт, ИНН, БИК и корреспондентский счёт.")
        changed = conn.execute("UPDATE accounts SET balance=balance-? WHERE client=? AND number=? AND balance>=?",
                               (amount,client,fields[ACCOUNT],amount)).rowcount
        if not changed:
            raise HTTPException(409,"Недостаточно средств на выбранном счёте")
        doc["balance_after"] = money(conn.execute("SELECT balance FROM accounts WHERE client=? AND number=?", (client,fields[ACCOUNT])).fetchone()[0])
        doc["status"] = {"id":STATUS["Исполнен"],"name":"Исполнен"}
        save(conn,client,doc)
        credit_internal_recipient(conn, client, fields)
        return doc
