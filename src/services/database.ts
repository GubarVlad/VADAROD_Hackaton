import type {
  Account,
  BankInfoPayload,
  ChatMessage,
  Company,
  CurrencyRate,
  DocumentItem,
  DocumentStatus,
  NewPaymentPayload,
  Transaction,
} from '../types/domain';
import {
  INITIAL_ACCOUNTS,
  INITIAL_CHAT_MESSAGES,
  INITIAL_COMPANIES,
  INITIAL_CURRENCY_RATES,
  INITIAL_DOCUMENTS,
  INITIAL_TRANSACTIONS,
} from '../data/mockSeed';

/**
 * Абстракция слоя данных (Repository / Adapter pattern).
 * Сейчас использует localStorage + seed-данные, чтобы приложение работало
 * автономно в PWA-режиме. Для подключения реальной БД (PostgreSQL / Supabase /
 * Firebase / REST API) достаточно реализовать интерфейс DatabaseAdapter
 * и подменить activeAdapter.
 */
export interface DatabaseAdapter {
  getCompanies(): Promise<Company[]>;
  getAccounts(companyId?: string): Promise<Account[]>;
  getTransactions(accountId?: string): Promise<Transaction[]>;
  getDocuments(status?: DocumentStatus | 'Все'): Promise<DocumentItem[]>;
  toggleDocumentFavorite(docId: string): Promise<DocumentItem[]>;
  signPendingDocuments(): Promise<DocumentItem[]>;
  signDocument(docId: string): Promise<DocumentItem[]>;
  updateDocument(
    docId: string,
    payload: NewPaymentPayload & { status: 'Черновик' | 'На подпись' }
  ): Promise<DocumentItem[]>;
  getInfoData(): Promise<BankInfoPayload | null>;
  createPayment(payload: NewPaymentPayload): Promise<{
    document: DocumentItem;
    transaction: Transaction;
    accounts: Account[];
  }>;
  getChatHistory(): Promise<ChatMessage[]>;
  saveChatHistory(messages: ChatMessage[]): Promise<void>;
  clearChatHistory(): Promise<ChatMessage[]>;
  getCurrencyRates(): Promise<CurrencyRate[]>;
  resetDemoData(): Promise<void>;
}

const STORAGE_KEYS = {
  companies: 'sber_biz_companies_v1',
  accounts: 'sber_biz_accounts_v1',
  transactions: 'sber_biz_transactions_v1',
  documents: 'sber_biz_documents_v1',
  chat: 'sber_biz_chat_v1',
  auth: 'sber_biz_auth_v1',
} as const;

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors in private mode
  }
}

class LocalStorageDatabaseAdapter implements DatabaseAdapter {
  async getCompanies(): Promise<Company[]> {
    return readStorage(STORAGE_KEYS.companies, INITIAL_COMPANIES);
  }

  async getAccounts(companyId?: string): Promise<Account[]> {
    const all = readStorage(STORAGE_KEYS.accounts, INITIAL_ACCOUNTS);
    return companyId ? all.filter((a) => a.companyId === companyId) : all;
  }

  async getTransactions(accountId?: string): Promise<Transaction[]> {
    const all = readStorage(STORAGE_KEYS.transactions, INITIAL_TRANSACTIONS);
    return accountId ? all.filter((t) => t.accountId === accountId) : all;
  }

  async getDocuments(status?: DocumentStatus | 'Все'): Promise<DocumentItem[]> {
    const all = readStorage(STORAGE_KEYS.documents, INITIAL_DOCUMENTS);
    if (!status || status === 'Все') return all;
    return all.filter((d) => d.status === status);
  }

  async toggleDocumentFavorite(docId: string): Promise<DocumentItem[]> {
    const all = readStorage(STORAGE_KEYS.documents, INITIAL_DOCUMENTS);
    const updated = all.map((d) =>
      d.id === docId ? { ...d, isFavorite: !d.isFavorite } : d
    );
    writeStorage(STORAGE_KEYS.documents, updated);
    return updated;
  }

  async signPendingDocuments(): Promise<DocumentItem[]> {
    const all = readStorage(STORAGE_KEYS.documents, INITIAL_DOCUMENTS);
    const updated = all.map((d) =>
      d.status === 'На подпись' ? { ...d, status: 'Подписан' as DocumentStatus } : d
    );
    writeStorage(STORAGE_KEYS.documents, updated);
    return updated;
  }

  async signDocument(docId: string): Promise<DocumentItem[]> {
    const all = readStorage(STORAGE_KEYS.documents, INITIAL_DOCUMENTS);
    const updated = all.map((d) =>
      d.id === docId ? { ...d, status: 'Исполнен' as DocumentStatus } : d
    );
    writeStorage(STORAGE_KEYS.documents, updated);
    return updated;
  }

