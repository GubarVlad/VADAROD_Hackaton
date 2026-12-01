import type { ChatAttachment, ChatMessage } from '../types/domain';
import { db } from './database';

function formatMoney(value: number): string {
  return value.toLocaleString('ru-RU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function nowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * ИИ-агент СБЕР Бизнес.
 * Работает на реальных данных из DatabaseAdapter (accounts, documents, transactions, rates).
 * При подключении внешнего LLM API (VITE_AI_API_URL) можно делегировать генерацию на сервер.
 */
export async function generateAiResponse(
  userText: string,
  attachments?: ChatAttachment[]
): Promise<ChatMessage> {
  const query = userText.toLowerCase().trim();
  const [accounts, docs, txs, rates] = await Promise.all([
    db.getAccounts(),
    db.getDocuments(),
    db.getTransactions(),
    db.getCurrencyRates(),
  ]);

  // Имитация естественной задержки ответа ИИ
  await new Promise((r) => setTimeout(r, 480));

  if (attachments && attachments.length > 0) {
    const names = attachments.map((a) => `«${a.name}»`).join(', ');
    const hasImage = attachments.some((a) => a.type === 'image');
    return {
      id: `msg_${Date.now()}`,
      role: 'assistant',
      text: hasImage
        ? `Получил изображение (${names}). Могу распознать реквизиты счёта на фото для создания платежа или сохранить документ к операции.`
        : `Получил файл (${names}). Готов извлечь данные из документа для подготовки платёжного поручения или проверки контрагента.`,
      createdAt: nowTime(),
      actions: [
        { id: 'a_pay_doc', label: 'Создать платёж по документу', type: 'create_payment' },
        { id: 'a_docs_nav', label: 'Открыть Документы', type: 'navigate', payload: 'documents' },
      ],
    };
  }

  if (
    query.includes('баланс') ||
    query.includes('счет') ||
    query.includes('остат') ||
    query.includes('денег')
  ) {
    const lines = accounts
      .map((a) => `• ${a.description} (${a.currency}): ${formatMoney(a.balance)} ${a.currency}`)
      .join('\n');
    const restricted = accounts.filter((a) => a.hasRestriction);
    const note = restricted.length
      ? `\n\nОбратите внимание: по счёту «${restricted[0].description}» есть ограничение.`
      : '';

    return {
      id: `msg_${Date.now()}`,
      role: 'assistant',
      text: `Актуальные остатки по вашим счетам:\n${lines}${note}`,
      createdAt: nowTime(),
      actions: [
        { id: 'a_pay', label: 'Создать платёж', type: 'create_payment' },
        { id: 'a_home', label: 'Перейти на Главную', type: 'navigate', payload: 'home' },
      ],
    };
  }

  if (
    query.includes('подпис') ||
    query.includes('документ') ||
    query.includes('статус')
  ) {
    const pending = docs.filter((d) => d.status === 'На подпись');
    if (pending.length === 0) {
      return {
        id: `msg_${Date.now()}`,
        role: 'assistant',
        text: 'Сейчас нет документов, ожидающих вашей подписи. Все платежи обработаны.',
        createdAt: nowTime(),
        actions: [
          { id: 'a_docs', label: 'Открыть Документы', type: 'navigate', payload: 'documents' },
        ],
      };
    }

    const list = pending
      .map((d) => `• ${d.docType} — ${formatMoney(d.amount)} ${d.currency} (${d.customerName})`)
      .join('\n');

    return {
      id: `msg_${Date.now()}`,
      role: 'assistant',
      text: `На подписи находится ${pending.length} документ(а):\n${list}\n\nХотите подписать их прямо сейчас?`,
      createdAt: nowTime(),
      actions: [
        { id: 'a_sign', label: 'Подписать все', type: 'sign_docs' },
        { id: 'a_docs', label: 'Открыть Документы', type: 'navigate', payload: 'documents' },
      ],
    };
  }

  if (query.includes('курс') || query.includes('валют') || query.includes('доллар') || query.includes('евро')) {
    const rateLines = rates
      .map(
        (r) =>
          `• ${r.code}: покупка ${r.buy.toFixed(3)} / продажа ${r.sell.toFixed(3)} (НБРБ: ${r.nbrb.toFixed(4)})`
      )
      .join('\n');
    return {
      id: `msg_${Date.now()}`,
      role: 'assistant',
      text: `Актуальные курсы валют СБЕР Бизнес:\n${rateLines}`,
      createdAt: nowTime(),
      actions: [
        { id: 'a_fx', label: 'Валютные платежи', type: 'navigate', payload: 'payments' },
      ],
    };
  }

  if (
    query.includes('плат') ||
    query.includes('перев') ||
    query.includes('оплат') ||
    query.includes('ерип')
  ) {
    return {
      id: `msg_${Date.now()}`,
      role: 'assistant',
      text: 'Могу сразу открыть конструктор платежей: доступны расчёты внутри РБ, мгновенные платежи 24/7, ЕРИП, зарплата и валютные переводы.',
      createdAt: nowTime(),
      actions: [
        { id: 'a_create', label: 'Открыть форму платежа', type: 'create_payment' },
        { id: 'a_tab_pay', label: 'Раздел Платежи', type: 'navigate', payload: 'payments' },
      ],
    };
  }

  if (
    query.includes('операц') ||
    query.includes('выписк') ||
    query.includes('трат') ||
    query.includes('поступл')
  ) {
    const recent = txs.slice(0, 3);
    const summary = recent
      .map(
        (t) =>
          `• ${t.date}: ${t.direction === 'in' ? '+' : '-'} ${formatMoney(t.amount)} ${t.currency} — ${t.counterparty}`
      )
      .join('\n');
    return {
      id: `msg_${Date.now()}`,
      role: 'assistant',
      text: `Последние операции по счетам:\n${summary}`,
      createdAt: nowTime(),
      actions: [
        { id: 'a_home', label: 'Смотреть все на Главной', type: 'navigate', payload: 'home' },
      ],
    };
  }

  return {
    id: `msg_${Date.now()}`,
    role: 'assistant',
    text: 'Я могу помочь с управлением счетами, документами и платежами. Выберите быструю команду ниже или напишите свой запрос, например: «Покажи балансы», «Подпиши документы» или «Курсы валют».',
    createdAt: nowTime(),
    actions: [
      { id: 'act_b', label: 'Балансы счетов', type: 'prompt', payload: 'Покажи балансы по всем счетам' },
      { id: 'act_d', label: 'Документы на подпись', type: 'prompt', payload: 'Какие документы ждут подписи?' },
      { id: 'act_p', label: 'Создать платёж', type: 'create_payment' },
      { id: 'act_o', label: 'Последние операции', type: 'prompt', payload: 'Покажи последние операции' },
    ],
  };
}
