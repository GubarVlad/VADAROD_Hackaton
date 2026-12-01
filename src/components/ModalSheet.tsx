import React from 'react';
import { X } from 'lucide-react';

interface ModalSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

export const ModalSheet: React.FC<ModalSheetProps> = ({
  open,
  onClose,
  title,
  subtitle,
  children,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div className="relative w-full max-w-[420px] max-h-[88vh] bg-[#f4f8f9] rounded-t-[24px] sm:rounded-[24px] shadow-2xl overflow-hidden flex flex-col animate-sheet-up">
        <div className="w-10 h-1 bg-[#cbd5d9] rounded-full mx-auto mt-2.5 sm:hidden" />
        <div className="flex items-start justify-between px-5 pt-4 pb-3 bg-white border-b border-[#e5edf0]">
          <div>
            <h3 className="text-[17px] font-semibold text-[#1a2124] leading-tight">
              {title}
            </h3>
            {subtitle && (
              <p className="text-[12px] text-[#75838a] mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="w-8 h-8 rounded-full bg-[#eef4f6] flex items-center justify-center text-[#546269] hover:bg-[#e1ecef] active:scale-95 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto no-scrollbar space-y-3">
          {children}
        </div>
      </div>
    </div>
  );
};
