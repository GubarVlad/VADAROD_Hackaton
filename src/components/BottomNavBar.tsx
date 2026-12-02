import React from 'react';
import type { TabId } from '../types/domain';

interface BottomNavBarProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  pendingDocsCount?: number;
}

const NAV_ITEMS: Array<{
  id: TabId;
  label: string;
  activeIcon: string;
  inactiveIcon: string;
}> = [
  {
    id: 'home',
    label: 'Главная',
    activeIcon: '/assets/figma/579f8.svg',
    inactiveIcon: '/assets/figma/d4e41.svg',
  },
  {
    id: 'documents',
    label: 'Документы',
    activeIcon: '/assets/figma/d9cbb.svg',
    inactiveIcon: '/assets/figma/2868d.svg',
  },
  {
    id: 'payments',
    label: 'Создать',
    activeIcon: '/assets/figma/eed81.svg',
    inactiveIcon: '/assets/figma/20360.svg',
  },
  {
    id: 'products',
    label: 'Продукты',
    activeIcon: '/assets/figma/53fa9.svg',
    inactiveIcon: '/assets/figma/a3386.svg',
  },
  {
    id: 'info',
    label: 'Инфо',
    activeIcon: '/assets/figma/7fabb.svg',
    inactiveIcon: '/assets/figma/d3b5b.svg',
  },
];

export const BottomNavBar: React.FC<BottomNavBarProps> = ({
  activeTab,
  onSelectTab,
  pendingDocsCount = 0,
}) => {
  return (
    <nav
      aria-label="Основная навигация"
      className="fixed bottom-0 left-1/2 -translate-x-1/2 z-30 w-full max-w-[420px] bg-[#1f272a] border-t border-white/10 px-1 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_rgba(0,0,0,0.18)]"
    >
      <div className="grid grid-cols-5 h-[70px] items-center">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className="relative flex flex-col items-center justify-center gap-1 h-full active:scale-95 transition-transform cursor-pointer"
            >
              <div className="relative w-7 h-7 flex items-center justify-center">
                <img
                  src={isActive ? item.activeIcon : item.inactiveIcon}
                  alt={item.label}
                  className="w-[26px] h-[26px] object-contain"
                />
                {item.id === 'documents' && pendingDocsCount > 0 && (
                  <span className="absolute -top-1 -right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-[#ef4444] text-white text-[11px] font-semibold flex items-center justify-center leading-none">
                    {pendingDocsCount}
                  </span>
                )}
              </div>
              <span
                className={`text-[12px] leading-[15px] font-medium tracking-[-0.1px] ${
                  isActive ? 'text-[#2cc6d4]' : 'text-[#9aa6ac]'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
