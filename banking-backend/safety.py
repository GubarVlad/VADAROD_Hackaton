DEFAULT_LIMIT = 200000
HISTORY_DISABLED = "Чтение истории отключено. Включите его в настройках или задайте сумму для расчёта без выписки."
NEW_RECIPIENT = "В истории этого счёта нет платежей получателю. Сверьте его реквизиты."
HISTORY_UNKNOWN = "История отключена. Предыдущие платежи получателю не проверялись. Сверьте его реквизиты."


def settings(conn, client, account):
    row = conn.execute("SELECT allow_history, limit_minor FROM payment_settings WHERE client=? AND account=?",
                       (client, account)).fetchone()
    return (bool(row[0]), row[1]) if row else (True, DEFAULT_LIMIT)
