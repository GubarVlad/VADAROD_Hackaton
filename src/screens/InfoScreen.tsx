import React, { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Company, CurrencyRate } from '../types/domain';
import { ModalSheet } from '../components/ModalSheet';

interface InfoScreenProps {
  companies: Company[];
  activeCompany: Company;
  onSelectCompany: (c: Company) => void;
  rates: CurrencyRate[];
  onOpenAiChat: () => void;
  onLogout: () => void;
  onResetDemo: () => Promise<void>;
  onNotify: (msg: string) => void;
}

interface InfoRow {
  id: string;
  label: string;
  icon: string;
}

export const InfoScreen: React.FC<InfoScreenProps> = ({
  companies,
  activeCompany,
  onSelectCompany,
  rates,
  onOpenAiChat,
  onLogout,
  onResetDemo,
  onNotify,
}) => {
  const [modal, setModal] = useState<string | null>(null);
  const [companyPicker, setCompanyPicker] = useState(false);

  const managementRows: InfoRow[] = [
    { id: 'org_profile', label: 'Профиль организации', icon: '/assets/figma/6f77a.svg' },
    { id: 'notifications', label: 'Уведомления', icon: '/assets/figma/e210b.svg' },
    { id: 'security', label: 'Пароли и безопасность', icon: '/assets/figma/e94b1.svg' },
  ];

  const feedbackRows: InfoRow[] = [
    { id: 'ai_chat', label: 'Написать в чат (ИИ-агент)', icon: '/assets/figma/a0c64.svg' },
    { id: 'bank_mail', label: 'Переписка с банком', icon: '/assets/figma/d98b2.svg' },
    { id: 'templates', label: 'Шаблоны писем', icon: '/assets/figma/da7c2.svg' },
    { id: 'rate_app', label: 'Оценить приложение', icon: '/assets/figma/d85af.svg' },
    { id: 'contacts', label: 'Контакты', icon: '/assets/figma/866ed.svg' },
  ];

  const bankRows: InfoRow[] = [
    { id: 'rates', label: 'Курсы валют', icon: '/assets/figma/eab4a.svg' },
    { id: 'branches', label: 'Отделения на карте', icon: '/assets/figma/a4646.svg' },
    { id: 'news', label: 'Новости', icon: '/assets/figma/81937.svg' },
    { id: 'bank_req', label: 'Реквизиты банка', icon: '/assets/figma/9497b.svg' },
    { id: 'bank_day', label: 'Банковский день', icon: '/assets/figma/579f6.svg' },
    { id: 'privacy', label: 'Политика обработки ПД', icon: '/assets/figma/f41d5.svg' },
    { id: 'about', label: 'О приложении', icon: '/assets/figma/ff149.svg' },
  ];

  const handleRowClick = (id: string) => {
    if (id === 'ai_chat') {
      onOpenAiChat();
      return;
    }
    if (id === 'rate_app') {
      onNotify('Спасибо за оценку 5★!');
      return;
    }
    setModal(id);
  };

  const renderSection = (title: string, sectionIcon: string, rows: InfoRow[]) => (
    <section className="bg-white rounded-[18px] overflow-hidden shadow-[0_2px_8px_rgba(11,92,102,0.05)]">
      <div className="px-3.5 pt-3 pb-1.5 flex items-center gap-2">
        <img src={sectionIcon} alt="" className="w-4 h-4" />
        <h2 className="text-[11px] font-semibold tracking-[0.4px] text-[#5e6c73] uppercase">
          {title}
        </h2>
      </div>
      <div className="divide-y divide-[#f1f5f7]">
        {rows.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => handleRowClick(r.id)}
            className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-[#f8fbfb] active:bg-[#eff6f7] transition text-left cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <img src={r.icon} alt="" className="w-5 h-5 object-contain" />
              <span className="text-[14px] text-[#1a2124]">{r.label}</span>
            </div>
            <ChevronRight className="w-4 h-4 text-[#a3b1b8]" />
          </button>
        ))}
      </div>
    </section>
  );

  return (
    <div className="min-h-full sber-page-bg pb-6">
      {/* Top Profile Header */}
      <div
        className="sticky top-0 z-20 px-4 pt-4 pb-3 flex items-center justify-between gap-2"
        style={{
          background: 'linear-gradient(180deg, #dff3f4 0%, #eef5f6 100%)',
        }}
      >
        <button
          type="button"
          onClick={() => setCompanyPicker(true)}
          className="flex items-center gap-2.5 min-w-0 cursor-pointer"
        >
          <img
            src="/assets/figma/ec191.png"
            alt=""
            className="w-9 h-9 rounded-full object-cover shrink-0 border border-white shadow-xs"
          />
          <span className="text-[14px] font-semibold text-[#1a2124] truncate">
            {activeCompany.shortName}
          </span>
          <img src="/assets/figma/fa0bb.svg" alt="" className="w-4 h-4 shrink-0" />
        </button>

        <button
          type="button"
          onClick={onLogout}
          aria-label="Выйти"
          className="w-9 h-9 rounded-full hover:bg-black/5 flex items-center justify-center shrink-0 cursor-pointer"
        >
          <img src="/assets/figma/bdbc9.svg" alt="Выход" className="w-6 h-6" />
        </button>
      </div>

      <div className="px-2 space-y-3">
        {renderSection('УПРАВЛЕНИЕ', '/assets/figma/19319.svg', managementRows)}
        {renderSection('ОБРАТНАЯ СВЯЗЬ', '/assets/figma/bec11.svg', feedbackRows)}
        {renderSection('СБЕР БАНК', '/assets/figma/3b57b.svg', bankRows)}
      </div>

      {/* Company Picker */}
      <ModalSheet
        open={companyPicker}
        onClose={() => setCompanyPicker(false)}
        title="Организации"
      >
        <div className="space-y-2">
          {companies.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                onSelectCompany(c);
                setCompanyPicker(false);
                onNotify(`Активна: ${c.name}`);
              }}
              className={`w-full text-left p-3.5 rounded-[14px] bg-white border cursor-pointer ${
                c.id === activeCompany.id ? 'border-[#087481]' : 'border-transparent'
              }`}
            >
              <p className="text-[14px] font-semibold">{c.name}</p>
              <p className="text-[12px] text-[#75838a]">УНП {c.unp}</p>
            </button>
          ))}
        </div>
      </ModalSheet>

      {/* Detail Modals */}
      <ModalSheet
        open={!!modal}
        onClose={() => setModal(null)}
        title={
          modal === 'org_profile'
            ? 'Профиль организации'
            : modal === 'rates'
            ? 'Курсы валют'
            : modal === 'about'
            ? 'О приложении'
            : modal === 'contacts'
            ? 'Контакты'
            : 'Информация'
        }
      >
        {modal === 'org_profile' && (
          <div className="bg-white rounded-[14px] p-4 space-y-2 text-[14px]">
            <p className="font-semibold">{activeCompany.name}</p>
            <p className="text-[#75838a]">УНП: {activeCompany.unp}</p>
            <p className="text-[#75838a]">Адрес: {activeCompany.legalAddress}</p>
          </div>
        )}

        {modal === 'rates' && (
          <div className="space-y-2">
            {rates.map((r) => (
              <div
                key={r.code}
                className="bg-white rounded-[14px] p-3.5 flex items-center justify-between"
              >
                <div>
                  <p className="font-semibold text-[15px]">{r.code}</p>
                  <p className="text-[12px] text-[#75838a]">{r.name}</p>
                </div>
                <div className="text-right text-[13px]">
                  <p>Покупка: {r.buy.toFixed(3)}</p>
                  <p>Продажа: {r.sell.toFixed(3)}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        {modal === 'about' && (
          <div className="bg-white rounded-[14px] p-4 space-y-3 text-[14px]">
            <p className="font-semibold">СБЕР Бизнес PWA • v1.0.0</p>
            <p className="text-[#75838a] text-[13px]">
              Готовая архитектура для подключения БД (DatabaseAdapter). Сейчас данные хранятся локально в браузере.
            </p>
            <button
              type="button"
              onClick={async () => {
                await onResetDemo();
                setModal(null);
              }}
              className="w-full h-[42px] rounded-[12px] bg-[#eef4f6] text-[#087481] font-medium cursor-pointer"
            >
              Сбросить демо-данные БД
            </button>
          </div>
        )}

        {modal === 'contacts' && (
          <div className="bg-white rounded-[14px] p-4 space-y-2 text-[14px]">
            <p>Контакт-центр: <span className="font-semibold text-[#087481]">148</span></p>
            <p>Телефон: <span className="font-semibold">+375 (17) 359-90-00</span></p>
          </div>
        )}

        {modal &&
          !['org_profile', 'rates', 'about', 'contacts'].includes(modal) && (
            <div className="bg-white rounded-[14px] p-4 text-[14px] text-[#4a565c]">
              Раздел подключён и готов к синхронизации с серверной БД.
            </div>
          )}
      </ModalSheet>
    </div>
  );
};
