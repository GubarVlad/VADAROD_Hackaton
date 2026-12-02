import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, Check } from 'lucide-react';
import type {
  Account,
  Company,
  DocumentItem,
  StoryBanner,
  TabId,
  Transaction,
} from '../types/domain';
import { STORY_BANNERS } from '../data/mockSeed';
import { ModalSheet } from '../components/ModalSheet';

interface HomeScreenProps {
  companies: Company[];
  activeCompany: Company;
  onSelectCompany: (company: Company) => void;
  accounts: Account[];
  transactions: Transaction[];
  documents: DocumentItem[];
  selectedAccountId?: string;
  onSelectAccountId?: (id: string) => void;
  onNavigateTab: (tab: TabId) => void;
  onOpenAiChat: () => void;
  onNotify: (msg: string) => void;
}

function formatMoney(val: number): string {
  return val.toLocaleString('ru-RU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  companies,
  activeCompany,
  onSelectCompany,
  accounts,
  transactions,
  documents,
  selectedAccountId,
  onSelectAccountId,
  onNavigateTab,
  onOpenAiChat,
  onNotify,
}) => {
  const [localAccountIndex, setLocalAccountIndex] = useState(0);
  const accountIndex =
    selectedAccountId && accounts.length
      ? Math.max(0, accounts.findIndex((a) => a.id === selectedAccountId))
      : localAccountIndex;
  const selectAccountIndex = (next: number) => {
    setLocalAccountIndex(next);
    if (accounts[next] && onSelectAccountId) {
      onSelectAccountId(accounts[next].id);
    }
  };
  const [txFilter, setTxFilter] = useState<'all' | 'in' | 'out'>('all');
  const [copied, setCopied] = useState(false);

  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [activeStory, setActiveStory] = useState<StoryBanner | null>(null);
  const [activeTx, setActiveTx] = useState<Transaction | null>(null);
  const [quickModal, setQuickModal] = useState<
    'cards' | 'requisites' | 'statement' | 'restrictions' | 'notifications' | 'messages' | null
  >(null);
  const [notificationsRead, setNotificationsRead] = useState(
    () => localStorage.getItem('sber_notifications_read') === '1'
  );
  const [messagesRead, setMessagesRead] = useState(
    () => localStorage.getItem('sber_messages_read') === '1'
  );
  const [txSort, setTxSort] = useState<'none' | 'asc' | 'desc'>('none');

  const currentAccount = accounts[accountIndex] || accounts[0];
  const pendingDocsCount = documents.filter((d) => d.status === 'На подпись').length;

  const filteredTransactions = useMemo(() => {
    let list = transactions.filter((t) =>
      currentAccount ? t.accountId === currentAccount.id || accountIndex === 0 : true
    );
    if (txFilter === 'in') list = list.filter((t) => t.direction === 'in');
    if (txFilter === 'out') list = list.filter((t) => t.direction === 'out');
    if (txSort === 'asc') {
      list = [...list].sort((a, b) => a.amount - b.amount);
    } else if (txSort === 'desc') {
      list = [...list].sort((a, b) => b.amount - a.amount);
    }
    return list;
  }, [transactions, currentAccount, accountIndex, txFilter, txSort]);

  const groupedByDate = useMemo(() => {
    const map = new Map<string, Transaction[]>();
    filteredTransactions.forEach((tx) => {
      const list = map.get(tx.date) || [];
      list.push(tx);
      map.set(tx.date, list);
    });
    return Array.from(map.entries());
  }, [filteredTransactions]);

  const handleCopyAccount = async () => {
    if (!currentAccount) return;
    try {
      await navigator.clipboard.writeText(currentAccount.number);
    } catch {
      // fallback
    }
    setCopied(true);
    onNotify('Номер счёта скопирован');
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="relative pb-6 bg-[#f2f6f7] min-h-full">
      {/* Teal Hero Header */}
      <div
        className="relative overflow-hidden text-white pt-3 pb-7 px-3"
        style={{
          background:
            'linear-gradient(160deg, #07505a 0%, #096b77 52%, #0c8594 100%)',
        }}
      >
        <img
          src="/assets/figma/f7b41.svg"
          alt=""
          className="pointer-events-none absolute -right-24 -top-12 w-[520px] max-w-none opacity-85"
        />

        {/* Top App Bar */}
        <div className="relative z-10 flex items-center justify-between px-1 py-2">
          <button
            type="button"
            onClick={() => setCompanyModalOpen(true)}
            className="flex items-center gap-2.5 min-w-0 max-w-[260px] active:opacity-80 transition cursor-pointer"
          >
            <img
              src="/assets/figma/27e65.svg"
              alt=""
              className="w-9 h-9 rounded-full shrink-0"
            />
            <span className="text-[15px] font-medium truncate">
              {activeCompany.shortName}
            </span>
            <img
              src="/assets/figma/1ff9d.svg"
              alt=""
              className="w-4 h-4 shrink-0"
            />
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('info')}
              aria-label="Настройки"
              className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 active:scale-95 transition cursor-pointer"
            >
              <img src="/assets/figma/8f6fd.svg" alt="" className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={() => {
                setQuickModal('notifications');
                setNotificationsRead(true);
                localStorage.setItem('sber_notifications_read', '1');
              }}
              aria-label="Уведомления"
              className="relative w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 active:scale-95 transition cursor-pointer"
            >
              <img src="/assets/figma/dc5e8.svg" alt="" className="w-6 h-6" />
              {!notificationsRead && (
                <span className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-[#ef4444]" />
              )}
            </button>
          </div>
        </div>

        {/* Account Carousel Info */}
        {currentAccount && (
          <div className="relative z-10 mt-6 text-center px-2">
            <div className="flex items-center justify-center gap-2.5">
              <button
                type="button"
                aria-label="Предыдущий счет"
                onClick={() =>
                  selectAccountIndex((accountIndex - 1 + accounts.length) % accounts.length)
                }
                className="p-1.5 rounded-full hover:bg-white/10 text-white/80 cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <p className="text-[15px] font-medium text-white/95">
                {currentAccount.type}
              </p>
              <button
                type="button"
                aria-label="Следующий счет"
                onClick={() => selectAccountIndex((accountIndex + 1) % accounts.length)}
                className="p-1.5 rounded-full hover:bg-white/10 text-white/80 cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>

            <p className="text-[13.5px] text-white/80 mt-0.5">
              {currentAccount.description}
            </p>

            <button
              type="button"
              onClick={handleCopyAccount}
              className="mt-1.5 inline-flex items-center justify-center gap-1.5 text-[12.5px] text-white/85 hover:text-white transition cursor-pointer"
            >
              <span className="tracking-[0.2px]">{currentAccount.number}</span>
              {copied ? (
                <Check className="w-4 h-4 text-[#34d399]" />
              ) : (
                <img
                  src="/assets/figma/40764.svg"
                  alt="Копировать"
                  className="w-4 h-4"
                />
              )}
            </button>

            <div className="mt-5 flex items-baseline justify-center gap-2">
              <span className="text-[34px] font-bold tracking-[-0.5px] leading-none">
                {formatMoney(currentAccount.balance)}
              </span>
              <span className="text-[18px] font-medium text-white/85">
                {currentAccount.currency}
              </span>
            </div>
          </div>
        )}

        {/* 4 Quick Actions */}
        <div className="relative z-10 mt-7 grid grid-cols-4 gap-2 px-1">
          <button
            type="button"
            onClick={() => setQuickModal('cards')}
            className="flex flex-col items-center py-2.5 rounded-[14px] bg-white/10 border border-white/10 hover:bg-white/15 active:scale-95 transition cursor-pointer"
          >
            <img src="/assets/figma/9d745.svg" alt="" className="w-7 h-7" />
            <span className="text-[12px] text-white/95 mt-1.5">Карты</span>
          </button>
          <button
            type="button"
            onClick={() => setQuickModal('requisites')}
            className="flex flex-col items-center py-2.5 rounded-[14px] bg-white/10 border border-white/10 hover:bg-white/15 active:scale-95 transition cursor-pointer"
          >
            <img src="/assets/figma/a572e.svg" alt="" className="w-7 h-7" />
            <span className="text-[12px] text-white/95 mt-1.5">Реквизиты</span>
          </button>
          <button
            type="button"
            onClick={() => setQuickModal('statement')}
            className="flex flex-col items-center py-2.5 rounded-[14px] bg-white/10 border border-white/10 hover:bg-white/15 active:scale-95 transition cursor-pointer"
          >
            <img src="/assets/figma/a93f8.svg" alt="" className="w-7 h-7" />
            <span className="text-[12px] text-white/95 mt-1.5">Выписка</span>
          </button>
          <button
            type="button"
            onClick={() => setQuickModal('restrictions')}
            className="relative flex flex-col items-center py-2.5 rounded-[14px] bg-white/10 border border-white/10 hover:bg-white/15 active:scale-95 transition cursor-pointer"
          >
            <div className="relative">
              <img src="/assets/figma/b49da.svg" alt="" className="w-7 h-7" />
              {currentAccount?.hasRestriction && (
                <img
                  src="/assets/figma/6f825.svg"
                  alt=""
                  className="w-2.5 h-2.5 absolute -top-0.5 -right-0.5"
                />
              )}
            </div>
            <span className="text-[12px] text-white/95 mt-1.5">Огранич-я</span>
          </button>
        </div>

        {/* Carousel Dots */}
        <div className="relative z-10 mt-3 flex items-center justify-center gap-1.5">
          {accounts.map((acc, idx) => (
            <button
              key={acc.id}
              type="button"
              aria-label={`Счёт ${idx + 1}`}
              onClick={() => selectAccountIndex(idx)}
              className={`h-1 rounded-full transition-all cursor-pointer ${
                idx === accountIndex ? 'w-3.5 bg-white' : 'w-1 bg-white/40'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Main Content Overlapping Curved Area */}
      <div className="relative z-10 -mt-3 rounded-t-[22px] sber-page-bg pt-3.5 px-2.5 space-y-3.5">
        {/* 2 Summary Cards: На подпись / Переписка */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => onNavigateTab('documents')}
            className="bg-white rounded-[18px] p-3.5 flex items-center gap-3 shadow-[0_2px_10px_rgba(11,92,102,0.06)] active:scale-[0.98] transition text-left cursor-pointer"
          >
            <img src="/assets/figma/0e357.svg" alt="" className="w-9 h-9 shrink-0" />
            <div className="min-w-0">
              <p className="text-[15px] font-medium text-[#1a2124] leading-tight">
                На подпись
              </p>
              <p className="text-[13px] text-[#75838a] mt-0.5">
                Новых: {pendingDocsCount}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setQuickModal('messages');
              setMessagesRead(true);
              localStorage.setItem('sber_messages_read', '1');
            }}
            className="bg-white rounded-[18px] p-3.5 flex items-center gap-3 shadow-[0_2px_10px_rgba(11,92,102,0.06)] active:scale-[0.98] transition text-left cursor-pointer"
          >
            <img src="/assets/figma/22308.svg" alt="" className="w-9 h-9 shrink-0" />
            <div className="min-w-0">
              <p className="text-[15px] font-medium text-[#1a2124] leading-tight">
                Переписка
              </p>
              <p className="text-[13px] text-[#75838a] mt-0.5">
                Новых: {messagesRead ? 0 : 12}
              </p>
            </div>
          </button>
        </div>

        {/* Stories / Banners (Figma Card_banner story 1:1615) */}
        <div className="flex gap-3 overflow-x-auto no-scrollbar py-1.5">
          {STORY_BANNERS.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setActiveStory(st)}
              style={{ borderColor: st.borderColor || '#1d6b88' }}
              className="relative shrink-0 w-[116px] h-[116px] rounded-[22px] border p-[4px] active:scale-95 transition cursor-pointer bg-transparent"
            >
              <div
                style={{ background: st.gradient }}
                className="relative w-full h-full rounded-[17px] overflow-hidden p-2 text-left text-white"
              >
                <p className="relative z-10 text-[12.5px] font-medium leading-[14.5px] tracking-[-0.4px] pr-1">
                  {st.title}
                </p>
                <div className="absolute right-0 bottom-0 w-[74px] h-[74px] overflow-hidden pointer-events-none">
                  <img
                    src={st.image}
                    alt={st.title}
                    className="absolute right-[-28px] bottom-0 w-[104px] h-[74px] max-w-none object-cover"
                  />
                </div>
              </div>
            </button>
          ))}
        </div>

        {/* ОПЕРАЦИИ ПО СЧЕТАМ */}
        <div className="bg-white rounded-[20px] p-3.5 shadow-[0_2px_10px_rgba(11,92,102,0.06)]">
          <div className="flex items-start justify-between">
            <div className="flex items-start gap-2">
              <img
                src="/assets/figma/0ff68.svg"
                alt=""
                className="w-5 h-5 mt-0.5"
              />
              <div>
                <h2 className="text-[13px] font-semibold tracking-[0.3px] text-[#1a2124] uppercase">
                  ОПЕРАЦИИ ПО СЧЕТАМ
                </h2>
                <p className="text-[13px] text-[#75838a]">
                  {txSort === 'asc'
                    ? 'Сортировка: по возрастанию'
                    : txSort === 'desc'
                    ? 'Сортировка: по убыванию'
                    : 'За все время'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                setTxSort((prev) =>
                  prev === 'none' ? 'asc' : prev === 'asc' ? 'desc' : 'none'
                )
              }
              aria-label="Сортировка операций"
              className={`relative w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition ${
                txSort !== 'none' ? 'bg-[#e6f4f6]' : 'hover:bg-[#f2f6f7]'
              }`}
            >
              <img src="/assets/figma/c52a0.svg" alt="" className="w-5 h-5" />
              {txSort !== 'none' && (
                <span className="absolute -bottom-0.5 -right-0.5 text-[10px] font-bold text-[#087481] bg-white rounded-full px-1 shadow-2xs">
                  {txSort === 'asc' ? '↑' : '↓'}
                </span>
              )}
            </button>
          </div>

          {/* Segmented Control */}
          <div className="mt-3 bg-[#eef3f5] p-0.5 rounded-[10px] grid grid-cols-3">
            {(
              [
                { id: 'all', label: 'Все' },
                { id: 'in', label: 'Поступления' },
                { id: 'out', label: 'Списания' },
              ] as const
            ).map((seg) => {
              const active = txFilter === seg.id;
              return (
                <button
                  key={seg.id}
                  type="button"
                  onClick={() => setTxFilter(seg.id)}
                  className={`h-[28px] rounded-[8px] text-[12px] font-medium transition cursor-pointer ${
                    active
                      ? 'bg-white text-[#1a2124] shadow-xs'
                      : 'text-[#6c7a80]'
                  }`}
                >
                  {seg.label}
                </button>
              );
            })}
          </div>

          {/* Grouped Transactions */}
          <div className="mt-3 space-y-3">
            {groupedByDate.length === 0 ? (
              <p className="text-center text-[13px] text-[#75838a] py-6">
                Нет операций по выбранному фильтру
              </p>
            ) : (
              groupedByDate.map(([date, list]) => (
                <div key={date}>
                  <p className="text-[11px] font-medium text-[#8a989e] text-center mb-1.5">
                    {date}
                  </p>
                  <div className="divide-y divide-[#eff4f5]">
                    {list.map((tx) => {
                      const isIn = tx.direction === 'in';
                      return (
                        <button
                          key={tx.id}
                          type="button"
                          onClick={() => setActiveTx(tx)}
                          className="w-full py-2.5 text-left hover:bg-[#f8fbfb] rounded-[10px] px-1 transition cursor-pointer"
                        >
                          <div className="flex items-baseline gap-1.5">
                            <span
                              className={`text-[17px] font-semibold ${
                                isIn ? 'text-[#119a6b]' : 'text-[#1a2124]'
                              }`}
                            >
                              {isIn ? '+' : '-'} {formatMoney(tx.amount)}
                            </span>
                            <span className="text-[12px] font-medium text-[#75838a]">
                              {tx.currency}
                            </span>
                          </div>
                          <p className="text-[14px] font-medium text-[#1a2124] mt-1">
                            {tx.counterparty}
                          </p>
                          <p className="text-[12px] text-[#75838a] line-clamp-1 mt-0.5">
                            {tx.purpose}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Floating AI Chat Button (FAB) */}
      <div className="fixed bottom-[84px] left-1/2 -translate-x-1/2 w-full max-w-[420px] pointer-events-none z-30 flex justify-end px-4">
        <button
          type="button"
          onClick={onOpenAiChat}
          aria-label="Открыть ИИ-ассистента"
          className="pointer-events-auto w-[68px] h-[68px] rounded-full bg-white/90 backdrop-blur-md border border-[#087481]/20 shadow-[0_6px_20px_rgba(11,92,102,0.22)] flex items-center justify-center hover:scale-105 active:scale-95 transition cursor-pointer"
        >
          <img
            src="/assets/figma/4343f.svg"
            alt="ИИ-чат"
            className="w-[30px] h-[30px]"
          />
        </button>
      </div>

      {/* Company Switcher Modal */}
      <ModalSheet
        open={companyModalOpen}
        onClose={() => setCompanyModalOpen(false)}
        title="Выбор организации"
      >
        <div className="space-y-2">
          {companies.map((c) => {
            const selected = c.id === activeCompany.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  onSelectCompany(c);
                  setCompanyModalOpen(false);
                  onNotify(`Выбрана организация: ${c.name}`);
                }}
                className={`w-full text-left p-3.5 rounded-[14px] bg-white border transition cursor-pointer ${
                  selected ? 'border-[#087481] bg-[#eef8f9]' : 'border-transparent'
                }`}
              >
                <p className="text-[14px] font-semibold text-[#1a2124]">{c.name}</p>
                <p className="text-[12px] text-[#75838a] mt-0.5">УНП {c.unp}</p>
              </button>
            );
          })}
        </div>
      </ModalSheet>

      {/* Story Modal */}
      <ModalSheet
        open={!!activeStory}
        onClose={() => setActiveStory(null)}
        title={activeStory?.title || ''}
      >
        {activeStory && (
          <div className="space-y-3">
            <div
              style={{ background: activeStory.gradient }}
              className="rounded-[16px] p-5 text-white flex items-center justify-between"
            >
              <p className="text-[16px] font-semibold max-w-[180px]">
                {activeStory.title}
              </p>
              <img
                src={activeStory.image}
                alt=""
                className="w-24 h-20 object-contain"
              />
            </div>
            <p className="text-[14px] text-[#324046] leading-relaxed bg-white p-4 rounded-[14px]">
              {activeStory.description}
            </p>
            <button
              type="button"
              onClick={() => {
                setActiveStory(null);
                onNotify(`Переход: ${activeStory.ctaLabel}`);
              }}
              className="w-full h-[44px] rounded-[12px] bg-[#087481] text-white text-[14px] font-medium cursor-pointer"
            >
              {activeStory.ctaLabel}
            </button>
          </div>
        )}
      </ModalSheet>

      {/* Transaction Details Modal */}
      <ModalSheet
        open={!!activeTx}
        onClose={() => setActiveTx(null)}
        title="Детали операции"
        subtitle={activeTx?.date}
      >
        {activeTx && (
          <div className="bg-white rounded-[16px] p-4 space-y-3 text-[14px]">
            <div className="pb-2 border-b border-[#eff4f5]">
              <p className="text-[12px] text-[#75838a]">Сумма</p>
              <p
                className={`text-[22px] font-bold ${
                  activeTx.direction === 'in' ? 'text-[#119a6b]' : 'text-[#1a2124]'
                }`}
              >
                {activeTx.direction === 'in' ? '+' : '-'} {formatMoney(activeTx.amount)}{' '}
                {activeTx.currency}
              </p>
            </div>
            <div>
              <p className="text-[12px] text-[#75838a]">Контрагент</p>
              <p className="font-medium text-[#1a2124]">{activeTx.counterparty}</p>
            </div>
            <div>
              <p className="text-[12px] text-[#75838a]">Назначение платежа</p>
              <p className="text-[#1a2124]">{activeTx.purpose}</p>
            </div>
          </div>
        )}
      </ModalSheet>

      {/* Quick Actions Modals */}
      <ModalSheet
        open={!!quickModal}
        onClose={() => setQuickModal(null)}
        title={
          quickModal === 'cards'
            ? 'Корпоративные карты'
            : quickModal === 'requisites'
            ? 'Реквизиты счёта'
            : quickModal === 'statement'
            ? 'Выписка по счёту'
            : quickModal === 'restrictions'
            ? 'Ограничения по счёту'
            : quickModal === 'notifications'
            ? 'Уведомления'
            : 'Переписка с банком'
        }
      >
        {quickModal === 'requisites' && currentAccount && (
          <div className="bg-white rounded-[14px] p-4 space-y-2.5 text-[13px]">
            <p>
              <span className="text-[#75838a]">Получатель:</span>{' '}
              <span className="font-medium">{activeCompany.name}</span>
            </p>
            <p>
              <span className="text-[#75838a]">УНП:</span>{' '}
              <span className="font-medium">{activeCompany.unp}</span>
            </p>
            <p>
              <span className="text-[#75838a]">Счёт (IBAN):</span>{' '}
              <span className="font-medium break-all">{currentAccount.number}</span>
            </p>
            <p>
              <span className="text-[#75838a]">Банк:</span>{' '}
              <span className="font-medium">ОАО «Сбер Банк», БИК BPSBBY2X</span>
            </p>
            <button
              type="button"
              onClick={handleCopyAccount}
              className="mt-2 w-full h-[42px] rounded-[12px] bg-[#087481] text-white font-medium flex items-center justify-center gap-2 cursor-pointer"
            >
              <Copy className="w-4 h-4" /> Скопировать реквизиты
            </button>
          </div>
        )}

        {quickModal === 'restrictions' && (
          <div className="bg-white rounded-[14px] p-4 text-[14px] space-y-2">
            {currentAccount?.hasRestriction ? (
              <p className="text-[#b91c1c] font-medium">
                {currentAccount.restrictionText}
              </p>
            ) : (
              <p className="text-[#119a6b] font-medium">
                Ограничений по выбранному счёту нет.
              </p>
            )}
          </div>
        )}

        {quickModal === 'cards' && (
          <div className="bg-white rounded-[14px] p-4 space-y-2 text-[14px]">
            <p className="font-semibold">Visa Business •• 4821</p>
            <p className="text-[12px] text-[#75838a]">Активна • Лимит: 5 000 BYN / сутки</p>
          </div>
        )}

        {quickModal === 'statement' && (
          <div className="bg-white rounded-[14px] p-4 space-y-3 text-[14px]">
            <p className="text-[#4a565c]">
              Сформируйте официальную выписку в PDF или Excel за выбранный период.
            </p>
            <button
              type="button"
              onClick={() => {
                setQuickModal(null);
                onNotify('Выписка за сентябрь сформирована');
              }}
              className="w-full h-[42px] rounded-[12px] bg-[#087481] text-white font-medium cursor-pointer"
            >
              Скачать выписку (PDF)
            </button>
          </div>
        )}

        {quickModal === 'notifications' && (
          <div className="space-y-2">
            <div className="bg-white rounded-[14px] p-3.5 text-[13px]">
              <p className="font-semibold">Поступление средств</p>
              <p className="text-[#75838a] mt-0.5">+ 150,00 BYN от ОАО «ХОРОШИЙ КОНТРАГЕНТ»</p>
            </div>
            <div className="bg-white rounded-[14px] p-3.5 text-[13px]">
              <p className="font-semibold">Документы на подпись</p>
              <p className="text-[#75838a] mt-0.5">У вас {pendingDocsCount} документ(а) ожидают подписи</p>
            </div>
          </div>
        )}

        {quickModal === 'messages' && (
          <div className="bg-white rounded-[14px] p-4 space-y-3 text-[14px]">
            <p className="text-[#4a565c]">
              Входящих писем от банка: 12. Вы также можете задать любой вопрос нашему ИИ-ассистенту.
            </p>
            <button
              type="button"
              onClick={() => {
                setQuickModal(null);
                onOpenAiChat();
              }}
              className="w-full h-[42px] rounded-[12px] bg-[#087481] text-white font-medium cursor-pointer"
            >
              Открыть ИИ-чат
            </button>
          </div>
        )}
      </ModalSheet>
    </div>
  );
};
