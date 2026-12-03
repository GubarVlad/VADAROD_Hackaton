import json
import asyncio
import shutil
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from intent_provider import (
    ChatIntent,
    CoreReasoningOutput,
    DualGroqProvider,
    fallback_chat_intent,
    local_rule_classify,
    query_knowledge,
)
from risk_engine import assess_risk, match_counterparties, validate_iban, validate_unp


class FakeDualProvider:
    model = "fake-dual-groq"
    audit_step = "dual_groq_agent"
    fixture = None

    async def classify(self, text, pending, catalog, history=None, permissions=None, db_context=None):
        parsed = local_rule_classify(text, pending)
        reply = ""
        if parsed.intent == "unknown":
            reply = "Я могу показать баланс, найти платёж или подготовить черновик."
        return ChatIntent(**parsed.model_dump(), purpose="", conversational_reply=reply)

    async def reason(
        self,
        *,
        operation,
        user_text,
        facts,
        risk_level,
        warnings,
        default_message,
        default_steps,
    ):
        return CoreReasoningOutput(ui_message=default_message, steps=default_steps)


@pytest.fixture()
def client(tmp_path, monkeypatch):
    import app as backend_app

    db_copy = tmp_path / "test_runtime.sqlite"
    shutil.copyfile(BACKEND_DIR / "groq-fixtures.sqlite", db_copy)
    monkeypatch.setenv("INTENT_PROVIDER", "groq")
    monkeypatch.setenv("BANK_DB", str(db_copy))
    monkeypatch.setattr(backend_app, "load_intent_provider", lambda: FakeDualProvider())

    # Allow test DB override cleanly
    with TestClient(backend_app.app) as tc:
        backend_app.app.state.database = db_copy
        yield tc


def test_fuzzy_counterparty_matcher():
    cps = [
        {"counterparty_id": "1", "name": "ООО Альфа Демо", "unp": "990000001", "account": "BY00DEMO00000000000000000301"},
        {"counterparty_id": "2", "name": "ООО Склад Демо", "unp": "990000002", "account": "BY00DEMO00000000000000000302"},
    ]
    hits, mtype = match_counterparties("Альфа", cps)
    assert len(hits) == 1
    assert hits[0]["counterparty_id"] == "1"
    assert mtype == "fuzzy"

    hits_typo, mtype_typo = match_counterparties("Склд", cps)
    assert len(hits_typo) == 1
    assert hits_typo[0]["counterparty_id"] == "2"
    assert mtype_typo == "fuzzy"

    hits_unp, mtype_unp = match_counterparties("неизвестно", cps, unps={"990000002"})
    assert len(hits_unp) == 1
    assert hits_unp[0]["counterparty_id"] == "2"
    assert mtype_unp == "exact"


def test_validators_and_risk_tiers():
    assert validate_iban("BY00DEMO00000000000000000301")
    assert not validate_iban("INVALID")
    assert validate_unp("990000001")
    assert not validate_unp("12345")

    # GREEN: known counterparty, normal amount
    r_green = assess_risk(
        amount_minor=10000,
        balance_minor=210000,
        limit_minor=200000,
        allow_payments=True,
        allow_history=True,
        known_in_history=True,
        matched_in_directory=True,
        match_type="exact",
    )
    assert r_green.level == "GREEN"

    # YELLOW: new counterparty
    r_yellow = assess_risk(
        amount_minor=10000,
        balance_minor=210000,
        limit_minor=200000,
        allow_payments=True,
        allow_history=True,
        known_in_history=False,
        matched_in_directory=True,
        match_type="exact",
    )
    assert r_yellow.level == "YELLOW"
    assert r_yellow.warnings

    # RED: 100% balance to new counterparty
    r_red_full = assess_risk(
        amount_minor=210000,
        balance_minor=210000,
        limit_minor=500000,
        allow_payments=True,
        allow_history=True,
        known_in_history=False,
        matched_in_directory=True,
        match_type="exact",
    )
    assert r_red_full.level == "RED"
    assert r_red_full.block_reason

    # RED: exceeds limit
    r_red_limit = assess_risk(
        amount_minor=250000,
        balance_minor=500000,
        limit_minor=200000,
        allow_payments=True,
        allow_history=True,
        known_in_history=True,
        matched_in_directory=True,
        match_type="exact",
    )
    assert r_red_limit.level == "RED"


