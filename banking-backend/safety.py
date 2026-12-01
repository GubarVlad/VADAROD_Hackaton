DEFAULT_LIMIT = 200000
HISTORY_DISABLED = "Чтение истории отключено. Включите его в настройках или задайте сумму для расчёта без выписки."
BALANCE_DISABLED = "Доступ к балансу счёта отключён в настройках доступа ИИ. Включите его, чтобы проверять остаток."
PAYMENTS_DISABLED = "Подготовка платежей и переводов отключена в настройках доступа ИИ. Включите её, чтобы создавать черновики."
NEW_RECIPIENT = "В истории этого счёта нет платежей получателю. Сверьте его реквизиты."
HISTORY_UNKNOWN = "История отключена. Предыдущие платежи получателю не проверялись. Сверьте его реквизиты."


def settings(conn, client, account):
    row = conn.execute(
        "SELECT allow_history, limit_minor, allow_balance, allow_payments FROM payment_settings WHERE client=? AND account=?",
        (client, account),
    ).fetchone()
    if row is None:
        return True, DEFAULT_LIMIT, True, True
    return bool(row[0]), int(row[1]), bool(row[2]), bool(row[3])
