import type {
  Account,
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
  baseUrl: import.meta.env.VITE_API_BASE_URL || '',
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL || '',
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
};

export const db: DatabaseAdapter = new LocalStorageDatabaseAdapter();

export function getAuthSession(): { isAuthenticated: boolean; login: string } {
  return readStorage(STORAGE_KEYS.auth, { isAuthenticated: false, login: '' });
}

export function setAuthSession(isAuthenticated: boolean, login = ''): void {
  writeStorage(STORAGE_KEYS.auth, { isAuthenticated, login });
}