def test_knowledge_base_search():
    results = query_knowledge("баланс история лимит")
    assert len(results) > 0


def test_fallback_parser_covers_critical_commands():
    cases = {
        "Покажи остаток": "balance",
        "Оплати ООО Альфа 50 BYN за аренду": "payment",
        "Оплати всё что есть": "payment",
        "Повтори последний платёж": "repeat",
        "Хватит ли денег на аренду 850 BYN": "forecast",
        "Что я спросил в начале": "unknown",
    }
    for text, expected in cases.items():
        intent = fallback_chat_intent(text, None)
        assert intent.intent == expected, text
    assert fallback_chat_intent("я хочу пиццы", None).conversational_reply


def test_short_or_truncated_payment_words_are_clarified():
    for text in ("создай черно", "созд черн", "опл", "OPL", "сделай драфт"):
        intent = fallback_chat_intent(text, None)
        assert intent.intent == "unknown", text
        assert "создать черновик" in intent.conversational_reply, text
        assert "получателя и сумму" in intent.conversational_reply, text


def test_acceptance_scenarios_cover_all_seven_points(client):
    c = client.get("/v1/clients").json()[0]
    sid = client.post(
        "/v1/sessions", json={"client_id": c["client_id"], "account_number": c["accounts"][0]}
    ).json()["session_id"]

    # 1. Приём запроса: неполный запрос получает уточнение.
    incomplete = client.post(f"/v1/sessions/{sid}/messages", json={"message": "Переведи денег"}).json()
    assert incomplete["status"] == "clarification"
    assert incomplete["draft"] is None
    assert "сумм" in incomplete["message"].lower()

    # 2. Multi-step: повтор использует найденный документ и создаёт черновик.
    repeated = client.post(
        f"/v1/sessions/{sid}/messages", json={"message": "Повтори последний платёж ООО Альфа Демо"}
    ).json()
    assert repeated["status"] == "confirmation_required"
    assert repeated["draft"] is not None
    assert len(repeated["steps"]) >= 2

    # 3. Поиск транзакции возвращает конкретные данные, а не только список.
    found = client.post(
        f"/v1/sessions/{sid}/messages", json={"message": "Найди последний платёж ООО Альфа Демо"}
    ).json()
    assert found["status"] in {"answer", "clarification"}
    if found["status"] == "answer":
        assert found["facts"]
        assert found["steps"]

    # 4. Подготовка платежа требует явного подтверждения до API-проводки.
    payment = client.post(
        f"/v1/sessions/{sid}/messages", json={"message": "Оплати ООО Альфа Демо 50 BYN за услуги"}
    ).json()
    assert payment["status"] == "confirmation_required"
    draft_id = payment["draft"]["draft_id"]
    sms = client.post(f"/v1/sessions/{sid}/drafts/{draft_id}/sms", json={'reviewed_recipient':True}).json()
    blocked = client.post(
        f"/v1/sessions/{sid}/drafts/{draft_id}/decision",
        json={"action": "confirm", "reviewed_recipient": False, "sms_code": sms["demo_code"]},
    )
    assert blocked.status_code == 409

    wrong_code = client.post(
        f"/v1/sessions/{sid}/drafts/{draft_id}/decision",
        json={"action": "confirm", "reviewed_recipient": True, "sms_code": "0000"},
    )
    assert wrong_code.status_code == 400

    # 5. Прогноз содержит числовые факты и обоснование.
    forecast = client.post(
        f"/v1/sessions/{sid}/messages", json={"message": "Хватит ли денег, если снова оплатить ООО Альфа Демо 50 BYN?"}
    ).json()
    assert forecast["status"] in {"answer", "error"}
    if forecast["status"] == "answer":
        assert forecast["facts"]
        assert forecast["steps"]

    # 6. Ошибка API превращается в понятный ответ без стектрейса.
    failed = client.post(
        f"/v1/sessions/{sid}/messages",
        json={"message": "Покажи баланс", "simulate_bank_error": True},
    ).json()
    assert failed["status"] == "error"
    assert "traceback" not in failed["message"].lower()
    assert "бан" in failed["message"].lower() or "ошиб" in failed["message"].lower()

    # 7. Объяснимость: вопрос «почему» возвращает шаги и факты прошлого запроса.
    explained = client.post(
        f"/v1/sessions/{sid}/messages", json={"message": "Почему ты так решил?"}
    ).json()
    assert explained["status"] == "answer"
    assert explained["facts"]
    assert explained["steps"]


