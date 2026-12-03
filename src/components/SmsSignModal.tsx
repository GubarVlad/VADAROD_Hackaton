import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MessageSquareCode, ShieldCheck, X } from 'lucide-react';

interface SmsSignModalProps {
  open: boolean;
  title: string;
  description: string;
  serverCode?: string;
  onResendRequest?: () => Promise<string>;
  onClose: () => void;
  onConfirm: (code?: string) => Promise<void>;
}

function generateCode(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export const SmsSignModal: React.FC<SmsSignModalProps> = ({
  open,
  title,
  description,
  serverCode,
  onResendRequest,
  onClose,
  onConfirm,
}) => {
  const [expectedCode, setExpectedCode] = useState('4829');
  const [digits, setDigits] = useState<string[]>(['', '', '', '']);
  const [error, setError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(59);
  const [showVirtualSms, setShowVirtualSms] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const [viewport, setViewport] = useState<React.CSSProperties>();

  useEffect(() => {
    if (!open) return;
    const vv = window.visualViewport;
    const sync = () => setViewport(vv ? { top: vv.offsetTop, height: vv.height } : undefined);
    sync();
    vv?.addEventListener('resize', sync);
    vv?.addEventListener('scroll', sync);
    return () => {
      vv?.removeEventListener('resize', sync);
      vv?.removeEventListener('scroll', sync);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setShowVirtualSms(false);
      setDigits(['', '', '', '']);
      setError(null);
      return;
    }

    const code = serverCode || generateCode();
    setExpectedCode(code);
    setDigits(['', '', '', '']);
    setError(null);
    setSecondsLeft(59);

    const smsTimer = setTimeout(() => setShowVirtualSms(true), 450);
    const focusTimer = setTimeout(() => inputRefs.current[0]?.focus(), 120);
    return () => {
      clearTimeout(smsTimer);
      clearTimeout(focusTimer);
    };
  }, [open, serverCode]);

  useEffect(() => {
    if (!open || secondsLeft <= 0) return;
    const t = setInterval(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearInterval(t);
  }, [open, secondsLeft]);

  if (!open) return null;

  const submitCode = async (codeStr: string) => {
    if (codeStr.length < 4 || submitting) return;
    if (codeStr !== expectedCode) {
      setError(`Неверный код. Виртуальное СМС: ${expectedCode}`);
      return;
    }
    setSubmitting(true);
    try {
      await onConfirm(codeStr);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка подтверждения');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDigitChange = (idx: number, val: string) => {
    const clean = val.replace(/\D/g, '').slice(-1);
    const next = [...digits];
    next[idx] = clean;
    setDigits(next);
    setError(null);

    if (clean && idx < 3) {
      inputRefs.current[idx + 1]?.focus();
    }

  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[idx] && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
    }
  };

  const handleAutofill = () => {
    const arr = expectedCode.split('');
    setDigits(arr);
    setError(null);
  };

  const handleResend = async () => {
    const code = onResendRequest ? await onResendRequest().catch(() => expectedCode) : generateCode();
    setExpectedCode(code);
    setDigits(['', '', '', '']);
    setError(null);
    setSecondsLeft(59);
    setShowVirtualSms(false);
    setTimeout(() => setShowVirtualSms(true), 300);
    inputRefs.current[0]?.focus();
  };

  const compact = typeof viewport?.height === 'number' && viewport.height < 520;

  return createPortal(
    <div
      className="fixed inset-x-0 z-[140] flex flex-col items-center gap-3 pt-[max(6px,env(safe-area-inset-top))]"
      style={viewport || { top: 0, bottom: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
        onClick={onClose}
      />

      {/* Virtual Incoming SMS Push Banner */}
      {showVirtualSms && (
        <div className="relative z-[80] shrink-0 w-[calc(100%-24px)] max-w-[396px] bg-[#1f272a]/95 backdrop-blur-md text-white rounded-[18px] p-3.5 shadow-2xl border border-white/15 animate-fade-in">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex min-w-0 items-start gap-2.5">
              <div className="w-9 h-9 rounded-[10px] bg-[#087481] flex items-center justify-center shrink-0 mt-0.5">
                <MessageSquareCode className="w-5 h-5 text-white" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-semibold tracking-wide">
                    SBER BIZ
                  </span>
                  <span className="text-[10px] text-white/60">
                    Виртуальное СМС • сейчас
                  </span>
                </div>
                <p className="text-[13px] text-white/95 mt-0.5 leading-snug">
                  Код подтверждения:{' '}
                  <span className="font-bold text-[#2cc6d4] tracking-wider">
                    {expectedCode}
                  </span>
                  . Никому не сообщайте код.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowVirtualSms(false)}
              aria-label="Скрыть уведомление СМС"
              className="shrink-0 text-white/50 hover:text-white p-0.5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="mt-2.5 flex justify-end">
            <button
              type="button"
              onClick={handleAutofill}
              className="px-3 py-1 rounded-full bg-[#087481] hover:bg-[#098897] text-white text-[12px] font-medium active:scale-95 transition cursor-pointer"
            >
              Вставить код {expectedCode}
            </button>
          </div>
        </div>
      )}

      {/* SMS Bottom Sheet */}
      <div className="relative mt-auto min-h-0 max-h-full w-full max-w-[420px] overflow-y-auto overscroll-contain bg-white rounded-t-[24px] shadow-2xl p-5 pb-[max(24px,env(safe-area-inset-bottom))] animate-sheet-up">
        <div className="flex items-start justify-between mb-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="w-10 h-10 shrink-0 rounded-full bg-[#e6f4f6] text-[#087481] flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-[17px] font-semibold text-[#1a2124]">
                {title}
              </h3>
              <p className="text-[12px] text-[#75838a]">
                СМС отправлено на +375 (29) •••-••-47
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="w-8 h-8 shrink-0 rounded-full bg-[#eef4f6] flex items-center justify-center text-[#546269] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className={`${compact ? 'hidden' : ''} bg-[#f2f7f8] rounded-[14px] p-3 mb-5 text-[13px] text-[#324046]`}>
          {description}
        </div>

        {/* 4-digit OTP Inputs */}
        <div className="flex justify-center gap-3 mb-3">
          {digits.map((d, idx) => (
            <input
              key={idx}
              ref={(el) => {
                inputRefs.current[idx] = el;
              }}
              type="text"
              inputMode="numeric"
              aria-label={`Цифра кода ${idx + 1}`}
              maxLength={1}
              value={d}
              onChange={(e) => handleDigitChange(idx, e.target.value)}
              onKeyDown={(e) => handleKeyDown(idx, e)}
              className={`w-[54px] h-[58px] text-center text-[22px] font-bold rounded-[14px] border-2 bg-[#f8fbfc] focus:outline-none transition ${
                error
                  ? 'border-[#ef4444] text-[#ef4444]'
                  : d
                  ? 'border-[#087481] text-[#1a2124] bg-white'
                  : 'border-[#dbe5e8] focus:border-[#087481]'
              }`}
            />
          ))}
        </div>

        {error && (
          <p className="text-center text-[12px] text-[#ef4444] mb-3">{error}</p>
        )}

        <div className="flex flex-col items-center gap-2 mt-4">
          {secondsLeft > 0 ? (
            <p className="text-[12px] text-[#75838a]">
              Отправить код повторно через {secondsLeft} сек
            </p>
          ) : (
            <button
              type="button"
              onClick={handleResend}
              className="text-[13px] font-medium text-[#087481] hover:underline cursor-pointer"
            >
              Запросить код повторно
            </button>
          )}

          <button
            type="button"
            disabled={digits.join('').length < 4 || submitting}
            onClick={() => submitCode(digits.join(''))}
            className="mt-2 w-full h-[46px] rounded-[12px] bg-[#087481] disabled:bg-[#9ec3c7] text-white text-[15px] font-medium active:scale-[0.99] transition cursor-pointer"
          >
            {submitting ? 'Подписание...' : 'Подтвердить и подписать'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
