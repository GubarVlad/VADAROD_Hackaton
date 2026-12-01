import React, { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { PaymentOption } from '../types/domain';
import { PAYMENT_OPTIONS } from '../data/mockSeed';

interface PaymentsScreenProps {
  onSelectPaymentOption: (option: PaymentOption) => void;
}

export const PaymentsScreen: React.FC<PaymentsScreenProps> = ({
  onSelectPaymentOption,
}) => {
  const [tab, setTab] = useState<'rub' | 'fx'>('rub');

  const groups = useMemo(() => {
    const items = PAYMENT_OPTIONS.filter((o) => o.tab === tab);
    const map = new Map<number, PaymentOption[]>();
    items.forEach((item) => {
      const list = map.get(item.group) || [];
      list.push(item);
      map.set(item.group, list);
    });
    return Array.from(map.entries());
  }, [tab]);

  return (
    <div className="min-h-full sber-page-bg pb-6">
      {/* Top App Bar */}
      <div
        className="sticky top-0 z-20 px-4 pt-4 pb-3 flex items-center justify-center"
        style={{
          background: 'linear-gradient(180deg, #dff3f4 0%, #eef5f6 100%)',
        }}
      >
        <h1 className="text-[17px] font-semibold text-[#1a2124]">Платежи</h1>
      </div>

      <div className="px-2 space-y-3">
        {/* Card 1 with Segmented Control + Group 1 */}
        {groups.map(([groupId, items], idx) => (
          <div
            key={groupId}
            className="bg-white rounded-[16px] shadow-[0_2px_8px_rgba(11,92,102,0.05)] overflow-hidden"
          >
            {idx === 0 && (
              <div className="p-3 pb-1">
                <div className="bg-[#eef3f5] p-0.5 rounded-[10px] grid grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setTab('rub')}
                    className={`h-[30px] rounded-[8px] text-[13px] font-medium transition cursor-pointer ${
                      tab === 'rub'
                        ? 'bg-white text-[#1a2124] shadow-xs'
                        : 'text-[#6c7a80]'
                    }`}
                  >
                    Рублевые
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('fx')}
                    className={`h-[30px] rounded-[8px] text-[13px] font-medium transition cursor-pointer ${
                      tab === 'fx'
                        ? 'bg-white text-[#1a2124] shadow-xs'
                        : 'text-[#6c7a80]'
                    }`}
                  >
                    Валютные
                  </button>
                </div>
              </div>
            )}

            <div className="divide-y divide-[#f1f5f7]">
              {items.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSelectPaymentOption(opt)}
                  className="w-full px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-[#f8fbfb] active:bg-[#eff6f7] transition text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-[10px] bg-[#edf6f7] flex items-center justify-center shrink-0">
                      <img src={opt.icon} alt="" className="w-5 h-5 object-contain" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium text-[#1a2124] leading-tight">
                        {opt.title}
                      </p>
                      {opt.subtitle && (
                        <p className="text-[12px] text-[#75838a] mt-0.5 truncate">
                          {opt.subtitle}
                        </p>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#a3b1b8] shrink-0" />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
