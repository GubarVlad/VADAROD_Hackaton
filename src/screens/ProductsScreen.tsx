import React, { useState } from 'react';
import type { ProductCardItem } from '../types/domain';
import { PRODUCT_ITEMS } from '../data/mockSeed';
import { ModalSheet } from '../components/ModalSheet';

interface ProductsScreenProps {
  onNotify: (msg: string) => void;
}

export const ProductsScreen: React.FC<ProductsScreenProps> = ({ onNotify }) => {
  const [activeProduct, setActiveProduct] = useState<ProductCardItem | null>(null);

  const finances = PRODUCT_ITEMS.filter((p) => p.section === 'finances');
  const service = PRODUCT_ITEMS.filter((p) => p.section === 'service');
  const business = PRODUCT_ITEMS.filter((p) => p.section === 'business');

  return (
    <div className="min-h-full sber-page-bg pb-6">
      {/* Top App Bar */}
      <div
        className="sticky top-0 z-20 px-4 pt-4 pb-3 flex items-center justify-center"
        style={{
          background: 'linear-gradient(180deg, #dff3f4 0%, #eef5f6 100%)',
        }}
      >
        <h1 className="text-[17px] font-semibold text-[#1a2124]">
          Продукты и сервисы
        </h1>
      </div>

      <div className="px-2 space-y-3">
        {/* ФИНАНСЫ */}
        <section className="bg-white rounded-[18px] p-3 shadow-[0_2px_8px_rgba(11,92,102,0.05)]">
          <div className="flex items-center gap-2 mb-3">
            <img src="/assets/figma/f2152.svg" alt="" className="w-4 h-4" />
            <h2 className="text-[11px] font-semibold tracking-[0.4px] text-[#5e6c73] uppercase">
              ФИНАНСЫ
            </h2>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {finances.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveProduct(item)}
                className="relative h-[86px] rounded-[14px] bg-[#edf6f7] hover:bg-[#e3f1f3] active:scale-[0.98] transition p-3 text-left overflow-hidden cursor-pointer"
              >
                <p className="relative z-10 text-[13px] font-medium text-[#1a2124] leading-tight max-w-[100px]">
                  {item.title}
                </p>
                <img
                  src={item.image}
                  alt={item.title}
                  className="absolute right-1 bottom-0 w-[64px] h-[58px] object-contain pointer-events-none"
                />
              </button>
            ))}
          </div>
        </section>

        {/* ОБСЛУЖИВАНИЕ */}
        <section className="bg-white rounded-[18px] p-3 shadow-[0_2px_8px_rgba(11,92,102,0.05)]">
          <div className="flex items-center gap-2 mb-3">
            <img src="/assets/figma/19319.svg" alt="" className="w-4 h-4" />
            <h2 className="text-[11px] font-semibold tracking-[0.4px] text-[#5e6c73] uppercase">
              ОБСЛУЖИВАНИЕ
            </h2>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {service.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveProduct(item)}
                className="relative h-[96px] rounded-[14px] bg-[#edf6f7] hover:bg-[#e3f1f3] active:scale-[0.98] transition p-2.5 text-left overflow-hidden cursor-pointer"
              >
                <p className="relative z-10 text-[12px] font-medium text-[#1a2124] leading-tight max-w-[74px]">
                  {item.title}
                </p>
                <img
                  src={item.image}
                  alt={item.title}
                  className="absolute right-0 bottom-0 w-[54px] h-[54px] object-contain pointer-events-none"
                />
              </button>
            ))}
          </div>
        </section>

        {/* СЕРВИСЫ ДЛЯ БИЗНЕСА */}
        <section className="px-1 pt-1">
          <div className="flex items-center gap-2 mb-3 px-2">
            <img src="/assets/figma/414ef.svg" alt="" className="w-4 h-4" />
            <h2 className="text-[11px] font-semibold tracking-[0.4px] text-[#5e6c73] uppercase">
              СЕРВИСЫ ДЛЯ БИЗНЕСА
            </h2>
          </div>
          <div className="space-y-3.5 pt-1">
            {business.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveProduct(item)}
                className="relative w-full rounded-[16px] bg-white hover:bg-[#f9fcfd] active:scale-[0.99] transition p-3 flex items-center gap-3 text-left cursor-pointer shadow-[0_2px_10px_rgba(11,92,102,0.06)]"
              >
                {item.badge && (
                  <span
                    className={`absolute -top-2 right-3 px-2.5 py-0.5 rounded-full text-[11px] font-semibold text-white shadow-xs ${
                      item.badge === 'Хит' ? 'bg-[#f59e0b]' : 'bg-[#087481]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
                <div className="w-[60px] h-[60px] rounded-[12px] bg-white flex items-center justify-center shrink-0 overflow-hidden shadow-2xs">
                  <img
                    src={item.image}
                    alt={item.title}
                    className="w-[54px] h-[54px] object-contain"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-semibold text-[#1a2124] leading-tight">
                    {item.title}
                  </p>
                  {item.subtitle && (
                    <p className="text-[12px] text-[#75838a] mt-1 leading-snug">
                      {item.subtitle}
                    </p>
                  )}
                </div>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Product Modal */}
      <ModalSheet
        open={!!activeProduct}
        onClose={() => setActiveProduct(null)}
        title={activeProduct?.title || ''}
        subtitle={activeProduct?.subtitle}
      >
        {activeProduct && (
          <div className="space-y-3.5 pt-1">
            <div className="bg-white rounded-[16px] p-4 flex items-center gap-4">
              <img
                src={activeProduct.image}
                alt={activeProduct.title}
                className="w-16 h-16 object-contain shrink-0"
              />
              <p className="text-[14px] text-[#324046] leading-relaxed">
                {activeProduct.details}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const name = activeProduct.title;
                setActiveProduct(null);
                onNotify(`Заявка на «${name}» отправлена менеджеру`);
              }}
              className="w-full h-[44px] rounded-[12px] bg-[#087481] text-white text-[14px] font-medium cursor-pointer"
            >
              Подключить / Оставить заявку
            </button>
          </div>
        )}
      </ModalSheet>
    </div>
  );
};
