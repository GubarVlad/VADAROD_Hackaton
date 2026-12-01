import React, { useState } from 'react';
import type { Account, CurrencyCode, NewPaymentPayload } from '../types/domain';
import { ModalSheet } from './ModalSheet';

interface PaymentFormModalProps {
  open: boolean;
  onClose: () => void;
  kindTitle: string;
  defaultCurrency: CurrencyCode;
  accounts: Account[];
  onSubmitPayment: (payload: NewPaymentPayload) => Promise<void>;
}

export const PaymentFormModal: React.FC<PaymentFormModalProps> = ({
  open,
  onClose,
  kindTitle,
  defaultCurrency,
  accounts,
  onSubmitPayment,
}) => {
  const [fromAccountId, setFromAccountId] = useState(
    accounts.find((a) => a.currency === defaultCurrency)?.id || accounts[0]?.id || ''
  );
  const [recipientName, setRecipientName] = useState('ООО «БЕЛПАРТНЁР»');
  const [recipientAccount, setRecipientAccount] = useState(
    'BY40 BPSB 3013 1051 1803 0840 0000'
  );
  const [recipientUnp, setRecipientUnp] = useState('191234567');
  const [amount, setAmount] = useState('250.00');
  const [purpose, setPurpose] = useState('Оплата по договору №15 от 01.09.2025');
  const [submitting, setSubmitting] = useState(false);

  const selectedAccount =
    accounts.find((a) => a.id === fromAccountId) || accounts[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = parseFloat(amount.replace(',', '.'));
    if (!numericAmount || numericAmount <= 0 || !selectedAccount) return;

    setSubmitting(true);
    await onSubmitPayment({
      kindTitle,
      fromAccountId: selectedAccount.id,
      recipientName: recipientName.trim() || 'Контрагент',
      recipientAccount: recipientAccount.trim(),
      recipientUnp: recipientUnp.trim(),
      amount: numericAmount,
      currency: selectedAccount.currency,
      purpose: purpose.trim(),
    });
    setSubmitting(false);
    onClose();
  };

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={kindTitle}
      subtitle="Новый платёжный документ"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="bg-white rounded-[14px] p-3">
          <label className="block text-[11px] font-medium text-[#75838a] mb-1">
            Счёт списания
          </label>
          <select
            value={selectedAccount?.id || ''}
            onChange={(e) => setFromAccountId(e.target.value)}
            className="w-full text-[14px] font-medium text-[#1a2124] bg-transparent focus:outline-none"
          >
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.description} — {acc.balance.toLocaleString('ru-RU')} {acc.currency}
              </option>
            ))}
          </select>
        </div>

        <div className="bg-white rounded-[14px] p-3 space-y-2.5">
          <div>
            <label className="block text-[11px] font-medium text-[#75838a] mb-1">
              Получатель
            </label>
            <input
              type="text"
              required
              value={recipientName}
              onChange={(e) => setRecipientName(e.target.value)}
              className="w-full text-[14px] text-[#1a2124] border-b border-[#eef3f5] pb-1.5 focus:outline-none focus:border-[#087481]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-[#75838a] mb-1">
                УНП
              </label>
              <input
                type="text"
                value={recipientUnp}
                onChange={(e) => setRecipientUnp(e.target.value)}
                className="w-full text-[14px] text-[#1a2124] border-b border-[#eef3f5] pb-1.5 focus:outline-none focus:border-[#087481]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#75838a] mb-1">
                Сумма ({selectedAccount?.currency || defaultCurrency})
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full text-[15px] font-semibold text-[#1a2124] border-b border-[#eef3f5] pb-1.5 focus:outline-none focus:border-[#087481]"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#75838a] mb-1">
              Счёт получателя (IBAN)
            </label>
            <input
              type="text"
              value={recipientAccount}
              onChange={(e) => setRecipientAccount(e.target.value)}
              className="w-full text-[13px] text-[#1a2124] border-b border-[#eef3f5] pb-1.5 focus:outline-none focus:border-[#087481]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#75838a] mb-1">
              Назначение платежа
            </label>
            <textarea
              rows={2}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              className="w-full text-[13px] text-[#1a2124] resize-none focus:outline-none"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full h-[46px] rounded-[12px] bg-[#087481] hover:bg-[#06636e] text-white text-[15px] font-medium shadow-md active:scale-[0.99] transition cursor-pointer"
        >
          {submitting ? 'Отправка...' : 'Подписать и отправить'}
        </button>
      </form>
    </ModalSheet>
  );
};