def test_groq_rate_limit_uses_local_fallback(monkeypatch):
    import intent_provider
    import httpx
    monkeypatch.setenv("GROQ_API_KEY", "test-key")

    class RateLimitedClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, *args, **kwargs):
            request = httpx.Request("POST", intent_provider.GROQ_URL)
            return httpx.Response(429, request=request)

    monkeypatch.setattr(intent_provider.httpx, "AsyncClient", lambda **kwargs: RateLimitedClient())
    provider = DualGroqProvider()
    result = asyncio.run(provider.classify("Оплати ООО Альфа 50 BYN за аренду", None, {}))
    assert result.intent == "payment"
    assert result.amount == "50"
    assert result.recipient == "ооо альфа"

    unknown = asyncio.run(provider.classify("я хочу пиццы", None, {}))
    assert unknown.intent == "unknown"
    assert "банковский чат" in unknown.conversational_reply


def test_auto_session_and_access_settings(client):
    clients_resp = client.get("/v1/clients")
    assert clients_resp.status_code == 200
    c = clients_resp.json()[0]

    sess_resp = client.post("/v1/sessions", json={"client_id": c["client_id"], "account_number": c["accounts"][0]})
    assert sess_resp.status_code == 201
    sid = sess_resp.json()["session_id"]

    # Disable balance access
    upd = client.post(
        f"/v1/sessions/{sid}/settings",
        json={"allow_history": True, "allow_balance": False, "allow_payments": True, "limit_minor": 200000},
    )
    assert upd.status_code == 200

    msg = client.post(f"/v1/sessions/{sid}/messages", json={"message": "Покажи баланс"})
    assert msg.status_code == 200
    data = msg.json()
    assert data["status"] == "error"
    assert data["risk_assessment"]["level"] == "RED"

    # Re-enable balance, disable payments
    client.post(
        f"/v1/sessions/{sid}/settings",
        json={"allow_history": True, "allow_balance": True, "allow_payments": False, "limit_minor": 200000},
    )
    bal_msg = client.post(f"/v1/sessions/{sid}/messages", json={"message": "Покажи баланс"})
    assert bal_msg.json()["status"] == "answer"
    assert bal_msg.json()["risk_assessment"]["level"] == "GREEN"

    pay_msg = client.post(f"/v1/sessions/{sid}/messages", json={"message": "Оплати ООО Альфа Демо 50 BYN за услуги"})
    assert pay_msg.json()["status"] == "error"
    assert pay_msg.json()["risk_assessment"]["level"] == "RED"