  async updateDocument(
    docId: string,
    payload: NewPaymentPayload & { status: 'Черновик' | 'На подпись' }
  ): Promise<DocumentItem[]> {
    const all = readStorage(STORAGE_KEYS.documents, INITIAL_DOCUMENTS);
    const updated = all.map((d) =>
      d.id === docId
        ? {
            ...d,
            status: payload.status,
            amount: payload.amount,
            customerName: payload.recipientName,
            fromAccount: payload.fromAccountId,
            recipientAccount: payload.recipientAccount,
            recipientUnp: payload.recipientUnp,
            purpose: payload.purpose,
          }
        : d
    );
    writeStorage(STORAGE_KEYS.documents, updated);
    return updated;
  }

  async getInfoData(): Promise<BankInfoPayload | null> {
    return null;
  }

  async createPayment(payload: NewPaymentPayload) {
    const today = new Date();
    const dd = String(today.getDate()).padStart(2, '0');
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const yyyy = today.getFullYear();
    const dateStr = `${dd}.${mm}.${yyyy}`;

    const accounts = readStorage(STORAGE_KEYS.accounts, INITIAL_ACCOUNTS);
    const updatedAccounts = accounts.map((acc) =>
      acc.id === payload.fromAccountId
        ? { ...acc, balance: Math.max(0, Number((acc.balance - payload.amount).toFixed(2))) }
        : acc
    );
    writeStorage(STORAGE_KEYS.accounts, updatedAccounts);

    const newDoc: DocumentItem = {
      id: `doc_${Date.now()}`,
      date: dateStr,
      status: 'В обработке',
      amount: payload.amount,
      currency: payload.currency,
      docType: payload.kindTitle,
      customerName: `${payload.recipientName}${payload.recipientAccount ? ` (${payload.recipientAccount})` : ''}`,
      isFavorite: false,
    };
    const docs = readStorage(STORAGE_KEYS.documents, INITIAL_DOCUMENTS);
    writeStorage(STORAGE_KEYS.documents, [newDoc, ...docs]);

    const newTx: Transaction = {
      id: `tx_${Date.now()}`,
      accountId: payload.fromAccountId,
      date: dateStr,
      direction: 'out',
      amount: payload.amount,
      currency: payload.currency,
      counterparty: payload.recipientName,
      purpose: payload.purpose || payload.kindTitle,
    };
    const txs = readStorage(STORAGE_KEYS.transactions, INITIAL_TRANSACTIONS);
    writeStorage(STORAGE_KEYS.transactions, [newTx, ...txs]);

    return {
      document: newDoc,
      transaction: newTx,
      accounts: updatedAccounts,
    };
  }

  async getChatHistory(): Promise<ChatMessage[]> {
    return readStorage(STORAGE_KEYS.chat, INITIAL_CHAT_MESSAGES);
  }

  async saveChatHistory(messages: ChatMessage[]): Promise<void> {
    writeStorage(STORAGE_KEYS.chat, messages);
  }

  async clearChatHistory(): Promise<ChatMessage[]> {
    writeStorage(STORAGE_KEYS.chat, INITIAL_CHAT_MESSAGES);
    return INITIAL_CHAT_MESSAGES;
  }

  async getCurrencyRates(): Promise<CurrencyRate[]> {
    return INITIAL_CURRENCY_RATES;
  }

  async resetDemoData(): Promise<void> {
    Object.values(STORAGE_KEYS).forEach((k) => localStorage.removeItem(k));
  }
}

/**
 * Заготовка REST/API клиента для быстрого подключения бэкенда.
 * Задайте VITE_API_BASE_URL в .env, чтобы переключить адаптер на сервер.
 */
export const API_CONFIG = {
  baseUrl: (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, ''),
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL || '',
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
};

interface DashboardPayload {
  companies: Company[];
  accounts: Account[];
  documents: DocumentItem[];
  transactions: Transaction[];
}

class SqliteApiDatabaseAdapter implements DatabaseAdapter {
  private fallback = new LocalStorageDatabaseAdapter();
  private activeClientId: string = '';

  private async fetchDashboard(clientId?: string): Promise<DashboardPayload> {
    const target = clientId || this.activeClientId;
    const qs = target ? `?client_id=${encodeURIComponent(target)}` : '';
    const res = await fetch(`${API_CONFIG.baseUrl}/v1/dashboard${qs}`);
    if (!res.ok) throw new Error('Backend unavailable');
    return (await res.json()) as DashboardPayload;
  }

  async getCompanies(): Promise<Company[]> {
    try {
      const data = await this.fetchDashboard();
      if (data.companies.length) {
        if (!data.companies.some((c) => c.id === this.activeClientId)) {
          this.activeClientId = data.companies[0].id;
        }
        return data.companies;
      }
    } catch {
      // fallback
    }
    return this.fallback.getCompanies();
  }

  async getAccounts(companyId?: string): Promise<Account[]> {
    if (companyId) this.activeClientId = companyId;
    try {
      const data = await this.fetchDashboard(companyId || this.activeClientId);
      if (!this.activeClientId && data.companies.length) {
        this.activeClientId = data.companies[0].id;
      }
      return data.accounts;
    } catch {
      return this.fallback.getAccounts(companyId);
    }
  }

