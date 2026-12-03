import React, { useCallback, useEffect, useState } from 'react';
import type {
  Account,
  Company,
  CurrencyCode,
  CurrencyRate,
  DocumentItem,
  NewPaymentPayload,
  PaymentOption,
  TabId,
  Transaction,
} from './types/domain';
import { db, getAuthSession, setAuthSession } from './services/database';
import { getActivePhoneProfile } from './services/phoneProfile';
import { BottomNavBar } from './components/BottomNavBar';
import { AiChatModal } from './components/AiChatModal';
import { OnboardingModal, isOnboardingHidden } from './components/OnboardingModal';
import { PaymentFormModal } from './components/PaymentFormModal';
import { SmsSignModal } from './components/SmsSignModal';
import { LoginScreen } from './screens/LoginScreen';
import { HomeScreen } from './screens/HomeScreen';
import { DocumentsScreen } from './screens/DocumentsScreen';
import { PaymentsScreen } from './screens/PaymentsScreen';
import { ProductsScreen } from './screens/ProductsScreen';
import { InfoScreen } from './screens/InfoScreen';

export function App() {
  const phoneProfile = getActivePhoneProfile();
  const [isAuthenticated, setIsAuthenticated] = useState(
    () => Boolean(phoneProfile) || getAuthSession().isAuthenticated
  );
  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [companies, setCompanies] = useState<Company[]>([]);
  const [activeCompany, setActiveCompany] = useState<Company | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [rates, setRates] = useState<CurrencyRate[]>([]);

  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);

  const handleOpenAiChat = useCallback(() => {
    setAiChatOpen(true);
    if (!isOnboardingHidden()) {
      setOnboardingOpen(true);
    }
  }, []);
  const [paymentModal, setPaymentModal] = useState<{
    open: boolean;
    title: string;
    currency: CurrencyCode;
    editingDoc?: DocumentItem | null;
  }>({ open: false, title: 'Платёж внутри РБ', currency: 'BYN', editingDoc: null });

  const [smsSignState, setSmsSignState] = useState<{
    open: boolean;
    title: string;
    description: string;
    onConfirm: () => Promise<void>;
  }>({
    open: false,
    title: '',
    description: '',
    onConfirm: async () => {},
  });

  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const loadData = useCallback(async (companyId?: string) => {
    const [compList, accList, txList, docList, rateList] = await Promise.all([
      db.getCompanies(),
      db.getAccounts(companyId),
      db.getTransactions(),
      db.getDocuments(),
      db.getCurrencyRates(),
    ]);
    setCompanies(compList);
    setActiveCompany((prev) => {
      if (companyId) {
        return compList.find((c) => c.id === companyId) || compList[0] || null;
      }
      return prev || compList[0] || null;
    });
    setAccounts(accList);
    setSelectedAccountId((prev) =>
      accList.some((a) => a.id === prev) ? prev : accList[0]?.id || ''
    );
    setTransactions(txList);
    setDocuments(docList);
    setRates(rateList);
  }, []);

  const handleSelectCompany = useCallback(
    (c: Company) => {
      setActiveCompany(c);
      void loadData(c.id);
    },
    [loadData]
  );

  useEffect(() => {
    loadData(phoneProfile?.clientId);
  }, [loadData, phoneProfile?.clientId]);

  const handleLogin = (login: string) => {
    setAuthSession(true, login);
    setIsAuthenticated(true);
    setActiveTab('home');
    notify('Добро пожаловать в СБЕР Бизнес');
  };

  const handleLogout = () => {
    setAuthSession(false, '');
    setIsAuthenticated(false);
    notify('Вы вышли из аккаунта');
  };

  const handleToggleFavorite = async (docId: string) => {
    const updated = await db.toggleDocumentFavorite(docId);
    setDocuments(updated);
  };

  const handleSignPendingDocs = async () => {
    const count = documents.filter((d) => d.status === 'На подпись').length;
    if (count === 0) return;
    setSmsSignState({
      open: true,
      title: 'Подписание по СМС',
      description: `Подтвердите подписание документов (${count} шт.) одноразовым СМС-кодом.`,
      onConfirm: async () => {
        const updated = await db.signPendingDocuments();
        setDocuments(updated);
        await loadData(activeCompany?.id);
        notify('Документы успешно подписаны по СМС');
      },
    });
  };

  const handleSignDocument = async (doc: DocumentItem) => {
    setSmsSignState({
      open: true,
      title: 'Подписание по СМС',
      description: `Документ №${doc.id} для ${doc.customerName} на сумму ${doc.amount.toLocaleString('ru-RU')} ${doc.currency}`,
      onConfirm: async () => {
        await db.signDocument(doc.id);
        await loadData(activeCompany?.id);
        notify(`Документ №${doc.id} подписан по СМС и исполнен`);
      },
    });
  };

  const handleSendToSign = async (doc: DocumentItem) => {
    await db.updateDocument(doc.id, {
      kindTitle: doc.docType,
      fromAccountId: doc.fromAccount || accounts[0]?.id || '',
      recipientName: doc.customerName,
      recipientAccount: doc.recipientAccount || '',
      recipientUnp: doc.recipientUnp || '',
      amount: doc.amount,
      currency: doc.currency,
      purpose: doc.purpose || 'Оплата по договору',
      status: 'На подпись',
    });
    await loadData(activeCompany?.id);
    notify(`Документ №${doc.id} отправлен на подпись`);
  };

  const handleEditDocument = (doc: DocumentItem) => {
    setPaymentModal({
      open: true,
      title: doc.docType,
      currency: doc.currency,
      editingDoc: doc,
    });
  };

  const handleSubmitPayment = async (payload: NewPaymentPayload, editingDocId?: string) => {
    const mode = payload.mode || 'execute';
    if (mode === 'draft' || mode === 'sign_later') {
      const targetStatus = mode === 'sign_later' ? 'На подпись' : 'Черновик';
      if (editingDocId) {
        await db.updateDocument(editingDocId, { ...payload, status: targetStatus });
        await loadData(activeCompany?.id);
        notify(
          mode === 'sign_later'
            ? `Документ №${editingDocId} обновлён и отправлен на подпись`
            : `Черновик №${editingDocId} сохранён`
        );
      } else {
        await db.createPayment(payload);
        await loadData(activeCompany?.id);
        notify(
          mode === 'sign_later'
            ? 'Документ сохранён со статусом «На подпись»'
            : 'Черновик сохранён в разделе «Документы»'
        );
      }
      return;
    }

    setSmsSignState({
      open: true,
      title: 'Подтверждение платежа',
      description: `${payload.kindTitle} для ${payload.recipientName} на сумму ${payload.amount.toLocaleString('ru-RU')} ${payload.currency}`,
      onConfirm: async () => {
        if (editingDocId) {
          await db.updateDocument(editingDocId, { ...payload, status: 'На подпись' });
          await db.signDocument(editingDocId);
        } else {
          await db.createPayment(payload);
        }
        await loadData(activeCompany?.id);
        notify(
          `Платёж на ${payload.amount.toLocaleString('ru-RU')} ${payload.currency} подписан по СМС и отправлен`
        );
      },
    });
  };

  const handleSelectPaymentOption = (opt: PaymentOption) => {
    setPaymentModal({
      open: true,
      title: opt.title,
      currency: opt.defaultCurrency,
      editingDoc: null,
    });
  };

  const handleResetDemo = async () => {
    await db.resetDemoData();
    await loadData();
    notify('Демо-данные восстановлены');
  };

  const pendingDocsCount = documents.filter((d) => d.status === 'На подпись').length;

  return (
    <div className="min-h-dvh bg-[#0e1517] flex justify-center">
      <div className="w-full max-w-[420px] min-h-dvh bg-[#f2f6f7] flex flex-col relative shadow-[0_0_50px_rgba(0,0,0,0.45)] overflow-x-hidden">
        {/* Toast Notification */}
        {toast && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] max-w-[360px] w-[calc(100%-32px)] bg-[#1f272a] text-white text-[13px] font-medium px-4 py-2.5 rounded-[14px] shadow-xl border border-white/10 text-center animate-fade-in">
            {toast}
          </div>
        )}

        {!isAuthenticated ? (
          <LoginScreen onLogin={handleLogin} rates={rates} onNotify={notify} />
        ) : (
          <>
            <main className="flex-1 pb-[72px]">
              {activeTab === 'home' && activeCompany && (
                <HomeScreen
                  companies={companies}
                  activeCompany={activeCompany}
                  onSelectCompany={handleSelectCompany}
                  accounts={accounts}
                  selectedAccountId={selectedAccountId}
                  onSelectAccountId={setSelectedAccountId}
                  transactions={transactions}
                  documents={documents}
                  onNavigateTab={setActiveTab}
                  onOpenAiChat={handleOpenAiChat}
                  onNotify={notify}
                />
              )}

              {activeTab === 'documents' && (
                <DocumentsScreen
                  documents={documents}
                  onToggleFavorite={handleToggleFavorite}
                  onSignAllPending={handleSignPendingDocs}
                  onSignDocument={handleSignDocument}
                  onSendToSign={handleSendToSign}
                  onEditDocument={handleEditDocument}
                  onNotify={notify}
                />
              )}

              {activeTab === 'payments' && (
                <PaymentsScreen onSelectPaymentOption={handleSelectPaymentOption} />
              )}

              {activeTab === 'products' && <ProductsScreen onNotify={notify} />}

              {activeTab === 'info' && activeCompany && (
                <InfoScreen
                  companies={companies}
                  activeCompany={activeCompany}
                  onSelectCompany={handleSelectCompany}
                  rates={rates}
                  onOpenAiChat={handleOpenAiChat}
                  onLogout={handleLogout}
                  onResetDemo={handleResetDemo}
                  onNotify={notify}
                />
              )}
            </main>

            <BottomNavBar
              activeTab={activeTab}
              onSelectTab={setActiveTab}
              pendingDocsCount={pendingDocsCount}
            />

            <AiChatModal
              open={aiChatOpen}
              onClose={() => setAiChatOpen(false)}
              onDataChanged={() => void loadData(activeCompany?.id)}
              activeClientId={activeCompany ? Number(activeCompany.id) : undefined}
              activeAccountNumber={(accounts.find((a) => a.id === selectedAccountId) || accounts[0])?.number.replace(/\s+/g, '')}
            />

            <OnboardingModal
              open={onboardingOpen}
              onClose={() => setOnboardingOpen(false)}
            />

            <PaymentFormModal
              open={paymentModal.open}
              onClose={() => setPaymentModal((p) => ({ ...p, open: false, editingDoc: null }))}
              kindTitle={paymentModal.title}
              defaultCurrency={paymentModal.currency}
              accounts={accounts}
              initialDoc={paymentModal.editingDoc}
              onSubmitPayment={handleSubmitPayment}
            />

            <SmsSignModal
              open={smsSignState.open}
              title={smsSignState.title}
              description={smsSignState.description}
              onClose={() => setSmsSignState((s) => ({ ...s, open: false }))}
              onConfirm={smsSignState.onConfirm}
            />
          </>
        )}
      </div>
    </div>
  );
}

export default App;
