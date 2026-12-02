import { useState, type FormEvent } from 'react';

interface Props {
  disabled: boolean;
  onSubmit: (message: string) => void;
}

export function NewDraftForm({ disabled, onSubmit }: Props) {
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    const cleanAmount = amount.trim().replace(',', '.');
    if (!recipient.trim() || !/^\d+(?:\.\d{1,2})?$/.test(cleanAmount)) return;
    onSubmit(`Создай черновик перевода. Оплати ${recipient.trim()} ${cleanAmount} BYN`);
  }

  return (
    <form onSubmit={submit} className="mt-2 w-full rounded-[14px] border border-[#b8d9db] bg-white p-3 shadow-xs">
      <label className="block text-[11px] text-[#75838a]">Получатель</label>
      <input
        aria-label="Получатель нового черновика"
        value={recipient}
        onChange={(event) => setRecipient(event.target.value)}
        placeholder="ООО «Название» или УНП"
        disabled={disabled}
        className="mt-1 w-full rounded border-b border-[#b8d9db] bg-transparent py-1 text-[13px] focus:outline-[#087481]"
      />
      <label className="mt-2 block text-[11px] text-[#75838a]">Сумма в BYN</label>
      <input
        aria-label="Сумма нового черновика"
        inputMode="decimal"
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
        placeholder="0.00"
        disabled={disabled}
        className="mt-1 w-full rounded border-b border-[#b8d9db] bg-transparent py-1 text-[13px] focus:outline-[#087481]"
      />
      <button
        type="submit"
        disabled={disabled || !recipient.trim() || !/^\d+(?:[.,]\d{1,2})?$/.test(amount.trim())}
        className="mt-3 min-h-[38px] w-full rounded-[10px] bg-[#087481] px-3 text-[13px] font-semibold text-white disabled:opacity-50"
      >
        Создать черновик
      </button>
    </form>
  );
}
