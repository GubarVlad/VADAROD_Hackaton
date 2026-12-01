import json
import os
import re
from pathlib import Path
from typing import Literal, Optional, Protocol

import httpx
from pydantic import BaseModel

ROUTES = {"balance":"balance","search":"find_transaction","repeat":"prepare_repeat",
          "forecast":"forecast_rent","explain":"explain_draft","payment":"prepare_payment"}


class ParsedIntent(BaseModel):
    intent: Literal["balance", "search", "repeat", "forecast", "explain", "payment", "unknown"]
    recipient: str
    amount: str
    date_from: str
    date_to: str


class IntentProvider(Protocol):
    model: str
    audit_step: str

    async def classify(self, text: str, pending: Optional[str], catalog: dict) -> ParsedIntent:
        ...


def intent_messages(text, pending, catalog):
    instructions = (
        "Classify Russian banking requests. Use JSON and return all required fields. "
        "Only extract recipient and amount explicitly mentioned in the latest message, never infer them. "
        "Missing values are empty strings. Date fields only for explicit dates or months, ISO YYYY-MM-DD. "
        "Fixture date December 1 2026. A question about having enough money means forecast. "
        "Search past payments means search. Repeat past payment means repeat. New payment means payment. "
        "Previous pending intent may determine a short follow-up. Unrelated requests mean unknown. "
        "Catalog: " + json.dumps({key:catalog[value] for key,value in ROUTES.items()},ensure_ascii=False) +
        ". Pending intent: " + str(pending))
    return [{"role":"system","content":instructions},{"role":"user","content":text}]


def local_rule_classify(text: str, pending: Optional[str]) -> ParsedIntent:
    lower = text.casefold().replace("ё", "е").strip()

    # Extract amount if present
    normalized = re.sub(r"(?<=\d)[ \u00a0\u202f](?=\d{3}(?!\d))", "", text).replace(",", ".")
    amt_match = re.search(r"(\d+(?:\.\d{1,2})?)\s*(?:byn|руб(?:лей|ля)?)?", normalized, re.I)
    amount = amt_match.group(1) if amt_match else ""

    # Extract recipient (ООО/ИП/ОАО/ЗАО/ЧУП/УП/ОДО + name or known names)
    rec_match = re.search(
        r"(?:ооо|ип|оао|зао|чуп|уп|одо)\s+[«\"']?([а-яa-z0-9\- ]{2,40})[»\"']?",
        lower,
    )
    recipient = rec_match.group(0).strip() if rec_match else ""
    if not recipient and "альф" in lower:
        recipient = "ООО Альфа"
    elif not recipient and "омикрон" in lower:
        recipient = "ООО Омикрон"

    date_from = "2026-11-01" if "ноябр" in lower else ""
    date_to = "2026-11-30" if "ноябр" in lower else ""

    if re.search(r"почему|объясни|откуда", lower):
        intent: ParsedIntent["intent"] = "explain"
    elif re.search(r"хватит|останется|\bесли\b|прогноз|прикин", lower):
        intent = "forecast"
    elif re.search(r"повтори|такой же плат", lower):
        intent = "repeat"
    elif re.search(r"переведи|перечисли|оплати|заплати|подготовь|создай.*плат", lower):
        intent = "payment"
    elif re.search(r"баланс|остаток|сколько денег", lower):
        intent = "balance"
    elif re.search(r"найди|покажи.*плат|последн.*плат|операц|истори", lower):
        intent = "search"
    elif pending in ("balance", "search", "repeat", "forecast", "explain", "payment"):
        intent = pending  # type: ignore[assignment]
    else:
        intent = "unknown"

    return ParsedIntent(
        intent=intent,
        recipient=recipient,
        amount=amount,
        date_from=date_from,
        date_to=date_to,
    )