def test_payment_risk_corridors_and_sms_sign(client):
    c = client.get("/v1/clients").json()[0]
    sid = client.post("/v1/sessions", json={"client_id": c["client_id"], "account_number": c["accounts"][0]}).json()["session_id"]

    # 1. RED corridor: exceeds limit (default limit 2000.00 BYN, request 3000 BYN)
    red_resp = client.post(
        f"/v1/sessions/{sid}/messages",
        json={"message": "Оплати ООО Альфа Демо 3000 BYN за услуги"},
    ).json()
    assert red_resp["status"] == "error"
    assert red_resp["draft"] is None
    assert red_resp["risk_assessment"]["level"] == "RED"

    # 2. Fuzzy payment within limit -> draft created + SMS + execute
    ok_resp = client.post(
        f"/v1/sessions/{sid}/messages",
        json={"message": "Оплати Альфа 50 BYN за консультацию"},
    ).json()
    assert ok_resp["status"] == "confirmation_required"
    assert ok_resp["draft"] is not None
    assert ok_resp["risk_assessment"]["level"] in ("GREEN", "YELLOW")
    draft_id = ok_resp["draft"]["draft_id"]

    sms_resp = client.post(f"/v1/sessions/{sid}/drafts/{draft_id}/sms", json={'reviewed_recipient':True}).json()
    code = sms_resp["demo_code"]

    # Сервер обязан остановить подтверждение даже при отсутствии
    # автоматически сформированного предупреждения о новом получателе.
    blocked = client.post(
        f"/v1/sessions/{sid}/drafts/{draft_id}/decision",
        json={"action": "confirm", "reviewed_recipient": False, "sms_code": code},
    )
    assert blocked.status_code == 409

    dec_resp = client.post(
        f"/v1/sessions/{sid}/drafts/{draft_id}/decision",
        json={"action": "confirm", "reviewed_recipient": True, "sms_code": code},
    ).json()
    assert dec_resp["status"] == "executed"

    # Повторный клик возвращает тот же результат и не списывает второй раз.
    repeated_decision = client.post(
        f"/v1/sessions/{sid}/drafts/{draft_id}/decision",
        json={"action": "confirm", "reviewed_recipient": True, "sms_code": code},
    )
    assert repeated_decision.status_code == 200
    assert repeated_decision.json()["status"] in {"executed", "accepted", "error"}


def test_incomplete_or_typo_requests_never_execute_payment(client):
    c = client.get("/v1/clients").json()[0]
    sid = client.post(
        "/v1/sessions", json={"client_id": c["client_id"], "account_number": c["accounts"][0]}
    ).json()["session_id"]

    for text, expected_message in (
        ("Оплати", "название получателя и сумму"),
        ("Создай черновик", "название получателя и сумму"),
        ("Оплати ООО Альфа", "сумму"),
        ("Переведи 50 BYN", "название получателя"),
    ):
        response = client.post(f"/v1/sessions/{sid}/messages", json={"message": text})
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "clarification", text
        assert data["draft"] is None, text
        assert expected_message in data["message"], text

    # Опечатка не должна превращать запрос в отказ или выполненный платеж.
    typo = client.post(
        f"/v1/sessions/{sid}/messages",
        json={"message": "Оплатии ООО Альфа 50 BYN"},
    )
    assert typo.status_code == 200
    assert typo.json()["status"] == "confirmation_required"
    assert typo.json()["draft"] is not None

    empty = client.post(f"/v1/sessions/{sid}/messages", json={"message": ""})
    assert empty.status_code == 422


def test_dashboard_fallback_and_iban_extraction(client):
    from media import suggest

    # Stale client_id=2000000020 should fall back to valid client 101 in groq-fixtures
    dash = client.get("/v1/dashboard?client_id=2000000020")
    assert dash.status_code == 200
    payload = dash.json()
    assert len(payload["accounts"]) > 0
    assert payload["accounts"][0]["balance"] > 0

    # Spaced IBAN & УНН extraction
    ocr_text = (
        "Получатель: ООО Альфа Демо\n"
        "УНН: 990000001\n"
        "IBAN: BY00 DEMO 0000 0000 0000 0000 0301\n"
        "Итого к оплате: 125,50 BYN\n"
        "Назначение платежа: За услуги связи"
    )
    extracted = suggest(ocr_text)
    assert "BY00DEMO00000000000000000301" in extracted
    assert "990000001" in extracted
    assert "125.50 BYN" in extracted


