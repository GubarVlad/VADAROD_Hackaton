import difflib
import re
from typing import Literal, Optional

from pydantic import BaseModel, Field

from safety import HISTORY_UNKNOWN, NEW_RECIPIENT

LEGAL_FORMS_RE = re.compile(
    r"\b(?:ооо|ип|оао|зао|чуп|уп|одо|ао|пао)\b", re.IGNORECASE
)
NON_ALNUM_RE = re.compile(r"[^a-zа-я0-9]+")


class RiskAssessment(BaseModel):
    level: Literal["GREEN", "YELLOW", "RED"]
    warnings: list[str] = Field(default_factory=list)
    block_reason: Optional[str] = None


def normalize_entity_name(value: str) -> str:
    text = value.casefold().replace("ё", "е")
    text = LEGAL_FORMS_RE.sub(" ", text)
    text = NON_ALNUM_RE.sub(" ", text)
    return " ".join(text.split())


def match_counterparties(
    query: str,
    counterparties: list[dict],
    unps: Optional[set[str]] = None,
    ibans: Optional[set[str]] = None,
) -> tuple[list[dict], Literal["exact", "fuzzy", "none"]]:
    """Deterministic + Fuzzy Entity Matcher (Модуль 2 спецификации)."""
    unps = unps or set()
    ibans = {i.upper() for i in (ibans or set())}

    if unps or ibans:
        exact = [
            c
            for c in counterparties
            if (not unps or c.get("unp") in unps)
            and (not ibans or (c.get("account") or "").upper() in ibans)
        ]
        if exact:
            return exact, "exact"

    norm_query = normalize_entity_name(query)
    if not norm_query:
        return [], "none"

    # 1. Exact or direct substring match on normalized name
    direct: list[dict] = []
    for c in counterparties:
        norm_name = normalize_entity_name(c.get("name", ""))
        if not norm_name:
            continue
        if norm_name == norm_query or norm_name in norm_query or norm_query in norm_name:
            direct.append(c)
    if direct:
        exact_only = [
            c for c in direct if normalize_entity_name(c.get("name", "")) == norm_query
        ]
        if exact_only:
            return exact_only, "exact"
        return direct, "fuzzy" if len(direct) == 1 else "exact"

    # 2. Fuzzy similarity (SequenceMatcher + token overlap)
    query_tokens = [t for t in norm_query.split() if len(t) >= 3]
    scored: list[tuple[float, dict]] = []
    for c in counterparties:
        norm_name = normalize_entity_name(c.get("name", ""))
        if not norm_name:
            continue
        ratio = difflib.SequenceMatcher(None, norm_query, norm_name).ratio()
        name_tokens = norm_name.split()
        best_token_ratio = 0.0
        for qt in query_tokens:
            for nt in name_tokens:
                if qt in nt or nt in qt:
                    best_token_ratio = max(best_token_ratio, 0.85)
                else:
                    best_token_ratio = max(
                        best_token_ratio,
                        difflib.SequenceMatcher(None, qt, nt).ratio(),
                    )
        score = max(ratio, best_token_ratio)
        if score >= 0.72:
            scored.append((score, c))

    if not scored:
        return [], "none"

    scored.sort(key=lambda item: item[0], reverse=True)
    top_score = scored[0][0]
    best = [c for score, c in scored if score >= top_score - 0.08]
    return best, "fuzzy"


def validate_iban(iban: str) -> bool:
    if not iban:
        return False
    return bool(re.fullmatch(r"BY\d{2}[A-Z0-9]{10,28}", iban.upper()))


def validate_unp(unp: str) -> bool:
    if not unp:
        return True  # optional if account is provided
    return bool(re.fullmatch(r"\d{9}", unp))


def assess_risk(
    *,
    amount_minor: int,
    balance_minor: int,
    limit_minor: int,
    allow_payments: bool,
    allow_history: bool,
    known_in_history: bool,
    matched_in_directory: bool,
    match_type: Literal["exact", "fuzzy", "none"],
    requisites_changed: bool = False,
) -> RiskAssessment:
    """Трехуровневая модель безопасности (GREEN / YELLOW / RED)."""
    if not allow_payments:
        reason = "Подготовка платежей отключена в настройках доступа ИИ."
        return RiskAssessment(level="RED", warnings=[reason], block_reason=reason)

    if amount_minor > limit_minor:
        reason = (
            f"Операция заблокирована правилами безопасности: сумма {amount_minor / 100:.2f} BYN "
            f"превышает установленный лимит {limit_minor / 100:.2f} BYN. "
            "Измените лимит в настройках или проведите платёж вручную."
        )
        return RiskAssessment(level="RED", warnings=[reason], block_reason=reason)

    if amount_minor > balance_minor:
        reason = (
            f"Недостаточно средств на счёте: доступно {balance_minor / 100:.2f} BYN, "
            f"запрошено {amount_minor / 100:.2f} BYN."
        )
        return RiskAssessment(level="RED", warnings=[reason], block_reason=reason)

    if not known_in_history and balance_minor > 0 and amount_minor >= balance_minor:
        reason = (
            "Операция заблокирована правилами безопасности (RED): перевод 100% доступного остатка "
            "новому/непроверенному контрагенту через чат запрещён. Воспользуйтесь ручной формой платежа."
        )
        return RiskAssessment(level="RED", warnings=[reason], block_reason=reason)

    warnings: list[str] = []
    if not allow_history:
        warnings.append(HISTORY_UNKNOWN)
    elif not known_in_history:
        warnings.append(NEW_RECIPIENT)
    elif requisites_changed:
        warnings.append("Реквизиты получателя отличаются от прошлых платежей. Сверьте их.")

    if match_type == "fuzzy" and matched_in_directory:
        warnings.append("Получатель подобран по нечёткому совпадению имени. Проверьте наименование и УНП.")

    if balance_minor > 0 and amount_minor >= int(balance_minor * 0.7):
        warnings.append(
            f"Крупная сумма: платёж составляет {round(amount_minor * 100 / balance_minor)}% от доступного остатка."
        )
    elif limit_minor > 0 and amount_minor >= int(limit_minor * 0.8):
        warnings.append("Сумма близка к установленному лимиту платежа.")

    if warnings:
        return RiskAssessment(level="YELLOW", warnings=warnings)

    return RiskAssessment(level="GREEN", warnings=[])
