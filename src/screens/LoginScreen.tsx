import React, { useState } from 'react';
import { Eye } from 'lucide-react';
import type { CurrencyRate } from '../types/domain';
import { ModalSheet } from '../components/ModalSheet';

interface LoginScreenProps {
  onLogin: (login: string) => void;
  rates: CurrencyRate[];
  onNotify: (msg: string) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLogin,
  rates,
  onNotify,
}) => {
  const [login, setLogin] = useState('krasnov_ip');
  const [password, setPassword] = useState('••••••••');
  const [showPassword, setShowPassword] = useState(false);
  const [sheet, setSheet] = useState<'map' | 'contacts' | 'courses' | 'reserve' | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!login.trim()) {
      onNotify('Введите логин для входа');
      return;
    }
    onLogin(login.trim());
  };

  return (
    <div className="min-h-dvh flex flex-col justify-between bg-[#f4f8f9] relative">
      {/* Top Bar */}
      <div className="px-5 pt-4 pb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={() => onLogin('demo_user')}
          className="text-[14px] font-medium text-[#087481] hover:opacity-80 active:scale-95 transition cursor-pointer"
        >
          Демо
        </button>
      </div>

      {/* Main Form */}
      <div className="flex-1 flex flex-col items-center justify-center px-4 pb-8">
        <div className="mb-9">
          <img
            src="/assets/figma/144d2.svg"
            alt="СБЕР Бизнес"
            className="h-[34px] w-auto object-contain"
          />
        </div>

        <form onSubmit={handleSubmit} className="w-full space-y-4">
          <div>
            <input
              type="text"
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              placeholder="Логин"
              className="w-full h-[48px] px-4 rounded-[12px] bg-white border border-[#dbe5e8] text-[15px] text-[#1a2124] placeholder:text-[#8c9aa0] focus:outline-none focus:border-[#087481] transition"
            />
          </div>

          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Пароль"
              className="w-full h-[48px] pl-4 pr-12 rounded-[12px] bg-white border border-[#dbe5e8] text-[15px] text-[#1a2124] placeholder:text-[#8c9aa0] focus:outline-none focus:border-[#087481] transition"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label="Показать пароль"
              className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-[#75838a] cursor-pointer"
            >
              {showPassword ? (
                <Eye className="w-5 h-5 text-[#087481]" />
              ) : (
                <img
                  src="/assets/figma/d6130.svg"
                  alt=""
                  className="w-6 h-6 object-contain"
                />
              )}
            </button>
          </div>

          <button
            type="submit"
            className="w-full h-[48px] rounded-[12px] bg-[#087481] hover:bg-[#06636e] active:scale-[0.99] text-white text-[15px] font-medium transition shadow-[0_4px_12px_rgba(8,116,129,0.25)] cursor-pointer"
          >
            Войти
          </button>
        </form>

        <div className="mt-6 flex flex-col items-center gap-4">
          <button
            type="button"
            onClick={() =>
              onNotify('Ссылка для восстановления доступа отправлена на ваш телефон')
            }
            className="text-[14px] font-medium text-[#087481] hover:underline cursor-pointer"
          >
            Забыли логин или пароль?
          </button>
          <button
            type="button"
            onClick={() => setSheet('reserve')}
            className="text-[14px] font-medium text-[#087481] hover:underline cursor-pointer"
          >
            Резервирование счета
          </button>
        </div>
      </div>

      {/* Become client + bottom bar */}
      <div className="px-4 pb-[84px]">
        <button
          type="button"
          onClick={() => setSheet('reserve')}
          className="w-full h-[48px] rounded-[12px] bg-[#e9eff1] hover:bg-[#dfe8eb] active:scale-[0.99] text-[#087481] text-[15px] font-medium transition cursor-pointer"
        >
          Стать клиентом
        </button>
      </div>

      <nav className="fixed bottom-0 left-1/2 -translate-x-1/2 z-30 w-full max-w-[420px] bg-[#1f272a] border-t border-white/10 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_rgba(0,0,0,0.18)]">
        <div className="grid grid-cols-4 h-[64px] items-center">
          <button
            type="button"
            onClick={() => onLogin(login || 'demo_user')}
            className="flex flex-col items-center justify-center gap-1 cursor-pointer"
          >
            <img src="/assets/figma/65fe5.svg" alt="" className="w-6 h-6" />
            <span className="text-[11px] text-[#2cc6d4] font-medium">Вход</span>
          </button>
          <button
            type="button"
            onClick={() => setSheet('map')}
            className="flex flex-col items-center justify-center gap-1 cursor-pointer"
          >
            <img src="/assets/figma/639d1.svg" alt="" className="w-6 h-6" />
            <span className="text-[11px] text-[#9aa6ac] font-medium">На карте</span>
          </button>
          <button
            type="button"
            onClick={() => setSheet('contacts')}
            className="flex flex-col items-center justify-center gap-1 cursor-pointer"
          >
            <img src="/assets/figma/98cb6.svg" alt="" className="w-6 h-6" />
            <span className="text-[11px] text-[#9aa6ac] font-medium">Контакты</span>
          </button>
          <button
            type="button"
            onClick={() => setSheet('courses')}
            className="flex flex-col items-center justify-center gap-1 cursor-pointer"
          >
            <img src="/assets/figma/bbd58.svg" alt="" className="w-6 h-6" />
            <span className="text-[11px] text-[#9aa6ac] font-medium">Курсы</span>
          </button>
        </div>
      </nav>

      {/* Modals for Login Footer */}
      <ModalSheet
        open={sheet === 'courses'}
        onClose={() => setSheet(null)}
        title="Курсы валют"
        subtitle="Для юридических лиц и ИП"
      >
        <div className="space-y-2">
          {rates.map((r) => (
            <div
              key={r.code}
              className="bg-white rounded-[14px] p-3.5 flex items-center justify-between shadow-xs"
            >
              <div>
                <p className="text-[15px] font-semibold text-[#1a2124]">{r.code}</p>
                <p className="text-[12px] text-[#75838a]">{r.name}</p>
              </div>
              <div className="text-right text-[13px]">
                <p className="text-[#1a2124]">
                  Покупка: <span className="font-semibold">{r.buy.toFixed(3)}</span>
                </p>
                <p className="text-[#75838a]">
                  Продажа: <span className="font-semibold text-[#1a2124]">{r.sell.toFixed(3)}</span>
                </p>
              </div>
            </div>
          ))}
        </div>
      </ModalSheet>

      <ModalSheet
        open={sheet === 'contacts'}
        onClose={() => setSheet(null)}
        title="Контакты СБЕР Бизнес"
      >
        <div className="bg-white rounded-[14px] p-4 space-y-2.5 text-[14px]">
          <p>
            <span className="text-[#75838a]">Единый номер:</span>{' '}
            <span className="font-semibold text-[#087481]">148</span> (бесплатно)
          </p>
          <p>
            <span className="text-[#75838a]">Поддержка 24/7:</span>{' '}
            <span className="font-semibold">+375 (17) 359-90-00</span>
          </p>
          <p>
            <span className="text-[#75838a]">Email:</span>{' '}
            <span className="font-semibold">business@sber-bank.by</span>
          </p>
        </div>
      </ModalSheet>

      <ModalSheet
        open={sheet === 'map'}
        onClose={() => setSheet(null)}
        title="Отделения и банкоматы"
        subtitle="Ближайшие точки обслуживания"
      >
        <div className="space-y-2">
          {[
            { name: 'ЦБУ №101 Минск-Центр', addr: 'пр-т Независимости, 32А', time: '09:00 – 19:00' },
            { name: 'ЦБУ №104 Партизанский', addr: 'ул. Притыцкого, 78', time: '09:00 – 18:00' },
            { name: 'Банкомат Самоинкассации', addr: 'ул. Немига, 5 (ТЦ Метрополь)', time: 'Круглосуточно' },
          ].map((b) => (
            <div key={b.name} className="bg-white rounded-[14px] p-3.5 shadow-xs">
              <p className="text-[14px] font-semibold text-[#1a2124]">{b.name}</p>
              <p className="text-[12px] text-[#75838a] mt-0.5">{b.addr}</p>
              <p className="text-[11px] text-[#087481] font-medium mt-1">{b.time}</p>
            </div>
          ))}
        </div>
      </ModalSheet>

      <ModalSheet
        open={sheet === 'reserve'}
        onClose={() => setSheet(null)}
        title="Резервирование счёта"
        subtitle="Получите реквизиты за 3 минуты"
      >
        <div className="bg-white rounded-[14px] p-4 space-y-3 text-[14px]">
          <p className="text-[#4a565c]">
            Зарезервируйте расчётный счёт онлайн — реквизиты можно сразу отправлять контрагентам для получения оплаты.
          </p>
          <button
            type="button"
            onClick={() => {
              setSheet(null);
              onNotify('Заявка на резервирование счёта принята! Используйте «Демо» для входа.');
            }}
            className="w-full h-[44px] rounded-[12px] bg-[#087481] text-white font-medium cursor-pointer"
          >
            Отправить заявку
          </button>
        </div>
      </ModalSheet>
    </div>
  );
};
