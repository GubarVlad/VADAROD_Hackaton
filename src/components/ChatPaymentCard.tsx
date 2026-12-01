import { useState } from 'react';
import type { PaymentDraft } from '../services/bankingApi';

interface Props {
  draft: PaymentDraft;
  busy: boolean;
  outcome?: 'executed' | 'accepted' | 'cancelled';
  onDecision: (action: 'confirm' | 'cancel', reviewed: boolean) => void;
}

export function ChatPaymentCard({ draft, busy, outcome, onDecision }: Props) {
  const [reviewed, setReviewed] = useState(false);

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
          <dd className="break-all text-[#324046]">{draft.recipient_account}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-[#75838a]">Назначение</dt>
          <dd className="text-[#324046]">{draft.purpose}</dd>
        </div>
      </dl>

      {draft.recipient_warning && !outcome && (
        <div className="mt-3 rounded-[12px] bg-[#fff4d7] p-2.5 text-[#6d4700] border border-[#f59e0b]/30">
          <p className="text-[12px] leading-snug">{draft.recipient_warning}</p>
          <label className="mt-2 flex items-center gap-2 text-[12px] font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={reviewed}
              disabled={busy}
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
            disabled={busy || (!!draft.recipient_warning && !reviewed)}
            onClick={() => onDecision('confirm', reviewed)}
            className="min-h-[40px] flex-1 rounded-[12px] bg-[#087481] hover:bg-[#06636e] px-3 text-[13px] font-semibold text-white disabled:opacity-50 active:scale-[0.99] transition cursor-pointer"
          >
            Подтвердить
          </button>
          <button
            type="button"
            disabled={busy}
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
