import { useState } from 'react';
import type { PaymentDraft } from '../services/bankingApi';

interface Props {
  draft: PaymentDraft;
  busy: boolean;
  outcome?: 'executed' | 'accepted' | 'cancelled';
  onSave: (account: string, purpose: string) => Promise<void>;
  onDecision: (action: 'confirm' | 'cancel', reviewed: boolean) => void;
}

export function ChatPaymentCard({ draft, busy, outcome, onSave, onDecision }: Props) {
  const [reviewed, setReviewed] = useState(false);

  const [changes, setChanges] = useState<{ account?: string; purpose?: string }>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const account = changes.account ?? draft.recipient_account ?? '';
  const purpose = changes.purpose ?? draft.purpose ?? '';
  const dirty = account !== (draft.recipient_account ?? '') || purpose !== (draft.purpose ?? '');
  const fieldStyle = 'w-full rounded border-b border-[#b8d9db] bg-transparent py-1 text-[#324046] focus:outline-[#087481]';
  const defaultPurpose = 'Оплата по реквизитам';

  async function saveChanges() {
    setSaving(true);
    setError('');
    try {
      await onSave(account, purpose);
      setChanges({});
      setReviewed(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка сохранения');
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
        <strong className="whitespace-nowrap text-[15px] text-[#087481]">
          {draft.amount} {draft.currency}
        </strong>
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
                placeholder="Введите счёт" disabled={busy || saving} maxLength={64}
                onChange={e => { setChanges({ ...changes, account: e.target.value }); setError(''); } } />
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
        <button type="button" className="mt-2 text-[#075a65]" disabled={busy || saving || !account.trim() || !purpose.trim()}
          onClick={saveChanges}>Сохранить изменения</button>
      )}
      {error && <p role="alert">{error}</p>}

      {draft.recipient_warning && !outcome && (
        <div className="mt-3 rounded-[12px] bg-[#fff4d7] p-2.5 text-[#6d4700] border border-[#f59e0b]/30">
          <p className="text-[12px] leading-snug">{draft.recipient_warning}</p>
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
            disabled={busy || dirty || saving || !draft.recipient_account || (!!draft.recipient_warning && !reviewed)}
            onClick={async () => {
              // Фото может содержать реквизиты без назначения. Сохраняем
              // понятное назначение перед отправкой, чтобы подтверждение
              // не блокировалось пустым необязательным полем.
              if (!purpose.trim()) {
                await onSave(account, defaultPurpose);
              }
              onDecision('confirm', reviewed);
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