  async getTransactions(accountId?: string): Promise<Transaction[]> {
    try {
      const data = await this.fetchDashboard(this.activeClientId);
      return accountId
        ? data.transactions.filter((t) => t.accountId === accountId)
        : data.transactions;
    } catch {
      return this.fallback.getTransactions(accountId);
    }
  }

  async getDocuments(status?: DocumentStatus | 'Все'): Promise<DocumentItem[]> {
    try {
      const data = await this.fetchDashboard(this.activeClientId);
      if (!status || status === 'Все') return data.documents;
      return data.documents.filter((d) => d.status === status);
    } catch {
      return this.fallback.getDocuments(status);
    }
  }

  async toggleDocumentFavorite(docId: string): Promise<DocumentItem[]> {
    try {
      await fetch(
        `${API_CONFIG.baseUrl}/v1/documents/${this.activeClientId}/${docId}/favorite`,
        { method: 'POST' }
      );
      return await this.getDocuments();
    } catch {
      return this.fallback.toggleDocumentFavorite(docId);
    }
  }

  async signPendingDocuments(): Promise<DocumentItem[]> {
    try {
      const res = await fetch(
        `${API_CONFIG.baseUrl}/v1/documents/${this.activeClientId}/sign-pending`,
        { method: 'POST' }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.detail || 'Ошибка подписания документов');
      }
      return await this.getDocuments();
    } catch (e) {
      if (e instanceof Error && e.message !== 'Failed to fetch') throw e;
      return this.fallback.signPendingDocuments();
    }
  }

  async signDocument(docId: string): Promise<DocumentItem[]> {
    try {
      const res = await fetch(
        `${API_CONFIG.baseUrl}/v1/documents/${this.activeClientId}/${docId}/sign`,
        { method: 'POST' }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.detail || 'Ошибка подписания документа');
      }
      return await this.getDocuments();
    } catch (e) {
      if (e instanceof Error && e.message !== 'Failed to fetch') throw e;
      return this.fallback.signDocument(docId);
    }
  }

  async updateDocument(
    docId: string,
    payload: NewPaymentPayload & { status: 'Черновик' | 'На подпись' }
  ): Promise<DocumentItem[]> {
    try {
      const res = await fetch(
        `${API_CONFIG.baseUrl}/v1/documents/${this.activeClientId}/${docId}/update`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from_account: payload.fromAccountId,
            recipient_name: payload.recipientName,
            recipient_account: payload.recipientAccount,
            recipient_unp: payload.recipientUnp,
            amount: payload.amount,
            purpose: payload.purpose,
            status: payload.status,
          }),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.detail || 'Ошибка обновления документа');
      }
      return await this.getDocuments();
    } catch (e) {
      if (e instanceof Error && e.message !== 'Failed to fetch') throw e;
      return this.fallback.updateDocument(docId, payload);
    }
  }

  async getInfoData(): Promise<BankInfoPayload | null> {
    try {
      const qs = this.activeClientId ? `?client_id=${encodeURIComponent(this.activeClientId)}` : '';
      const res = await fetch(`${API_CONFIG.baseUrl}/v1/info${qs}`);
      if (!res.ok) return null;
      return (await res.json()) as BankInfoPayload;
    } catch {
      return null;
    }
  }

  async createPayment(payload: NewPaymentPayload) {
    try {
      const res = await fetch(`${API_CONFIG.baseUrl}/v1/payments/direct`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: Number(this.activeClientId || '101'),
          from_account: payload.fromAccountId,
          recipient_name: payload.recipientName,
          recipient_account: payload.recipientAccount,
          recipient_unp: payload.recipientUnp,
          amount: payload.amount,
          currency: payload.currency,
          purpose: payload.purpose,
          mode: payload.mode || 'execute',
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.detail || 'Ошибка создания платежа');
      }
      const dash = await this.fetchDashboard(this.activeClientId);
      return {
        document: dash.documents[0],
        transaction: dash.transactions[0],
        accounts: dash.accounts,
      };
    } catch (e) {
      if (e instanceof Error && e.message !== 'Failed to fetch') {
        throw e;
      }
      return this.fallback.createPayment(payload);
    }
  }

  getChatHistory() {
    return this.fallback.getChatHistory();
  }
  saveChatHistory(messages: ChatMessage[]) {
    return this.fallback.saveChatHistory(messages);
  }
  clearChatHistory() {
    return this.fallback.clearChatHistory();
  }
  getCurrencyRates() {
    return this.fallback.getCurrencyRates();
  }
  resetDemoData() {
    return this.fallback.resetDemoData();
  }
}

export const db: DatabaseAdapter = new SqliteApiDatabaseAdapter();

export function getAuthSession(): { isAuthenticated: boolean; login: string } {
  return readStorage(STORAGE_KEYS.auth, { isAuthenticated: false, login: '' });
}

export function setAuthSession(isAuthenticated: boolean, login = ''): void {
  writeStorage(STORAGE_KEYS.auth, { isAuthenticated, login });
}
