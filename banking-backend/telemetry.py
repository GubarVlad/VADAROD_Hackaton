import asyncio
import json
import time
from collections import deque
from contextvars import ContextVar
from typing import Any, Optional

EVENT_BUFFER: deque[dict[str, Any]] = deque(maxlen=120)
SUBSCRIBERS: set[asyncio.Queue[dict[str, Any]]] = set()
PHONE_CONTEXT: ContextVar[str] = ContextVar("phone_id", default="")

STEP_TO_NODE = {
    "user_message": ("user_ui", "Web / Mobile Chat UI", "Входящий запрос пользователя"),
    "guardrails_check": ("guardrails", "Профиль и Политики безопасности", "Проверка прав доступа ИИ и лимитов"),
    "user_update_safety_settings": ("guardrails", "Профиль и Политики безопасности", "Обновление прав доступа ИИ"),
    "balance_access_denied": ("guardrails", "Профиль и Политики безопасности", "Доступ к балансу запрещён политикой"),
    "history_access_denied": ("guardrails", "Профиль и Политики безопасности", "Доступ к истории запрещён политикой"),
    "payments_access_denied": ("guardrails", "Профиль и Политики безопасности", "Подготовка платежей запрещена политикой"),
    "dual_groq_agent": ("router_agent", "Router & Intent Agent (Внешний ИИ)", "Классификация намерения и сущностей"),
    "groq_classify": ("router_agent", "Router & Intent Agent (Внешний ИИ)", "Классификация намерения"),
    "replay_classify": ("router_agent", "Router & Intent Agent (Внешний ИИ)", "Классификация (Replay)"),
    "knowledge_lookup": ("knowledge_base", "База знаний возможностей", "Поиск правил и операций в knowledge.sqlite"),
    "get_balance": ("db_retrieval", "БД контрагентов, счетов и истории", "Запрос актуального остатка"),
    "get_counterparties": ("db_retrieval", "БД контрагентов, счетов и истории", "Чтение справочника контрагентов"),
    "search_documents": ("db_retrieval", "БД контрагентов, счетов и истории", "Поиск проведённых документов"),
    "check_recipient_history": ("db_retrieval", "БД контрагентов, счетов и истории", "Проверка истории платежей получателю"),
    "validate_entities": ("validator", "Служба верификации и санитайзинга", "Fuzzy-поиск и валидация IBAN/УНП"),
    "core_ai_reason": ("core_agent", "Core Reasoning Agent (Ядро ИИ)", "Генерация Chain-of-Thought и ответа"),
    "risk_assessment": ("risk_engine", "Движок скоринга рисков", "Оценка коридора риска (GREEN / YELLOW / RED)"),
    "risk_block_red": ("risk_engine", "Движок скоринга рисков", "Жёсткая блокировка (RED)"),
    "create_draft": ("draft_service", "Draft & Payment Order Service", "Создание черновика документа"),
    "fill_draft": ("draft_service", "Draft & Payment Order Service", "Заполнение реквизитов черновика"),
    "demo_sms_issued": ("user_ui", "Web / Mobile Chat UI", "Выпуск одноразового СМС-кода (OTP)"),
    "user_confirm": ("bank_gateway", "Bank API Gateway", "Подтверждение операции клиентом"),
    "user_cancel": ("user_ui", "Web / Mobile Chat UI", "Отмена черновика пользователем"),
    "user_review_recipient": ("guardrails", "Профиль и Политики безопасности", "Подтверждена сверка реквизитов"),
    "sign_mock_document": ("mock_bank", "Mock Core Banking System", "Исполнение и списание средств в банке"),
}


def emit_event(
    *,
    session_id: str,
    trace_id: str,
    step: str,
    status: int,
    duration_ms: int = 0,
    detail: Optional[str] = None,
    risk_level: Optional[str] = None,
    phone_id: Optional[str] = None,
) -> None:
    node_id, node_title, default_detail = STEP_TO_NODE.get(
        step, ("router_agent", step, step)
    )
    resolved_phone = (phone_id if phone_id is not None else PHONE_CONTEXT.get()) or ""
    event = {
        "id": f"{int(time.time() * 1000)}_{len(EVENT_BUFFER)}",
        "timestamp": time.strftime("%H:%M:%S"),
        "session_id": session_id,
        "trace_id": trace_id,
        "phone_id": resolved_phone,
        "step": step,
        "node_id": node_id,
        "node_title": node_title,
        "status": status,
        "duration_ms": duration_ms,
        "detail": detail or default_detail,
        "risk_level": risk_level,
    }
    EVENT_BUFFER.append(event)
    for queue in list(SUBSCRIBERS):
        try:
            queue.put_nowait(event)
        except asyncio.QueueFull:
            pass


def recent_events() -> list[dict[str, Any]]:
    return list(EVENT_BUFFER)


async def subscribe_events():
    queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=100)
    SUBSCRIBERS.add(queue)
    try:
        while True:
            event = await queue.get()
            yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
    finally:
        SUBSCRIBERS.discard(queue)
