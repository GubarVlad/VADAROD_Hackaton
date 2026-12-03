import { useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  FileText,
  History,
  Home,
  LayoutGrid,
  Mic,
  Paperclip,
  PlusSquare,
  Send,
  Settings,
  Settings2,
  Bell,
  Info,
  X,
} from 'lucide-react';
import { getActivePhoneProfile } from '../services/phoneProfile';

interface OnboardingModalProps {
  open: boolean;
  onClose: () => void;
}

const STORAGE_KEY = 'sber_ai_onboarding_hidden_v1';

function getStorageKey(): string {
  const profile = getActivePhoneProfile();
  return profile ? `${STORAGE_KEY}_${profile.phoneId}` : STORAGE_KEY;
}

export function isOnboardingHidden(): boolean {
  try {
    return localStorage.getItem(getStorageKey()) === '1';
  } catch {
    return false;
  }
}

interface SlideDef {
  id: string;
  renderCard: () => ReactNode;
}

function RedTapDot({ className = 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2' }: { className?: string }) {
  return (
    <span
      className={`pointer-events-none absolute flex items-center justify-center ${className}`}
      aria-hidden="true"
    >
      <span className="absolute w-9 h-9 rounded-full bg-[#ef4444]/30 animate-ping" />
      <span className="relative w-6 h-6 rounded-full bg-[#ef4444]/35 border border-[#ef4444]/60 flex items-center justify-center">
        <span className="w-2.5 h-2.5 rounded-full bg-[#ef4444] shadow-sm" />
      </span>
    </span>
  );
}

function MockChatHeader({ highlightIcons = false }: { highlightIcons?: boolean }) {
  return (
    <div
      className={`px-3 py-2.5 flex items-center justify-between text-white shrink-0 ${
        highlightIcons ? 'relative z-20' : ''
      }`}
      style={{
        background: 'linear-gradient(135deg, #004e59 0%, #087481 100%)',
      }}
    >
      <div className="flex items-center gap-2 min-w-0">
        <div className="w-7 h-7 rounded-full bg-white flex items-center justify-center shrink-0 shadow-sm">
          <img src="/assets/figma/4343f.svg" alt="" className="w-4 h-4" />
        </div>
        <span className="text-[12px] font-semibold tracking-tight truncate">
          ИИ Помощник
        </span>
      </div>
      <div className="relative flex items-center gap-1.5 shrink-0">
        <span
          className={`w-6 h-6 rounded-full flex items-center justify-center ${
            highlightIcons ? 'bg-white/30 ring-2 ring-white/80' : 'bg-white/15'
          }`}
        >
          <History className="w-3 h-3 text-white" />
        </span>
        <span
          className={`relative w-6 h-6 rounded-full flex items-center justify-center ${
            highlightIcons ? 'bg-white/30 ring-2 ring-white/80' : 'bg-white/15'
          }`}
        >
          <Settings2 className="w-3 h-3 text-white" />
          {highlightIcons && <RedTapDot />}
        </span>
        <span className="w-6 h-6 rounded-full bg-white/15 flex items-center justify-center">
          <X className="w-3 h-3 text-white" />
        </span>
      </div>
    </div>
  );
}

function MockChatFooter({ highlight = false }: { highlight?: boolean }) {
  return (
    <div
      className={`bg-white border-t border-[#e5eaef] px-2.5 py-2 flex items-center gap-1.5 shrink-0 ${
        highlight ? 'relative z-20 shadow-[0_-4px_16px_rgba(0,0,0,0.12)]' : ''
      }`}
    >
      <div className="relative w-7 h-7 rounded-full bg-[#f4f7f9] flex items-center justify-center text-[#087481] shrink-0">
        <Paperclip className="w-3.5 h-3.5" />
        {highlight && <RedTapDot />}
      </div>
      <div className="flex-1 bg-[#f4f7f9] rounded-full px-2.5 py-1.5 text-[10px] text-[#75828c] truncate">
        Спросите помощника...
      </div>
      <div className="w-7 h-7 rounded-full bg-[#f4f7f9] flex items-center justify-center text-[#087481] shrink-0">
        <Mic className="w-3.5 h-3.5" />
      </div>
      <div className="w-7 h-7 rounded-full bg-[#087481] flex items-center justify-center text-white shrink-0">
        <Send className="w-3.5 h-3.5" />
      </div>
    </div>
  );
}

const slides: SlideDef[] = [
  {
    id: 'home-launch',
    renderCard: () => (
      <div className="relative w-full h-full bg-[#eef2f5] flex flex-col justify-between overflow-hidden select-none">
        {/* Имитация реального главного экрана СБЕР Бизнес */}
        <div
          className="px-3.5 pt-3.5 pb-4 text-white"
          style={{
            background: 'linear-gradient(155deg, #0a3c47 0%, #086e7a 100%)',
          }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-full bg-white/20 flex items-center justify-center text-[11px] font-bold">
                С
              </div>
              <span className="text-[11px] font-semibold tracking-wide">
                ИП КИСА
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-6 h-6 rounded-full bg-white/15 flex items-center justify-center">
                <Settings className="w-3 h-3" />
              </div>
              <div className="w-6 h-6 rounded-full bg-white/15 flex items-center justify-center">
                <Bell className="w-3 h-3" />
              </div>
            </div>
          </div>

          <div className="mt-3 text-center">
            <div className="text-[9px] text-white/75">Расчётный счёт</div>
            <div className="text-[9px] text-white/85 mt-0.5">
              BY19 BPSB 3012 0000 0000 0010
            </div>
            <div className="text-[20px] font-bold mt-1 tracking-tight">
              12 450,00 <span className="text-[12px] font-medium">BYN</span>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-1.5">
            <div className="bg-white/15 rounded-xl py-1.5 text-center text-[9px] font-medium">
              Реквизиты
            </div>
            <div className="bg-white/15 rounded-xl py-1.5 text-center text-[9px] font-medium">
              Выписка
            </div>
            <div className="bg-white/15 rounded-xl py-1.5 text-center text-[9px] font-medium">
              Карты
            </div>
          </div>
        </div>

        <div className="flex-1 px-3 py-2.5 space-y-2.5 bg-[#f3f6f8]">
          <div className="grid grid-cols-2 gap-2">
            <div className="bg-white rounded-xl p-2.5 shadow-sm">
              <div className="text-[10px] font-semibold text-[#1d2228]">
                На подпись
              </div>
              <div className="text-[9px] text-[#75828c] mt-0.5">Новых: 2</div>
            </div>
            <div className="bg-white rounded-xl p-2.5 shadow-sm">
              <div className="text-[10px] font-semibold text-[#1d2228]">
                Переписка
              </div>
              <div className="text-[9px] text-[#75828c] mt-0.5">Новых: 4</div>
            </div>
          </div>

          <div className="bg-white rounded-xl p-2.5 shadow-sm space-y-1.5">
            <div className="text-[9.5px] font-bold text-[#1d2228] uppercase tracking-wide">
              Операции по счетам
            </div>
            <div className="flex justify-between items-center text-[10px] py-1 border-b border-[#f0f3f5]">
              <span className="text-[#4e5964]">ООО «Аренда Плюс»</span>
              <span className="font-semibold text-[#1d2228]">- 450,00 BYN</span>
            </div>
            <div className="flex justify-between items-center text-[10px] py-1">
              <span className="text-[#4e5964]">Поступление по договору</span>
              <span className="font-semibold text-[#1c8c4c]">+ 3 200,00 BYN</span>
            </div>
          </div>
        </div>

        {/* Нижняя навигация */}
        <div className="bg-white border-t border-[#e5eaef] px-2 py-1.5 grid grid-cols-5 text-[8px] text-[#75828c]">
          <div className="flex flex-col items-center gap-0.5 text-[#087481] font-semibold">
            <Home className="w-3.5 h-3.5" />
            <span>Главная</span>
          </div>
          <div className="flex flex-col items-center gap-0.5">
            <FileText className="w-3.5 h-3.5" />
            <span>Документы</span>
          </div>
          <div className="flex flex-col items-center gap-0.5">
            <PlusSquare className="w-3.5 h-3.5" />
            <span>Создать</span>
          </div>
          <div className="flex flex-col items-center gap-0.5">
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Продукты</span>
          </div>
          <div className="flex flex-col items-center gap-0.5">
            <Info className="w-3.5 h-3.5" />
            <span>Инфо</span>
          </div>
        </div>

        {/* Тёмный слой Spotlight */}
        <div className="absolute inset-0 bg-black/50 z-10" />

        {/* Белая подсказка над выделенной кнопкой */}
        <div className="absolute left-3.5 right-3.5 bottom-24 z-20 bg-white rounded-[16px] p-3.5 shadow-[0_10px_28px_rgba(0,0,0,0.22)]">
          <h3 className="text-[15px] font-semibold text-[#1d2228]">
            Быстрый старт
          </h3>
          <p className="text-[12.5px] text-[#45505a] leading-snug mt-1">
            Нажмите на кнопку ИИ Помощника в правом нижнем углу, чтобы открыть
            чат с любого экрана
          </p>
        </div>

        {/* Выделенная кнопка ИИ Помощника (белый кружок + бирюзовая иконка) с красной точкой по центру */}
        <div className="absolute right-3.5 bottom-10 z-20">
          <div className="relative w-12 h-12 rounded-full bg-white border border-[#087481]/20 shadow-[0_6px_20px_rgba(11,92,102,0.28)] flex items-center justify-center">
            <img src="/assets/figma/4343f.svg" alt="" className="w-6 h-6" />
            <RedTapDot />
          </div>
        </div>
      </div>
    ),
  },
  {
    id: 'input-methods',
    renderCard: () => (
      <div className="relative w-full h-full bg-[#f4f7f9] flex flex-col justify-between overflow-hidden select-none">
        <MockChatHeader />

        <div className="flex-1 px-3 py-3 space-y-2.5 overflow-hidden">
          <div className="bg-white rounded-[14px] p-2.5 border border-[#e3eaef] text-[10.5px] text-[#1d2228]">
            Здравствуйте! Помогу проверить баланс, распознать счёт по фото или
            подготовить платёж.
          </div>
          <div className="flex justify-end">
            <div className="bg-[#087481] text-white text-[10.5px] rounded-[14px] rounded-br-[4px] px-3 py-2 max-w-[82%]">
              Оплати аренду 50 рублей
            </div>
          </div>
        </div>

        {/* Тёмный слой Spotlight */}
        <div className="absolute inset-0 bg-black/50 z-10" />

        {/* Белая подсказка над панелью ввода */}
        <div className="absolute left-3.5 right-3.5 bottom-16 z-20 bg-white rounded-[16px] p-3.5 shadow-[0_10px_28px_rgba(0,0,0,0.22)]">
          <h3 className="text-[15px] font-semibold text-[#1d2228]">
            Текст, голос или фото счёта
          </h3>
          <p className="text-[12.5px] text-[#45505a] leading-snug mt-1">
            Напишите задачу, продиктуйте голосом или прикрепите фото документа —
            помощник сам извлечёт реквизиты
          </p>
        </div>

        {/* Выделенная нижняя панель ввода */}
        <MockChatFooter highlight />
      </div>
    ),
  },
  {
    id: 'draft-and-reasoning',
    renderCard: () => (
      <div className="relative w-full h-full bg-[#f4f7f9] flex flex-col justify-between overflow-hidden select-none">
        <MockChatHeader />

        <div className="flex-1 px-3 py-2.5 space-y-2 overflow-hidden">
          <div className="flex justify-end">
            <div className="bg-[#087481] text-white text-[10px] rounded-[12px] rounded-br-[4px] px-2.5 py-1.5">
              Оплати аренду 50 BYN
            </div>
          </div>
        </div>

        <MockChatFooter />

        {/* Тёмный слой Spotlight */}
        <div className="absolute inset-0 bg-black/50 z-10" />

        {/* Выделенные блоки ХОД РАССУЖДЕНИЙ + Черновик платежа */}
        <div className="absolute inset-x-3 top-14 z-20 space-y-2">
          <div className="bg-white rounded-[14px] p-2.5 border border-[#dce4eb] shadow-md">
            <div className="flex items-center justify-between text-[8.5px] font-bold tracking-wide text-[#087481] uppercase mb-1.5">
              <span>ХОД РАССУЖДЕНИЙ</span>
              <ChevronDown className="w-3 h-3" />
            </div>
            <div className="space-y-1 text-[9.5px] text-[#1d2228]">
              <div className="flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-full bg-[#087481] text-white text-[8px] font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <span className="truncate">Проверил реквизиты получателя</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-full bg-[#087481] text-white text-[8px] font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <span className="truncate">Сформировал черновик №20095251</span>
              </div>
            </div>
          </div>

          <div className="relative bg-white rounded-[14px] p-2.5 border border-[#dce4eb] shadow-md space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[8.5px] font-semibold px-2 py-0.5 rounded-full bg-[#eef7f8] text-[#087481]">
                Черновик №20095251
              </span>
              <span className="text-[12px] font-bold text-[#1d2228]">
                50,00 BYN
              </span>
            </div>
            <div className="bg-[#fff8e6] border border-[#f5dfa6] rounded-lg px-2 py-1 flex items-center gap-1.5">
              <AlertTriangle className="w-3 h-3 text-[#b7791f] shrink-0" />
              <span className="text-[8.5px] text-[#7a5210]">
                Ни рубля без вашего подтверждения
              </span>
            </div>
            <div className="flex gap-1.5">
              <div className="relative flex-1 bg-[#087481] text-white text-[9.5px] font-semibold rounded-[9px] py-1.5 text-center">
                Провести перевод
                <RedTapDot />
              </div>
              <div className="px-3 bg-[#f4f7f9] text-[#4e5964] text-[9.5px] font-medium rounded-[9px] py-1.5 text-center">
                Отменить
              </div>
            </div>
          </div>

          {/* Белая подсказка */}
          <div className="bg-white rounded-[16px] p-3.5 shadow-[0_10px_28px_rgba(0,0,0,0.22)]">
            <h3 className="text-[15px] font-semibold text-[#1d2228]">
              Черновик и проверка
            </h3>
            <p className="text-[12.5px] text-[#45505a] leading-snug mt-1">
              Агент показывает ход рассуждений и готовит черновик. Платёж
              пройдёт только после нажатия кнопки и SMS-кода
            </p>
          </div>
        </div>
      </div>
    ),
  },
  {
    id: 'history-and-settings',
    renderCard: () => (
      <div className="relative w-full h-full bg-[#f4f7f9] flex flex-col justify-between overflow-hidden select-none">
        <MockChatHeader highlightIcons />

        <div className="flex-1 px-3 py-3 space-y-2.5 overflow-hidden">
          <div className="bg-white rounded-[14px] p-3 border border-[#e3eaef] space-y-1.5">
            <div className="text-[11px] font-bold text-[#1d2228]">
              История чатов
            </div>
            <div className="bg-[#f4f7f9] rounded-lg px-2.5 py-1.5 text-[9.5px] text-[#1d2228]">
              Открой последний черновик
            </div>
            <div className="bg-[#f4f7f9] rounded-lg px-2.5 py-1.5 text-[9.5px] text-[#1d2228]">
              Покажи баланс
            </div>
          </div>
        </div>

        <MockChatFooter />

        {/* Тёмный слой Spotlight (ниже шапки, чтобы шапка осталась яркой) */}
        <div className="absolute inset-x-0 top-12 bottom-0 bg-black/50 z-10" />

        {/* Белая подсказка под шапкой */}
        <div className="absolute left-3.5 right-3.5 top-16 z-20 bg-white rounded-[16px] p-3.5 shadow-[0_10px_28px_rgba(0,0,0,0.22)]">
          <h3 className="text-[15px] font-semibold text-[#1d2228]">
            История и настройки
          </h3>
          <p className="text-[12.5px] text-[#45505a] leading-snug mt-1">
            В шапке чата открывайте историю диалогов, переключайте активный
            счёт и управляйте лимитами безопасности
          </p>
        </div>
      </div>
    ),
  },
];

export function OnboardingModal({ open, onClose }: OnboardingModalProps) {
  const [step, setStep] = useState(0);
  const [dontShowAgain, setDontShowAgain] = useState(false);
  const touchStartX = useRef<number | null>(null);

  if (!open) return null;

  const isFirst = step === 0;
  const isLast = step === slides.length - 1;

  const handleClose = () => {
    if (dontShowAgain) {
      try {
        localStorage.setItem(getStorageKey(), '1');
      } catch {
        // ignore storage errors
      }
    }
    setStep(0);
    onClose();
  };

  const handleNext = () => {
    if (isLast) {
      handleClose();
    } else {
      setStep((s) => Math.min(slides.length - 1, s + 1));
    }
  };

  const handleBack = () => {
    if (!isFirst) {
      setStep((s) => Math.max(0, s - 1));
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const diff = touchStartX.current - endX;
    touchStartX.current = null;
    if (diff > 40 && !isLast) {
      setStep((s) => Math.min(slides.length - 1, s + 1));
    } else if (diff < -40 && !isFirst) {
      setStep((s) => Math.max(0, s - 1));
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex flex-col bg-[#f5f7f9]"
      role="dialog"
      aria-modal="true"
      aria-label="Обучение ИИ Помощнику"
    >
      {/* Верхний заголовок */}
      <div className="shrink-0 flex items-center justify-between px-4 pt-3 pb-2">
        <button
          type="button"
          onClick={handleClose}
          className="w-10 h-10 rounded-full bg-[#e6edf0] flex items-center justify-center text-[#087481] active:scale-95 transition-transform"
          aria-label="Закрыть обучение"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <div className="text-center">
          <h2 className="text-[17px] font-semibold text-[#1d2228] leading-tight">
            Обучение
          </h2>
          <p className="text-[12.5px] text-[#6e7b85] mt-0.5">
            Как пользоваться ИИ Помощником
          </p>
        </div>

        <div className="w-10" />
      </div>

      {/* Карусель карточек (без скукоженной рамки телефона, с соседними слайдами по краям) */}
      <div
        className="flex-1 min-h-0 flex items-center justify-center overflow-hidden py-2"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <div className="w-full h-full max-h-[540px] flex items-center justify-center relative">
          <div
            className="flex items-stretch h-full transition-transform duration-300 ease-out"
            style={{
              width: '78%',
              transform: `translateX(calc(-${step * 100}% - ${step * 14}px))`,
            }}
          >
            {slides.map((slide, idx) => (
              <div
                key={slide.id}
                onClick={() => idx !== step && setStep(idx)}
                className={`w-full h-full shrink-0 rounded-[20px] overflow-hidden shadow-[0_10px_28px_rgba(20,35,45,0.12)] border border-[#dce4eb] transition-opacity duration-300 ${
                  idx === step ? 'opacity-100' : 'opacity-65 cursor-pointer'
                }`}
                style={{ marginRight: idx < slides.length - 1 ? '14px' : '0' }}
              >
                {slide.renderCard()}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Чекбокс "Больше не показывать" и нижняя панель навигации */}
      <div className="shrink-0 px-5 pt-1 pb-5 flex flex-col items-center gap-3">
        <label className="flex items-center gap-2.5 cursor-pointer select-none">
          <button
            type="button"
            role="checkbox"
            aria-checked={dontShowAgain}
            onClick={() => setDontShowAgain((v) => !v)}
            className={`w-5 h-5 rounded-[5px] border flex items-center justify-center transition-colors ${
              dontShowAgain
                ? 'bg-[#087481] border-[#087481] text-white'
                : 'bg-white border-[#8e9aa4] text-transparent'
            }`}
          >
            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
          </button>
          <span className="text-[13.5px] font-medium text-[#1d2228]">
            Больше не показывать
          </span>
        </label>

        <div className="w-full flex items-center justify-between">
          <button
            type="button"
            onClick={handleBack}
            disabled={isFirst}
            className={`min-w-[92px] text-left text-[15px] font-medium transition-opacity ${
              isFirst
                ? 'opacity-0 pointer-events-none'
                : 'text-[#087481] active:opacity-70'
            }`}
          >
            Назад
          </button>

          {/* Пилюля с индикаторами-точками как на видео */}
          <div
            className="bg-[#e6edf0] rounded-full px-3 py-1.5 flex items-center gap-1.5"
            aria-label="Шаги обучения"
          >
            {slides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(idx)}
                aria-label={`Шаг ${idx + 1}`}
                className={`h-1.5 rounded-full transition-all ${
                  idx === step
                    ? 'w-4 bg-[#087481]'
                    : 'w-1.5 bg-[#b8c4ce] hover:bg-[#9aa9b6]'
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={handleNext}
            className="min-w-[92px] text-right text-[15px] font-medium text-[#087481] active:opacity-70"
          >
            {isLast ? 'Завершить' : 'Продолжить'}
          </button>
        </div>
      </div>
    </div>
  );
}
