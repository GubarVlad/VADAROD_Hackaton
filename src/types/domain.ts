export type CurrencyCode = 'BYN' | 'RUB' | 'USD' | 'EUR';

export type DocumentStatus =
  | 'Исполнен'
  | 'На подпись'
  | 'Подписан'
  | 'В обработке'
  | 'Отклонен'
  | 'Черновик';

export type TabId = 'home' | 'documents' | 'payments' | 'products' | 'info';

export interface Company {
  id: string;
  name: string;
  shortName: string;
  unp: string;
  legalAddress: string;
  avatarUrl?: string;
}

export interface Account {
  id: string;
  companyId: string;
  type: string;
  description: string;
  number: string;
  balance: number;
  currency: CurrencyCode;
  hasRestriction?: boolean;
  restrictionText?: string;
}

export interface Transaction {
  id: string;
  accountId: string;
  date: string; // DD.MM.YYYY
  direction: 'in' | 'out';
  amount: number;
  currency: CurrencyCode;
  counterparty: string;
  purpose: string;
}

export interface DocumentItem {
  id: string;
  date: string; // DD.MM.YYYY
  status: DocumentStatus;
  substatus?: string;
  amount: number;
  currency: CurrencyCode;
  docType: string;
  customerName: string;
  isFavorite?: boolean;
  fromAccount?: string;
  recipientAccount?: string;
  recipientUnp?: string;
  purpose?: string;
}

export interface StoryBanner {
  id: string;
  title: string;
  gradient: string;
  borderColor?: string;
  image: string;
  description: string;
  ctaLabel: string;
}

export interface PaymentOption {
  id: string;
  tab: 'rub' | 'fx';
  group: number;
  title: string;
  subtitle?: string;
  icon: string;
  defaultCurrency: CurrencyCode;
}

export interface ProductCardItem {
  id: string;
  section: 'finances' | 'service' | 'business';
  title: string;
  subtitle?: string;
  badge?: 'Хит' | 'Новое';
  image: string;
  details: string;
}

export interface ChatAction {
  id: string;
  label: string;
  type: 'navigate' | 'create_payment' | 'sign_docs' | 'prompt';
  payload?: string;
}

export interface ChatAttachment {
  id: string;
  name: string;
  type: 'image' | 'file';
  sizeLabel: string;
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  attachments?: ChatAttachment[];
  actions?: ChatAction[];
}

export interface CurrencyRate {
  code: CurrencyCode;
  name: string;
  buy: number;
  sell: number;
  nbrb: number;
}

export interface NewPaymentPayload {
  kindTitle: string;
  fromAccountId: string;
  recipientName: string;
  recipientAccount: string;
  recipientUnp: string;
  amount: number;
  currency: CurrencyCode;
  purpose: string;
  mode?: 'execute' | 'sign_later' | 'draft';
}

export interface BankInfoPayload {
  notifications: Array<{ id: string; title: string; detail: string; enabled: boolean }>;
  security: { auth_method: string; ai_guardrails: string; session_timeout: string };
  bank_mail: Array<{ id: string; date: string; subject: string; status: string }>;
  templates: Array<{ id: string; title: string; desc: string }>;
  branches: Array<{ name: string; address: string; hours: string }>;
  news: Array<{ date: string; title: string; summary: string }>;
  bank_req: { name: string; bic: string; unp: string; corr_account: string };
  bank_day: { current_date: string; rko_hours: string; instant_payments: string };
  privacy: string;
  db_stats?: { client_id: number; accounts_count: number; documents_count: number };
}
