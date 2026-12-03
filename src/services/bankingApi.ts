import { getActivePhoneProfile } from './phoneProfile';

export interface Client {
  client_id: number;
  name: string;
  accounts: string[];
}

export interface Session {
  session_id: string;
  client_id: number;
  account_number: string;
}

export interface SessionSummary {
  session_id: string;
  client_id: number;
  account_number: string;
  title: string;
  turns_count: number;
}

export interface PaymentDraft {
  photo_details?: { route?: string; inn?: string; correspondent?: string };
  recipient_unp?: string | null;
  recipient_bic?: string | null;
  draft_id: string;
  document_id: number;
  recipient: string | null;
  recipient_account: string | null;
  amount: string | null;
  currency: 'BYN';
  purpose: string | null;
  recipient_warning?: string | null;
  known_accounts?: Array<{ account: string; label: string; unp?: string; bic?: string }>;
}

export interface RiskAssessment {
  level: 'GREEN' | 'YELLOW' | 'RED';
  warnings: string[];
  block_reason?: string | null;
}

export interface ChatReply {
  facts?: { suggest_actions?: boolean };
  status:
    | 'answer'
    | 'clarification'
    | 'confirmation_required'
    | 'error'
    | 'executed'
    | 'cancelled'
    | 'accepted';
  message: string;
  trace_id: string;
  options: { label: string; value: string }[];
  draft: PaymentDraft | null;
  assumptions: string[];
  steps: string[];
  risk_assessment?: RiskAssessment | null;
}

export interface SafetySettings {
  allow_history: boolean;
  allow_balance: boolean;
  allow_payments: boolean;
  limit_minor: number;
}

export interface AuditEvent {
  trace_id: string;
  step: string;
  status: number;
  duration_ms: number;
}

export interface Recognition {
  notice?: string;
  sources?: {value: string; line: string; x: number; y: number}[];
  text: string;
  suggested_message: string;
}

export interface SmsChallenge {
  demo_code: string;
  expires_in: number;
}

const baseUrl = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
export const voiceEnabled = import.meta.env.VITE_VOICE_ENABLED !== 'false';

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const phone = getActivePhoneProfile();
  const headers = new Headers(options?.headers);
  if (phone && !headers.has('X-Phone-ID')) headers.set('X-Phone-ID', phone.phoneId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 65000);
  let response: Response;
  try {
    response = await fetch(baseUrl + '/v1' + path, { ...options, headers, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Ответ занял слишком много времени. Проверьте историю или баланс перед повтором платёжного запроса.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const detail: unknown = data?.detail;
    throw new Error(
      typeof detail === 'string'
        ? detail
        : 'Бэкенд недоступен или вернул некорректный ответ.'
    );
  }
  return data as T;
}

function post<T>(path: string, body: object) {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function upload(path: string, file: Blob, contentType: string) {
  return request<Recognition>('/media/' + path, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: file,
  });
}

const imageTypes: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  heif: 'image/heif',
};

const audioTypes: Record<string, string> = {
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  webm: 'audio/webm',
  ogg: 'audio/ogg',
};

export const banking = {
  sessions: (client_id?: number) =>
    request<SessionSummary[]>(
      client_id !== undefined ? `/sessions?client_id=${client_id}` : '/sessions'
    ),
  history: (id: string) => request<{session: Session; turns: {question: string; answer: string}[]}>(`/sessions/${id}/history`),
  clients: () => request<Client[]>('/clients'),
  session: (client_id: number, account_number: string) =>
    post<Session>('/sessions', { client_id, account_number }),
  message: (session: string, message: string, simulate_bank_error = false) =>
    post<ChatReply>(`/sessions/${session}/messages`, {
      message,
      simulate_bank_error,
    }),
  edit: (session: string, draft: PaymentDraft, account: string, purpose: string, amount?: string) =>
    post<PaymentDraft>(`/sessions/${session}/drafts/${draft.draft_id}/edit`, {
      recipient_account: account,
      purpose,
      previous_account: draft.recipient_account || '',
      previous_purpose: draft.purpose || '',
      ...(amount !== undefined ? { amount } : {}),
    }),
  sms: (session: string, draft: string) =>
    post<SmsChallenge>(`/sessions/${session}/drafts/${draft}/sms`, { reviewed_recipient: true }),
  decide: (
    session: string,
    draft: string,
    action: 'confirm' | 'cancel',
    reviewed_recipient: boolean,
    sms_code?: string
  ) =>
    post<ChatReply>(`/sessions/${session}/drafts/${draft}/decision`, {
      action,
      reviewed_recipient,
      sms_code,
    }),
  settings: (session: string) =>
    request<SafetySettings>(`/sessions/${session}/settings`),
  saveSettings: (session: string, settings: SafetySettings) =>
    post<SafetySettings>(`/sessions/${session}/settings`, settings),
  audit: (session: string) => request<AuditEvent[]>(`/sessions/${session}/audit`),
  recognize: (file: File, session?: string, page = 1) =>
    upload(
      'recognize-requisites?page=' + page + (session ? '&session_id=' + encodeURIComponent(session) : ''),
      file,
      imageTypes[file.name.split('.').pop()?.toLowerCase() ?? ''] ?? file.type
    ),
  transcribe: (file: Blob) => {
    const rawType =
      file instanceof File
        ? audioTypes[file.name.split('.').pop()?.toLowerCase() ?? ''] ?? file.type
        : file.type.split(';')[0];
    return upload('transcribe', file, rawType || 'audio/webm');
  },
};
