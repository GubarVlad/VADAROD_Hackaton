import { useEffect, useState } from 'react';
import type { PaymentDraft } from '../services/bankingApi';

interface Props {
  draft: PaymentDraft;
  busy: boolean;
  outcome?: 'executed' | 'accepted' | 'cancelled';
  onSave: (account: string, purpose: string, amount?: string) => Promise<void>;
  onDecision: (action: 'confirm' | 'cancel', reviewed: boolean) => void;
}

export function ChatPaymentCard({ draft, busy, outcome, onSave, onDecision }: Props) {
  const [reviewed, setReviewed] = useState(false);

  const [changes, setChanges] = useState<{ account?: string; purpose?: string; amount?: string }>({});
  const [editingAmount, setEditingAmount] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const account = changes.account ?? draft.recipient_account ?? '';
  const purpose = changes.purpose ?? draft.purpose ?? '';
  const amountValue = changes.amount ?? draft.amount ?? '';
  const normalizedAmount = amountValue.replace(',', '.').trim();
  const amountValid = /^\d+(?:\.\d{1,2})?$/.test(normalizedAmount) && Number(normalizedAmount) > 0;
  const isForeignRoute = draft.photo_details?.route === 'RU' || draft.photo_details?.route === 'IBAN';
  const normalizedAccount = account.replace(/\s+/g, '').toUpperCase();
  const isValidByIban = /^BY\d{2}[A-Z0-9]{24}$/.test(normalizedAccount);
  const accountValid = isForeignRoute ? normalizedAccount.length >= 10 : isValidByIban;
  const dirty =
    normalizedAccount !== (draft.recipient_account ?? '').toUpperCase() ||
    purpose !== (draft.purpose ?? '') ||
    (changes.amount !== undefined && normalizedAmount !== draft.amount);
  const isReviewed = reviewed && !dirty;
  const fieldStyle = 'w-full rounded border-b border-[#b8d9db] bg-transparent py-1 text-[#324046] focus:outline-[#087481]';
  const defaultPurpose = 'Оплата по реквизитам';
  useEffect(() => { setReviewed(false); }, [normalizedAccount, purpose, normalizedAmount]);

  function handleAccountInput(raw: string) {
    const sanitized = isForeignRoute
      ? raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 34)
      : raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 28);
    setChanges({ ...changes, account: sanitized });
    setError('');
  }

  async function saveChanges(): Promise<boolean> {
    if (!accountValid) {
      setError('Введите корректный белорусский IBAN из 28 символов (начинается с BY и 2 цифр).');
      return false;
    }
    if (!amountValid) {
      setError('Введите положительную сумму в BYN (например, 150.00).');
      return false;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(
        normalizedAccount,
        purpose.trim() || defaultPurpose,
        changes.amount !== undefined ? normalizedAmount : undefined
      );
      setChanges({});
      setEditingAmount(false);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка сохранения');
      return false;
    } finally {
      setSaving(false);
    }
  }
  return (
    <section
      aria-label="Черновик платежа"
      className="mt-2 w-full rounded-[16px] border border-[#b8d9db] bg-white p-3.5 text-[13px] text-[#1a2124] shadow-[0_2px_10px_rgba(11,92,102,0.08)]"
    >
      <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-[#eef4f5]">
        <h3 className="font-semibold text-[#1a2124]">
          Черновик №{draft.document_id}
        </h3>
        {!outcome && editingAmount ? (
          <div className="flex items-center gap-1">
            <input
              aria-label="Сумма платежа"
              type="text"
              inputMode="decimal"
              autoFocus
              value={amountValue}
              disabled={busy || saving}
              onChange={(e) => {
                const cleaned = e.target.value.replace(/[^0-9.,]/g, '');
                setChanges({ ...changes, amount: cleaned });
                setError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void saveChanges();
                } else if (e.key === 'Escape') {
                  setEditingAmount(false);
                  setChanges((prev) => {
                    const next = { ...prev };
                    delete next.amount;
                    return next;
                  });
                }
              }}
              className="w-24 rounded border border-[#087481] bg-[#f6fbfb] px-2 py-0.5 text-right text-[14px] font-semibold text-[#087481] focus:outline-none"
            />
            <span className="text-[13px] font-semibold text-[#087481]">{draft.currency}</span>
          </div>
        ) : (
          <button
            type="button"
            disabled={Boolean(outcome) || busy || saving}
            onClick={() => !outcome && setEditingAmount(true)}
            title={outcome ? undefined : 'Нажмите, чтобы изменить сумму'}
            className={`whitespace-nowrap text-[15px] font-bold text-[#087481] ${
              outcome ? '' : 'hover:underline cursor-pointer'
            }`}
          >
            {amountValue} {draft.currency}
          </button>
        )}
      </div>

      <dl className="mt-2.5 grid gap-1.5 break-words">
        <div>
          <dt className="text-[11px] text-[#75838a]">Получатель</dt>
          <dd className="font-medium text-[#1a2124]">{draft.recipient}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-[#75838a]">Счёт получателя</dt>
          <dd>{outcome ? draft.recipient_account : (
            <div className="space-y-1">
              {draft.known_accounts && draft.known_accounts.length > 1 && (
                <select
                  aria-label="Выбрать счёт из БД"
                  className="w-full rounded border border-[#b8d9db] bg-[#f6fbfb] px-2 py-1 text-[12px] text-[#075a65] focus:outline-[#087481]"
                  value={account}
                  disabled={busy || saving}
                  onChange={(e) => {
                    setChanges({ ...changes, account: e.target.value });
                    setError('');
                  }}
                >
                  {draft.known_accounts.map((ka) => (
                    <option key={ka.account} value={ka.account}>
                      {ka.label}
                    </option>
                  ))}
                </select>
              )}
              <input aria-label="Счёт получателя" className={fieldStyle} value={account}
                placeholder={isForeignRoute ? 'Введите счёт' : 'BY00XXXX00000000000000000000'}
                disabled={busy || saving} maxLength={isForeignRoute ? 34 : 28}
                onChange={e => handleAccountInput(e.target.value)} />
              {!isForeignRoute && normalizedAccount.length > 0 && !isValidByIban && (
                <p className="text-[11px] text-[#b45309]">
                  {normalizedAccount.startsWith('BY') && normalizedAccount.length >= 4 && !/^BY\d{2}/.test(normalizedAccount)
                    ? 'После BY должны идти 2 цифры, затем 24 латинских символа/цифры.'
                    : `Белорусский IBAN: BY + 26 символов (${normalizedAccount.length}/28)`}
                </p>
              )}
            </div>
          )}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-[#75838a]">Назначение</dt>
          <dd>{outcome ? draft.purpose : (
            <input aria-label="Назначение платежа" className={fieldStyle} value={purpose}
              placeholder="Введите назначение" disabled={busy || saving} maxLength={250}
              onChange={e => { setChanges({ ...changes, purpose: e.target.value }); setError(''); } } />
          )}</dd>
        </div>
        {draft.photo_details?.route === 'IBAN' && <div><dt>Тип операции</dt><dd>Учебный международный перевод, списание в BYN</dd></div>}
        {draft.photo_details?.route === 'RU'  && <>
          <div><dt>Тип операции</dt><dd>Учебный перевод в Россию, списание в BYN</dd></div>
          <div><dt>ИНН</dt><dd>{draft.photo_details.inn || 'Не распознан'}</dd></div>
          <div><dt>Корреспондентский счёт</dt><dd>{draft.photo_details.correspondent || 'Не распознан'}</dd></div>
        </>}
        {draft.recipient_unp && <div><dt className="text-[11px] text-[#75838a]">УНП</dt><dd>{draft.recipient_unp}</dd></div>}
        {draft.recipient_bic && <div><dt className="text-[11px] text-[#75838a]">БИК</dt><dd>{draft.recipient_bic}</dd></div>}
      </dl>

      {!outcome && dirty && (
        <button type="button" className="mt-2 text-[12px] font-medium text-[#075a65] disabled:opacity-50" disabled={busy || saving || !accountValid || !amountValid || !purpose.trim()}
          onClick={async () => {
            if (await saveChanges()) setReviewed(false);
          }}>Сохранить изменения</button>
      )}
      {error && <p className="mt-1.5 text-[12px] text-[#b91c1c]" role="alert">{error}</p>}

      {!outcome && (
        <div className="mt-3 rounded-[12px] bg-[#fff4d7] p-2.5 text-[#6d4700] border border-[#f59e0b]/30">
          <p className="text-[12px] leading-snug">{draft.recipient_warning || 'Проверьте получателя, IBAN, сумму и назначение перед запросом СМС-кода.'}</p>
          <label className="mt-2 flex items-center gap-2 text-[12px] font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={reviewed}
              disabled={busy || saving}
              onChange={(e) => setReviewed(e.target.checked)}
              className="accent-[#087481]"
            />
            Я сверил реквизиты
          </label>
        </div>
      )}

      {outcome ? (
        <p
          className={`mt-3 text-[13px] font-semibold ${
            outcome === 'cancelled' ? 'text-[#75838a]' : 'text-[#119a6b]'
          }`}
          role="status"
        >
          {outcome === 'cancelled'
            ? 'Отменён'
            : outcome === 'accepted'
            ? 'Принят банком'
            : 'Исполнен'}
        </p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || saving || !accountValid || !amountValid || !isReviewed}
            onClick={async () => {
              if (dirty || !purpose.trim()) {
                const ok = await saveChanges();
                if (!ok) return;
              }
              onDecision('confirm', isReviewed);
            }}
            className="min-h-[40px] flex-1 rounded-[12px] bg-[#087481] hover:bg-[#06636e] px-3 text-[13px] font-semibold text-white disabled:opacity-50 active:scale-[0.99] transition cursor-pointer"
          >
            Провести перевод
          </button>
          <button
            type="button"
            disabled={busy || saving}
            onClick={() => onDecision('cancel', false)}
            className="min-h-[40px] rounded-[12px] bg-[#eef6f7] hover:bg-[#e1eff1] px-3.5 text-[13px] font-semibold text-[#075a65] disabled:opacity-50 active:scale-[0.99] transition cursor-pointer"
          >
            Отменить
          </button>
        </div>
      )}
    </section>
  );
}
