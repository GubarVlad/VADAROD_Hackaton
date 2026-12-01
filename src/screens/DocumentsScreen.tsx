import React, { useMemo, useState } from 'react';
import { Star } from 'lucide-react';
import type { DocumentItem, DocumentStatus } from '../types/domain';
import { ModalSheet } from '../components/ModalSheet';

interface DocumentsScreenProps {
  documents: DocumentItem[];
  onToggleFavorite: (docId: string) => void;
  onSignAllPending: () => Promise<void>;
  onSignDocument: (doc: DocumentItem) => Promise<void>;
  onSendToSign: (doc: DocumentItem) => Promise<void>;
  onEditDocument: (doc: DocumentItem) => void;
  onNotify: (msg: string) => void;
}

const STATUS_CHIPS: Array<DocumentStatus | 'Все'> = [
  'Все',
  'Исполнен',
  'На подпись',
  'Подписан',
  'В обработке',
  'Отклонен',
  'Черновик',
];

const STATUS_DOT_COLOR: Record<DocumentStatus, string> = {
  Исполнен: '#10b981',
  'На подпись': '#3b82f6',
  Подписан: '#f59e0b',
  'В обработке': '#8b5cf6',
  Отклонен: '#ef4444',
  Черновик: '#94a3b8',
};

function formatMoney(val: number): string {
  return val.toLocaleString('ru-RU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const DocumentsScreen: React.FC<DocumentsScreenProps> = ({
  documents,
  onToggleFavorite,
  onSignAllPending,
  onSignDocument,
  onSendToSign,
  onEditDocument,
  onNotify,
}) => {
  const [selectedStatus, setSelectedStatus] = useState<DocumentStatus | 'Все'>('Все');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [activeDoc, setActiveDoc] = useState<DocumentItem | null>(null);

  const filtered = useMemo(() => {
    return documents.filter((d) => {
      if (selectedStatus !== 'Все' && d.status !== selectedStatus) return false;
      if (onlyFavorites && !d.isFavorite) return false;
      return true;
    });
  }, [documents, selectedStatus, onlyFavorites]);

  const grouped = useMemo(() => {
    const map = new Map<string, DocumentItem[]>();
    filtered.forEach((doc) => {
      const list = map.get(doc.date) || [];
      list.push(doc);
      map.set(doc.date, list);
    });
    return Array.from(map.entries());
  }, [filtered]);

  const pendingCount = documents.filter((d) => d.status === 'На подпись').length;

  return (
    <div className="min-h-full sber-page-bg pb-6">
      {/* Top App Bar */}
      <div
        className="sticky top-0 z-20 px-4 pt-4 pb-3 flex items-center justify-between"
        style={{
          background: 'linear-gradient(180deg, #dff3f4 0%, #eef5f6 100%)',
        }}
      >
        <div className="w-8" />
        <h1 className="text-[17px] font-semibold text-[#1a2124]">
          Статусы документов
        </h1>
        <button
          type="button"
          onClick={() => {
            setOnlyFavorites((v) => !v);
            onNotify(
              !onlyFavorites ? 'Показаны только избранные документы' : 'Показаны все документы'
            );
          }}
          aria-label="Фильтр избранных"
          className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
            onlyFavorites ? 'bg-[#087481]/15' : 'hover:bg-black/5'
          }`}
        >
          <img src="/assets/figma/fc29b.svg" alt="Фильтр" className="w-5 h-5" />
        </button>
      </div>

      {/* Status Chips */}
      <div className="px-3 pb-3 flex gap-2 overflow-x-auto no-scrollbar">
        {STATUS_CHIPS.map((chip) => {
          const active = selectedStatus === chip;
          return (
            <button
              key={chip}
              type="button"
              onClick={() => setSelectedStatus(chip)}
              className={`shrink-0 h-[32px] px-3.5 rounded-full text-[13px] font-medium transition cursor-pointer ${
                active
                  ? 'bg-[#1f272a] text-white shadow-xs'
                  : 'bg-white text-[#1a2124] hover:bg-white/80'
              }`}
            >
              {chip}
            </button>
          );
        })}
      </div>

      {/* Sign All Banner if pending exist */}
      {pendingCount > 0 && (
        <div className="px-3 mb-3">
          <button
            type="button"
            onClick={onSignAllPending}
            className="w-full py-2.5 px-4 rounded-[14px] bg-[#087481] text-white text-[13px] font-medium flex items-center justify-between shadow-sm active:scale-[0.99] transition cursor-pointer"
          >
            <span>Документов на подпись: {pendingCount}</span>
            <span className="underline">Подписать все</span>
          </button>
        </div>
      )}

      {/* Document Groups */}
      <div className="px-2 space-y-3">
        {grouped.length === 0 ? (
          <div className="bg-white rounded-[16px] p-8 text-center text-[14px] text-[#75838a]">
            Документы не найдены
          </div>
        ) : (
          grouped.map(([date, list]) => (
            <div key={date} className="space-y-2">
              <div className="flex justify-center">
                <span className="px-3 py-0.5 rounded-full bg-white text-[11px] font-medium text-[#5e6c73] shadow-2xs">
                  {date}
                </span>
              </div>

              {list.map((doc) => (
                <div
                  key={doc.id}
                  onClick={() => setActiveDoc(doc)}
                  className="bg-white rounded-[16px] px-3.5 py-3 shadow-[0_2px_8px_rgba(11,92,102,0.05)] active:scale-[0.99] transition cursor-pointer relative"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: STATUS_DOT_COLOR[doc.status] }}
                      />
                      <span className="text-[12px] font-medium text-[#546269]">
                        {doc.status}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {doc.substatus && (
                        <span className="text-[11px] text-[#8a989e]">
                          {doc.substatus}
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label="В избранное"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(doc.id);
                        }}
                        className="p-1 -mr-1 cursor-pointer"
                      >
                        {doc.isFavorite ? (
                          <img
                            src="/assets/figma/52d03.svg"
                            alt=""
                            className="w-5 h-5"
                          />
                        ) : (
                          <Star className="w-4 h-4 text-[#cbd5d9]" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="pl-4 mt-1">
                    <p className="text-[16px] font-semibold text-[#1a2124]">
                      {formatMoney(doc.amount)}{' '}
                      <span className="text-[12px] font-normal text-[#75838a]">
                        {doc.currency}
                      </span>
                    </p>
                    <p className="text-[12px] text-[#75838a] mt-0.5">{doc.docType}</p>
                    <p className="text-[12px] text-[#3a464c] mt-0.5 truncate">
                      {doc.customerName}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ))
        )}
      </div>

      {/* Document Details Sheet */}
      <ModalSheet
        open={!!activeDoc}
        onClose={() => setActiveDoc(null)}
        title={activeDoc?.docType || 'Документ'}
        subtitle={`${activeDoc?.status || ''} • ${activeDoc?.date || ''}`}
      >
        {activeDoc && (
          <div className="bg-white rounded-[14px] p-4 space-y-3 text-[14px]">
            <div>
              <p className="text-[12px] text-[#75838a]">Сумма документа</p>
              <p className="text-[20px] font-bold text-[#1a2124]">
                {formatMoney(activeDoc.amount)} {activeDoc.currency}
              </p>
            </div>
            <div>
              <p className="text-[12px] text-[#75838a]">Контрагент / Счёт</p>
              <p className="text-[#1a2124] font-medium">{activeDoc.customerName}</p>
              {activeDoc.recipientAccount && (
                <p className="text-[12px] text-[#546269] mt-0.5">{activeDoc.recipientAccount}</p>
              )}
              {activeDoc.purpose && (
                <p className="text-[12px] text-[#546269] mt-1">{activeDoc.purpose}</p>
              )}
            </div>
            {(activeDoc.status === 'На подпись' || activeDoc.status === 'Черновик') && (
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={async () => {
                    const doc = activeDoc;
                    setActiveDoc(null);
                    await onSignDocument(doc);
                  }}
                  className="w-full h-[44px] rounded-[12px] bg-[#087481] hover:bg-[#06636e] text-white font-medium cursor-pointer"
                >
                  Подписать по СМС
                </button>
                <div className={activeDoc.status === 'Черновик' ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1'}>
                  <button
                    type="button"
                    onClick={() => {
                      const doc = activeDoc;
                      setActiveDoc(null);
                      onEditDocument(doc);
                    }}
                    className="h-[40px] rounded-[12px] bg-[#eef6f7] hover:bg-[#dfeff1] text-[#075a65] text-[13px] font-semibold cursor-pointer"
                  >
                    Редактировать
                  </button>
                  {activeDoc.status === 'Черновик' && (
                    <button
                      type="button"
                      onClick={async () => {
                        const doc = activeDoc;
                        setActiveDoc(null);
                        await onSendToSign(doc);
                      }}
                      className="h-[40px] rounded-[12px] bg-white border border-[#d6e7ea] hover:bg-[#f6fbfb] text-[#1a2124] text-[13px] font-medium cursor-pointer"
                    >
                      На подпись
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </ModalSheet>
    </div>
  );
};