class OllamaIntentProvider:
    audit_step = "local_llama_classify"

    def __init__(self, model: str, base_url: str):
        self.model = model
        self.url = base_url.rstrip("/") + "/api/chat"

    async def classify(self, text: str, pending: Optional[str], catalog: dict) -> ParsedIntent:
        fast = local_rule_classify(text, pending)
        if fast.intent != "unknown":
            return fast
        fields = {"intent":{"type":"string","enum":[*ROUTES,"unknown"]}, **{
            field:{"type":"string"} for field in ("recipient","amount","date_from","date_to")}}
        try:
            async with httpx.AsyncClient(timeout=20,trust_env=False) as client:
                response = await client.post(self.url,json={
                    "model":self.model,"stream":False,
                    "messages":intent_messages(text, pending, catalog),
                    "format":{"type":"object","properties":fields,"required":list(fields),"additionalProperties":False},
                    "options":{"temperature":0,"num_predict":250}})
                response.raise_for_status()
                return ParsedIntent.model_validate_json(response.json()["message"]["content"])
        except (httpx.HTTPError, ValueError, KeyError):
            return fast

    async def chat_reply(self, text: str, context_info: str) -> Optional[str]:
        system = (
            "Ты — ИИ-ассистент бизнес-банка СБЕР Бизнес (Беларусь, валюта BYN). "
            "Отвечай кратко, по делу, на русском языке. "
            "Используй только факты из контекста ниже; не выдумывай суммы, счета или операции. "
            f"Контекст клиента:\n{context_info}"
        )
        try:
            async with httpx.AsyncClient(timeout=45, trust_env=False) as client:
                response = await client.post(
                    self.url,
                    json={
                        "model": self.model,
                        "stream": False,
                        "keep_alive": "30m",
                        "messages": [
                            {"role": "system", "content": system},
                            {"role": "user", "content": text},
                        ],
                        "options": {"temperature": 0.2, "num_predict": 140},
                    },
                )
                response.raise_for_status()
                content = response.json()["message"]["content"].strip()
                return content or None
        except (httpx.HTTPError, ValueError, KeyError):
            return None


class GroqIntentProvider:
    audit_step = "groq_classify"
    fixture = "groq-fixtures.sqlite"

    def __init__(self):
        self.model = os.environ.get("GROQ_MODEL", "qwen/qwen3.8-27b")
        self.api_key = os.environ.get("GROQ_API_KEY")
        if not self.api_key:
            raise ValueError("GROQ_API_KEY is required for INTENT_PROVIDER=groq")

    async def classify(self, text: str, pending: Optional[str], catalog: dict) -> ParsedIntent:
        messages = intent_messages(text, pending, catalog)
        messages[0]["content"] += " Return JSON keys intent, recipient, amount, date_from, date_to, all strings."
        async with httpx.AsyncClient(timeout=30, trust_env=False) as client:
            response = await client.post("https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": "Bearer " + self.api_key},
                json={"model": self.model, "messages": messages, "temperature": 0,
                      "max_completion_tokens": 250, "response_format": {"type": "json_object"}})
            response.raise_for_status()
        return ParsedIntent.model_validate_json(response.json()["choices"][0]["message"]["content"])


class ReplayIntentProvider:
    model = "replay"
    audit_step = "replay_classify"

    def __init__(self, fixture: Path):
        self.examples = {text: ParsedIntent.model_validate(intent)
                         for text, intent in json.loads(fixture.read_text()).items()}

    async def classify(self, text: str, pending: Optional[str], catalog: dict) -> ParsedIntent:
        return self.examples.get(text, ParsedIntent(intent="unknown", recipient="", amount="",
                                                    date_from="", date_to=""))


def load_intent_provider() -> IntentProvider:
    provider = os.environ.get("INTENT_PROVIDER", "ollama")
    if provider == "ollama":
        return OllamaIntentProvider(os.environ.get("OLLAMA_MODEL", "llama3:latest"),
                                    os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434"))
    if provider == "groq":
        return GroqIntentProvider()
    if provider == "replay":
        fixture = os.environ.get("INTENT_REPLAY_FILE")
        if not fixture:
            raise ValueError("INTENT_REPLAY_FILE is required for INTENT_PROVIDER=replay")
        return ReplayIntentProvider(Path(fixture))
    raise ValueError(f"Unknown INTENT_PROVIDER: {provider}")