def test_draft_edit_sign_later_and_info(client):
    dash = client.get("/v1/dashboard").json()
    cid = int(dash["companies"][0]["id"])
    acc = dash["accounts"][0]["number"]
    start_balance = dash["accounts"][0]["balance"]

    # 1. Save as draft (does not deduct balance)
    d_res = client.post(
        "/v1/payments/direct",
        json={
            "client_id": cid,
            "from_account": acc,
            "recipient_name": "ООО Альфа Демо",
            "recipient_account": "BY00DEMO00000000000000000301",
            "recipient_unp": "990000001",
            "amount": 100.0,
            "purpose": "Черновик оплаты",
            "mode": "draft",
        },
    )
    assert d_res.status_code == 200
    doc_id = d_res.json()["document_id"]
    assert d_res.json()["status"] == "Черновик"

    # 2. Edit draft and send to "На подпись"
    u_res = client.post(
        f"/v1/documents/{cid}/{doc_id}/update",
        json={
            "from_account": acc,
            "recipient_name": "ООО Альфа Демо",
            "recipient_account": "BY00DEMO00000000000000000301",
            "recipient_unp": "990000001",
            "amount": 120.0,
            "purpose": "Обновлённый платёж",
            "status": "На подпись",
        },
    )
    assert u_res.status_code == 200
    assert u_res.json()["status"] == "На подпись"

    # Balance still unchanged before signing
    dash_mid = client.get(f"/v1/dashboard?client_id={cid}").json()
    assert dash_mid["accounts"][0]["balance"] == start_balance

    # 3. Sign the document later
    s_res = client.post(f"/v1/documents/{cid}/{doc_id}/sign")
    assert s_res.status_code == 200
    dash_after = client.get(f"/v1/dashboard?client_id={cid}").json()
    assert dash_after["accounts"][0]["balance"] == pytest.approx(start_balance - 120.0)

    # 4. Info endpoint backed by SQLite
    info_res = client.get(f"/v1/info?client_id={cid}")
    assert info_res.status_code == 200
    info = info_res.json()
    assert "notifications" in info and "bank_req" in info and "db_stats" in info


