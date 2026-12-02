import React, { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { BankInfoPayload, Company, CurrencyRate } from '../types/domain';
import { db } from '../services/database';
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
  const [infoData, setInfoData] = useState<BankInfoPayload | null>(null);

  useEffect(() => {
    db.getInfoData().then(setInfoData).catch(() => null);
  }, [activeCompany.id]);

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
      <div className="px-4 pt-3.5 pb-2 flex items-center gap-2">
        <img src={sectionIcon} alt="" className="w-4 h-4" />
        <h2 className="text-[12px] font-semibold tracking-[0.4px] text-[#5e6c73] uppercase">
          {title}
        </h2>
      </div>
      <div className="divide-y divide-[#f1f5f7]">
        {rows.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => handleRowClick(r.id)}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[#f8fbfb] active:bg-[#eff6f7] transition text-left cursor-pointer"
          >
            <div className="flex items-center gap-3.5">
              <img src={r.icon} alt="" className="w-6 h-6 object-contain" />
              <span className="text-[15px] text-[#1a2124]">{r.label}</span>
            </div>
            <ChevronRight className="w-5 h-5 text-[#a3b1b8]" />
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
            : modal === 'notifications'
            ? 'Уведомления'
            : modal === 'security'
            ? 'Пароли и безопасность'
            : modal === 'bank_mail'
            ? 'Переписка с банком'
            : modal === 'templates'
            ? 'Шаблоны писем'
            : modal === 'rates'
            ? 'Курсы валют'
            : modal === 'branches'
            ? 'Отделения на карте'
            : modal === 'news'
            ? 'Новости банка'
            : modal === 'bank_req'
            ? 'Реквизиты банка'
            : modal === 'bank_day'
            ? 'Банковский день'
            : modal === 'privacy'
            ? 'Политика обработки ПД'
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

        {modal === 'notifications' && (
          <div className="space-y-2">
            {(infoData?.notifications || [
              { id: 'n1', title: 'СМС-подтверждение платежей', detail: 'Активно для всех исходящих переводов', enabled: true },
              { id: 'n2', title: 'Предупреждения риск-движка ИИ', detail: 'Уведомлять о новых контрагентах и лимитах', enabled: true },
            ]).map((n) => (
              <div key={n.id} className="bg-white rounded-[14px] p-3.5 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[14px] font-medium text-[#1a2124]">{n.title}</p>
                  <p className="text-[12px] text-[#75838a]">{n.detail}</p>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#e6f7f0] text-[#0d7a4e]">
                  {n.enabled ? 'Вкл' : 'Выкл'}
                </span>
              </div>
            ))}
          </div>
        )}

        {modal === 'security' && (
          <div className="bg-white rounded-[14px] p-4 space-y-2.5 text-[14px]">
            <div>
              <p className="text-[11px] text-[#75838a]">Способ подтверждения</p>
              <p className="font-medium">{infoData?.security.auth_method || 'Логин + одноразовый СМС-код (OTP)'}</p>
            </div>
            <div>
              <p className="text-[11px] text-[#75838a]">Контроль ИИ-операций</p>
              <p className="font-medium">{infoData?.security.ai_guardrails || 'Трёхуровневый скоринг (GREEN / YELLOW / RED)'}</p>
            </div>
            <div>
              <p className="text-[11px] text-[#75838a]">Тайм-аут сессии</p>
              <p className="font-medium">{infoData?.security.session_timeout || '15 минут неактивности'}</p>
            </div>
          </div>
        )}

        {modal === 'bank_mail' && (
          <div className="space-y-2">
            {(infoData?.bank_mail || []).map((m) => (
              <div key={m.id} className="bg-white rounded-[14px] p-3.5 space-y-1">
                <div className="flex justify-between text-[11px] text-[#75838a]">
                  <span>{m.date}</span>
                  <span className="text-[#087481] font-medium">{m.status}</span>
                </div>
                <p className="text-[14px] font-medium text-[#1a2124]">{m.subject}</p>
              </div>
            ))}
          </div>
        )}

        {modal === 'templates' && (
          <div className="space-y-2">
            {(infoData?.templates || []).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  onNotify(`Шаблон «${t.title}» открыт`);
                  setModal(null);
                }}
                className="w-full text-left bg-white rounded-[14px] p-3.5 hover:bg-[#f6fbfb] cursor-pointer"
              >
                <p className="text-[14px] font-medium text-[#1a2124]">{t.title}</p>
                <p className="text-[12px] text-[#75838a]">{t.desc}</p>
              </button>
            ))}
          </div>
        )}

        {modal === 'branches' && (
          <div className="space-y-2">
            {(infoData?.branches || []).map((b, i) => (
              <div key={i} className="bg-white rounded-[14px] p-3.5 space-y-0.5">
                <p className="text-[14px] font-semibold text-[#1a2124]">{b.name}</p>
                <p className="text-[12px] text-[#546269]">{b.address}</p>
                <p className="text-[11px] text-[#087481]">Режим работы: {b.hours}</p>
              </div>
            ))}
          </div>
        )}

        {modal === 'news' && (
          <div className="space-y-2">
            {(infoData?.news || []).map((n, i) => (
              <div key={i} className="bg-white rounded-[14px] p-3.5 space-y-1">
                <p className="text-[11px] text-[#75838a]">{n.date}</p>
                <p className="text-[14px] font-semibold text-[#1a2124]">{n.title}</p>
                <p className="text-[12px] text-[#546269]">{n.summary}</p>
              </div>
            ))}
          </div>
        )}

        {modal === 'bank_req' && (
          <div className="bg-white rounded-[14px] p-4 space-y-2 text-[14px]">
            <p className="font-semibold">{infoData?.bank_req.name || 'ОАО «Сбер Банк»'}</p>
            <p className="text-[#75838a]">БИК: {infoData?.bank_req.bic || 'BPSBBY2X'}</p>
            <p className="text-[#75838a]">УНП: {infoData?.bank_req.unp || '100219673'}</p>
            <p className="text-[#75838a] break-all">Корр. счёт: {infoData?.bank_req.corr_account || 'BY00NBRB32000000000000000000'}</p>
          </div>
        )}

        {modal === 'bank_day' && (
          <div className="bg-white rounded-[14px] p-4 space-y-2 text-[14px]">
            <p>Операционная дата: <span className="font-semibold">{infoData?.bank_day.current_date || '01.12.2026'}</span></p>
            <p className="text-[#546269]">РКО: {infoData?.bank_day.rko_hours || '09:00 – 17:30 (Минск)'}</p>
            <p className="text-[#0d7a4e] font-medium">Мгновенные платежи: {infoData?.bank_day.instant_payments || 'Круглосуточно 24/7'}</p>
          </div>
        )}

        {modal === 'privacy' && (
          <div className="bg-white rounded-[14px] p-4 text-[13px] leading-relaxed text-[#3a464c]">
            {infoData?.privacy || 'Персональные данные и банковская тайна обрабатываются в соответствии с законодательством РБ.'}
          </div>
        )}

        {modal === 'about' && (
          <div className="bg-white rounded-[14px] p-4 space-y-3 text-[14px]">
            <p className="font-semibold">СБЕР Бизнес PWA • v1.0.0</p>
            <p className="text-[#75838a] text-[13px]">
              Подключено к серверной БД SQLite{infoData?.db_stats ? ` (клиент #${infoData.db_stats.client_id}, счетов: ${infoData.db_stats.accounts_count}, документов: ${infoData.db_stats.documents_count})` : ''}.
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
      </ModalSheet>
    </div>
  );
};