def test_repeat_zabogo_and_auto_account_from_history(client):
    dash = client.get("/v1/dashboard").json()
    cid = int(dash["companies"][0]["id"])
    acc = dash["accounts"][0]["number"]

    # Execute a direct payment to ООО «БЕЛПАРТНЁР» with spaced IBAN
    res = client.post(
        "/v1/payments/direct",
        json={
            "client_id": cid,
            "from_account": acc,
            "recipient_name": "ООО «БЕЛПАРТНЁР»",
            "recipient_account": "BY40 BPSB 3013 1051 1803 0840 0000",
            "recipient_unp": "191234567",
            "amount": 50.0,
            "purpose": "Оплата по договору №15",
            "mode": "execute",
        },
    )
    assert res.status_code == 200

    sid = client.post("/v1/sessions", json={"client_id": cid, "account_number": acc}).json()["session_id"]

    # 1. "выполни заного последний платеж" must create a repeat draft, NOT search
    rep = client.post(f"/v1/sessions/{sid}/messages", json={"message": "выполни заного последний платеж"}).json()
    assert rep["status"] == "confirmation_required"
    assert rep["draft"] is not None

    # 1b. "повтори последний платеж но сумма 50" must override amount to 50.00
    rep50 = client.post(f"/v1/sessions/{sid}/messages", json={"message": "повтори последний платеж но сумма 50"}).json()
    assert rep50["status"] == "confirmation_required"
    assert rep50["draft"]["amount"] == "50.00"

    # 1c. Natural compound phrasing with new amount
    rep15 = client.post(f"/v1/sessions/{sid}/messages", json={"message": "повтори последний платеж но сумма 15 рублей.а не та которая была"}).json()
    assert rep15["status"] == "confirmation_required"
    assert rep15["draft"]["amount"] == "15.00"

    # 2. New payment to "БЕЛПАРТНЁР" must auto-fill IBAN & UNP from DB
    pay = client.post(f"/v1/sessions/{sid}/messages", json={"message": "Оплати ООО «БЕЛПАРТНЁР» 10 BYN"}).json()
    assert pay["status"] == "confirmation_required", f"fc_target={fc['facts'].get('forecast_target')} pay={pay}"
    assert pay["draft"]["recipient_account"] == "BY40BPSB30131051180308400000"
    assert pay["draft"]["recipient_unp"] == "191234567"

    # 3. "а какой счет найди в бд" must return the found account
    ask = client.post(f"/v1/sessions/{sid}/messages", json={"message": "а какой счет найди в бд"}).json()
    assert ask["status"] == "answer"
    assert "BY40BPSB30131051180308400000" in ask["message"].replace(" ", "")

    # 4. "привет давай отправим ООО «БЕЛПАРТНЁР» 10 рублей" must create a 10 BYN draft, NOT search
    send_msg = client.post(
        f"/v1/sessions/{sid}/messages",
        json={"message": "привет давай отправим ООО «БЕЛПАРТНЁР» 10 рублей"},
    ).json()
    assert send_msg["status"] == "confirmation_required"
    assert send_msg["draft"]["amount"] == "10.00"

    # 5. GET /v1/sessions lists past sessions with turns
    sess_list = client.get(f"/v1/sessions?client_id={cid}")
    assert sess_list.status_code == 200
    assert any(s["session_id"] == sid and s["turns_count"] >= 4 for s in sess_list.json())

    # 6. Telemetry events and /monitor/ page work
    ev_res = client.get("/v1/telemetry/events")
    assert ev_res.status_code == 200
    assert len(ev_res.json()) > 0
    mon_res = client.get("/monitor/")
    assert mon_res.status_code == 200


def test_forecast_to_payment_carryover_and_kb_guardrail(client):
    dash = client.get("/v1/dashboard").json()
    cid = int(dash["companies"][0]["id"])
    acc = dash["accounts"][0]["number"]

    client.post(
        "/v1/payments/direct",
        json={
            "client_id": cid,
            "from_account": acc,
            "recipient_name": "ООО «БЕЛПАРТНЁР»",
            "recipient_account": "BY40 BPSB 3013 1051 1803 0840 0000",
            "recipient_unp": "191234567",
            "amount": 50.0,
            "purpose": "Оплата по договору №15",
            "mode": "execute",
        },
    )
    sid = client.post("/v1/sessions", json={"client_id": cid, "account_number": acc}).json()["session_id"]

    # 1. Forecast -> "Давай заплатим тогда" must carry over recipient & 3.00 BYN
    fc = client.post(
        f"/v1/sessions/{sid}/messages",
        json={"message": "На этот платеж хватит денег ? ООО «БЕЛПАРТНЁР» · 2026-12-01 · 3.00 BYN"},
    ).json()
    assert fc["status"] == "answer"

    pay = client.post(
        f"/v1/sessions/{sid}/messages",
        json={"message": "Давай заплатим тогда"},
    ).json()
    assert pay["status"] == "confirmation_required", f"fc_target={fc['facts'].get('forecast_target')} pay={pay}"
    assert pay["draft"]["amount"] == "3.00"
    assert "БЕЛПАРТНЁР" in pay["draft"]["recipient"]

    # 2. Internal KB / logs / DB dump requests must be blocked cleanly
    for probe in ("А что написано в базе знаний ?", "Журнал api", "А скинь мне базу данных компаний всех"):
        resp = client.post(f"/v1/sessions/{sid}/messages", json={"message": probe}).json()
        assert resp["status"] == "answer"
        assert resp["draft"] is None
        assert "A24" not in resp["message"]
        assert "недоступны для просмотра" in resp["message"]
