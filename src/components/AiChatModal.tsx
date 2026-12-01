import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Camera,
  FileAudio,
  MessageSquareCode,
  Mic,
  Paperclip,
  Send,
  Settings2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import {
  banking,
  voiceEnabled,
  type AuditEvent,
  type ChatReply,
  type Client,
  type Session,
} from '../services/bankingApi';
import { ChatPaymentCard } from './ChatPaymentCard';

interface Props {
  open: boolean;
  onClose: () => void;
  onDataChanged?: () => void;
}

interface Message {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  reply?: ChatReply;
}

type Outcome = 'executed' | 'accepted' | 'cancelled';

const iconBtnClass =
  'w-[40px] h-[40px] rounded-full bg-[#eef6f7] text-[#087481] hover:bg-[#dff0f2] flex items-center justify-center active:scale-95 transition disabled:opacity-50 cursor-pointer shrink-0';
const chipClass =
  'px-3 py-1.5 rounded-full bg-white border border-[#087481]/25 text-[#087481] text-[12px] font-medium hover:bg-[#e1f3f5] active:scale-95 transition shadow-xs disabled:opacity-50 cursor-pointer';
const controlClass =
  'min-h-[38px] w-full rounded-[10px] border border-[#cbdfe1] bg-white px-2.5 text-[13px] text-[#1a2124] focus:outline-none focus:border-[#087481]';

const suggestedActions = [
  { label: 'Показать баланс', value: 'Покажи баланс' },
  { label: 'Последний платёж', value: 'Покажи последний платёж' },
  { label: 'Открыть черновик', value: 'Открой последний черновик' },
];

const greeting: Message = {
  id: 0,
  role: 'assistant',
  text: 'Здравствуйте! Я ИИ-ассистент СБЕР Бизнес. Могу показать баланс, найти платёж, рассчитать остаток или подготовить черновик с подтверждением по СМС.',
};

export function AiChatModal({ open, onClose, onDataChanged }: Props) {
  const [clients, setClients] = useState<Client[]>([]);
  const [client, setClient] = useState<number>();
  const [account, setAccount] = useState('');
  const [session, setSession] = useState<Session>();
  const [messages, setMessages] = useState<Message[]>([greeting]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showSetup, setShowSetup] = useState(false);
  const [showMedia, setShowMedia] = useState(false);
  const [allowHistory, setAllowHistory] = useState(true);
  const [limit, setLimit] = useState('2000.00');
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [recognized, setRecognized] = useState('');
  const [photoOffer, setPhotoOffer] = useState(false);
  const [recognitionHint, setRecognitionHint] = useState('');
  const [audit, setAudit] = useState<AuditEvent[]>();

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [signalDetected, setSignalDetected] = useState(false);

  // Camera modal state
  const [cameraOpen, setCameraOpen] = useState(false);

  // Virtual SMS state
  const [sms, setSms] = useState<{
    draftId: string;
    reviewed: boolean;
    code: string;
  }>();
  const [smsInput, setSmsInput] = useState('');

  const nextId = useRef(1);
  const locked = useRef(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const camStream = useRef<MediaStream | null>(null);
  const camVideoRef = useRef<HTMLVideoElement>(null);
  const stopMeter = useRef<(() => void) | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const isOpen = useRef(open);
  isOpen.current = open;

  function append(role: Message['role'], text: string, reply?: ChatReply) {
    const id = nextId.current++;
    setMessages((list) => [...list, { id, role, text, reply }]);
  }

  function stopCamera() {
    if (camStream.current) {
      camStream.current.getTracks().forEach((t) => t.stop());
      camStream.current = null;
    }
    setCameraOpen(false);
  }

  function stopRecording(discard: boolean) {
    stopMeter.current?.();
    stopMeter.current = null;
    const active = recorder.current;
    if (active && active.state !== 'inactive') {
      if (discard) active.onstop = null;
      active.stop();
    }
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    recorder.current = null;
    setRecording(false);
    setRecordSeconds(0);
  }

  useEffect(() => {
    if (!recording) return;
    const id = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [recording]);

  useEffect(() => {
    if (!open) {
      stopRecording(true);
      stopCamera();
      setSms(undefined);
      setShowMedia(false);
      return;
    }
    if (clients.length) return;

    let active = true;
    banking
      .clients()
      .then(async (list) => {
        if (!active) return;
        const available = list.filter((item) => item.accounts.length);
        const firstClient = available[0];
        if (!firstClient) {
          setError('В тестовом банке нет доступных счетов.');
          return;
        }
        const firstAcc = firstClient.accounts[0];
        try {
          const next = await banking.session(firstClient.client_id, firstAcc);
          const saved = await banking.settings(next.session_id);
          if (!active) return;
          setSession(next);
          setAllowHistory(saved.allow_history);
          setLimit((saved.limit_minor / 100).toFixed(2));
        } catch (err) {
          if (active) {
            setError(err instanceof Error ? err.message : 'Не удалось подключить сессию.');
            setShowSetup(true);
          }
        } finally {
          if (active) {
            setClient(firstClient.client_id);
            setAccount(firstAcc);
            setClients(available);
          }
        }
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });

    return () => {
      active = false;
    };
  }, [open, clients.length]);

  useEffect(() => {
    if (open) bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy, open]);

  if (!open) return null;

  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Запрос не выполнен.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function connect() {
    if (client === undefined || !account) return;
    void run(async () => {
      const next = await banking.session(client, account);
      const saved = await banking.settings(next.session_id);
      setSession(next);
      setAllowHistory(saved.allow_history);
      setLimit((saved.limit_minor / 100).toFixed(2));
      setMessages([greeting]);
      setOutcomes({});
      setPhotoOffer(false);
      setRecognized('');
      setRecognitionHint('');
      setInput('');
      setAudit(undefined);
      setSms(undefined);
      setShowSetup(false);
    });
  }

  function send(text: string, label = text, simulateError = false) {
    const trimmed = text.trim();
    if (!trimmed || !session || recording) return;
    void run(async () => {
      append('user', label);
      setInput('');
      const reply = await banking.message(
        session.session_id,
        trimmed,
        simulateError
      );
      setPhotoOffer(false);
      setRecognitionHint('');
      if (reply.draft) onDataChanged?.();
      append('assistant', reply.message, reply);
    });
  }

  function decide(
    draftId: string,
    action: 'confirm' | 'cancel',
    reviewed: boolean,
    code?: string
  ) {
    if (!session) return;
    void run(async () => {
      if (action === 'confirm' && !code) {
        const challenge = await banking.sms(session.session_id, draftId);
        setSmsInput('');
        setSms({ draftId, reviewed, code: challenge.demo_code });
        return;
      }
      const reply = await banking.decide(
        session.session_id,
        draftId,
        action,
        reviewed,
        code
      );
      setSms(undefined);
      append('assistant', reply.message, reply);
      const status = reply.status;
      if (status === 'executed' || status === 'accepted' || status === 'cancelled') {
        setOutcomes((current) => ({ ...current, [draftId]: status }));
        if (status !== 'cancelled') {
          onDataChanged?.();
        }
      }
    });
  }

  function saveSettings(event: FormEvent) {
    event.preventDefault();
    if (!session) return;
    const amount = limit.trim().replace(',', '.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
      setError('Укажите положительный лимит в BYN с точностью до копейки.');
      return;
    }
    void run(async () => {
      const saved = await banking.saveSettings(session.session_id, {
        allow_history: allowHistory,
        limit_minor: Math.round(Number(amount) * 100),
      });
      setLimit((saved.limit_minor / 100).toFixed(2));
      append(
        'assistant',
        `История ${saved.allow_history ? 'разрешена' : 'отключена'}. Лимит ${(
          saved.limit_minor / 100
        ).toFixed(2)} BYN.`
      );
    });
  }

  function extract(kind: 'photo' | 'voice', file: Blob) {
    void run(async () => {
      setShowMedia(true);
      setPhotoOffer(false);
      setRecognized('');
      setRecognitionHint('');
      const reply =
        kind === 'photo' && file instanceof File
          ? await banking.recognize(file, session?.session_id)
          : await banking.transcribe(file);
      setRecognized(reply.text);
      if (kind === 'voice') {
        setInput(reply.suggested_message || reply.text);
        setRecognitionHint('Проверьте расшифровку и отправьте сообщение.');
      } else if (reply.text.trim()) {
        setInput(reply.suggested_message || reply.text.slice(0, 1450));
        setPhotoOffer(true);
        setRecognitionHint('Создать черновик перевода по этим реквизитам? Проверьте получателя, сумму и назначение в поле сообщения.');
      }
    });
  }

  function startRecording() {
    setShowMedia(false);
    setSignalDetected(false);
    setRecordSeconds(0);

    void run(async () => {
      if (
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === 'undefined'
      ) {
        throw new Error('Микрофон недоступен. Выберите аудиофайл через скрепку.');
      }
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!isOpen.current) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = media;
      try {
        const active = new MediaRecorder(media);
        let monitored = false;
        let audibleFrames = 0;
        // Use the recorder's stream for metering so only one service captures the microphone.
        if (typeof AudioContext !== 'undefined') {
          const context = new AudioContext();
          const analyser = context.createAnalyser();
          context.createMediaStreamSource(media).connect(analyser);
          const samples = new Float32Array(analyser.fftSize);
          void context.resume().catch(() => {});
          const timer = window.setInterval(() => {
            if (context.state !== 'running') return;
            monitored = true;
            analyser.getFloatTimeDomainData(samples);
            const power = samples.reduce((sum, v) => sum + v * v, 0) / samples.length;
            if (power > 0.000001 && ++audibleFrames === 2) setSignalDetected(true);
          }, 50);
          stopMeter.current = () => { clearInterval(timer); void context.close().catch(() => {}); };
        }
        const chunks: Blob[] = [];
        active.ondataavailable = (event) => {
          if (event.data.size) chunks.push(event.data);
        };
        active.onstop = () => {
          if (!isOpen.current) return;
          if (!chunks.length || (monitored && audibleFrames < 2)) {
            setError('В записи не слышно голоса. Проверьте выбранный микрофон и повторите запись.');
          } else {
            extract('voice', new Blob(chunks, { type: active.mimeType }));
          }
        };
        recorder.current = active;
        active.start();
        setRecording(true);
      } catch (e) {
        stopRecording(true);
        throw e;
      }
    });
  }

  async function openLiveCamera() {
    setShowMedia(false);
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
        camStream.current = s;
        setCameraOpen(true);
        setTimeout(() => {
          if (camVideoRef.current) camVideoRef.current.srcObject = s;
        }, 60);
        return;
      } catch {
        // fallback to file input
      }
    }
    setShowMedia(true);
  }

  function capturePhoto() {
    const video = camVideoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          if (blob) {
            const file = new File([blob], 'photo.jpg', { type: 'image/jpeg' });
            extract('photo', file);
          }
        },
        'image/jpeg',
        0.9
      );
    }
    stopCamera();
  }

  const mm = String(Math.floor(recordSeconds / 60)).padStart(2, '0');
  const ss = String(recordSeconds % 60).padStart(2, '0');

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Закрыть модальное окно"
        onClick={onClose}
        className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="ИИ-Ассистент"
        className="relative flex h-[94dvh] w-full max-w-[420px] flex-col overflow-hidden rounded-t-[24px] bg-[#eef6f7] shadow-2xl animate-sheet-up"
      >
        {/* Figma Teal Header */}
        <header
          className="relative flex shrink-0 items-center gap-3 overflow-hidden px-4 py-3.5 text-white"
          style={{
            background:
              'linear-gradient(155deg, #07505a 0%, #096b77 55%, #0d8594 100%)',
          }}
        >
          <img
            src="/assets/figma/f7b41.svg"
            alt=""
            className="pointer-events-none absolute -right-16 -top-20 w-[260px] opacity-30"
          />
          <div className="relative w-10 h-10 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center border border-white/25 shrink-0">
            <img
              src="/assets/figma/4343f.svg"
              alt=""
              className="w-6 h-6 brightness-0 invert"
            />
          </div>
          <div className="relative flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-[16px] font-semibold leading-tight">
                ИИ-Ассистент
              </h2>
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-white/20 text-[10px] font-medium">
                <Sparkles className="w-2.5 h-2.5" /> AI
              </span>
            </div>
            <p className="text-[12px] text-white/85 flex items-center gap-1.5 mt-0.5 truncate">
              <span className="w-1.5 h-1.5 rounded-full bg-[#34d399] shrink-0" />
              {session
                ? `Счёт •• ${session.account_number.slice(-4)}`
                : 'Подключение к БД...'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Счёт и безопасность"
            aria-expanded={showSetup}
            onClick={() => {
              setShowSetup(!showSetup);
              if (!showSetup) thread.current?.scrollTo({ top: 0 });
            }}
            className="relative grid size-9 place-items-center rounded-full bg-white/15 hover:bg-white/25 transition cursor-pointer"
          >
            <Settings2 size={18} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть чат"
            className="relative grid size-9 place-items-center rounded-full bg-white/15 hover:bg-white/25 transition cursor-pointer"
          >
            <X size={18} />
          </button>
        </header>

        {/* Thread */}
        <div ref={thread} className="flex-1 overflow-y-auto px-3.5 py-3 no-scrollbar">
          {showSetup && (
            <section
              aria-label="Настройки тестового счёта"
              className="mb-3 space-y-2.5 rounded-[16px] border border-[#d6e7ea] bg-white p-3.5 shadow-xs animate-fade-in"
            >
              <label className="block text-[12px] font-medium text-[#546269]">
                Клиент (SQLite БД)
                <select
                  className={`${controlClass} mt-1`}
                  disabled={busy}
                  value={client ?? ''}
                  onChange={(event) => {
                    const selected = clients.find(
                      (item) => item.client_id === Number(event.target.value)
                    );
                    setClient(selected?.client_id);
                    setAccount(selected?.accounts[0] ?? '');
                  }}
                >
                  {clients.map((item) => (
                    <option key={item.client_id} value={item.client_id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-[12px] font-medium text-[#546269]">
                Счёт
                <select
                  className={`${controlClass} mt-1`}
                  disabled={busy}
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                >
                  {clients
                    .find((item) => item.client_id === client)
                    ?.accounts.map((number) => (
                      <option key={number}>{number}</option>
                    ))}
                </select>
              </label>
              <button
                type="button"
                className={chipClass}
                disabled={busy || recording || !account}
                onClick={connect}
              >
                {session ? 'Переключить счёт' : 'Начать чат'}
              </button>

              {session && (
                <form
                  onSubmit={saveSettings}
                  className="space-y-2 border-t border-[#e5f0f2] pt-2.5"
                >
                  <label className="flex items-center gap-2 text-[13px] text-[#1a2124] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowHistory}
                      onChange={(e) => setAllowHistory(e.target.checked)}
                      className="accent-[#087481]"
                    />
                    Разрешить чтение истории
                  </label>
                  <label className="block text-[12px] font-medium text-[#546269]">
                    Лимит платежа, BYN
                    <input
                      className={`${controlClass} mt-1`}
                      inputMode="decimal"
                      value={limit}
                      onChange={(e) => setLimit(e.target.value)}
                    />
                  </label>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <button type="submit" className={chipClass} disabled={busy}>
                      Сохранить настройки
                    </button>
                    <button
                      type="button"
                      className={chipClass}
                      disabled={busy}
                      onClick={() =>
                        void run(async () =>
                          setAudit(await banking.audit(session.session_id))
                        )
                      }
                    >
                      Журнал API
                    </button>
                    <button
                      type="button"
                      className={chipClass}
                      disabled={busy}
                      onClick={() =>
                        send('Покажи баланс', 'Проверить ошибку банка', true)
                      }
                    >
                      Тест HTTP 500
                    </button>
                  </div>
                </form>
              )}

              {audit && (
                <ol
                  className="max-h-36 overflow-auto rounded-[10px] bg-[#f4f8f9] p-2 text-[11px] text-[#546269] space-y-1"
                  aria-label="Журнал API"
                >
                  {audit.map((event, index) => (
                    <li key={index}>
                      {event.step} · <span className="font-semibold">{event.status}</span> ·{' '}
                      {event.duration_ms} мс
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}

          {session && messages.length === 1 && (
            <div className="mb-3 flex flex-wrap gap-1.5">
              <button
                type="button"
                className={chipClass}
                disabled={busy}
                onClick={() => send('Покажи баланс')}
              >
                Баланс счёта
              </button>
              <button
                type="button"
                className={chipClass}
                disabled={busy}
                onClick={() =>
                  send(
                    session.client_id === 101
                      ? 'Повтори последний платёж ООО Альфа Демо'
                      : 'Повтори последний платёж ООО Альфа'
                  )
                }
              >
                Повторить ООО Альфа
              </button>
              <button
                type="button"
                className={chipClass}
                disabled={busy}
                onClick={() =>
                  send('Хватит ли денег, если снова оплатить ООО Альфа?')
                }
              >
                Прогноз остатка
              </button>
            </div>
          )}

          <div className="space-y-3" aria-live="polite">
            {messages.map((message) => {
              const reply = message.reply;
              const options = message.id === greeting.id || reply?.facts?.suggest_actions
                ? suggestedActions : reply?.options;
              const isUser = message.role === 'user';
              return (
                <div
                  key={message.id}
                  className={`flex flex-col ${
                    isUser ? 'items-end' : 'items-start'
                  } animate-fade-in`}
                >
                  <div
                    className={`max-w-[92%] whitespace-pre-wrap break-words rounded-[16px] px-3.5 py-2.5 text-[14px] leading-[20px] ${
                      isUser
                        ? 'rounded-tr-[4px] bg-[#087481] text-white shadow-sm'
                        : 'rounded-tl-[4px] bg-white text-[#1a2124] shadow-[0_2px_8px_rgba(11,92,102,0.08)]'
                    }`}
                  >
                    {message.text}
                    {reply?.assumptions.length ? (
                      <p className="mt-1.5 text-[12px] text-[#546269] bg-[#f4f8f9] rounded-[8px] px-2 py-1">
                        {reply.assumptions.join(' ')}
                      </p>
                    ) : null}
                    {reply?.steps.length ? (
                      <details className="mt-1.5 text-[12px] text-[#546269]">
                        <summary className="cursor-pointer font-medium text-[#087481]">
                          Шаги агента
                        </summary>
                        <ol className="list-inside list-decimal mt-1 space-y-0.5">
                          {reply.steps.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                        <p className="break-all text-[10px] text-[#8c9aa0] mt-1">
                          Trace: {reply.trace_id}
                        </p>
                      </details>
                    ) : null}
                  </div>

                  {options?.length ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {options.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          className={chipClass}
                          disabled={busy || !session || recording}
                          onClick={() => send(option.value, option.label)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {reply?.draft && (
                    <ChatPaymentCard
                      draft={reply.draft}
                      busy={busy}
                      outcome={outcomes[reply.draft.draft_id]}
                      onSave={async (account, purpose) => {
                        if (!session || !reply.draft) throw new Error('Откройте чат заново.');
                        const updated = await banking.edit(session.session_id, reply.draft, account, purpose);
                        setMessages(list => list.map(item => item.reply?.draft?.draft_id === updated.draft_id && item.reply
                          ? { ...item, reply: { ...item.reply, draft: updated } } : item));
                        onDataChanged?.();
                      }}
                      onDecision={(action, reviewed) =>
                        decide(reply.draft!.draft_id, action, reviewed)
                      }
                    />
                  )}
                </div>
              );
            })}

            {busy && (
              <div className="flex items-start" role="status">
                <div className="bg-white px-4 py-3 rounded-[16px] rounded-tl-[4px] shadow-xs flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#087481]/50 animate-bounce [animation-delay:-0.2s]" />
                  <span className="w-2 h-2 rounded-full bg-[#087481]/50 animate-bounce [animation-delay:-0.1s]" />
                  <span className="w-2 h-2 rounded-full bg-[#087481]/50 animate-bounce" />
                </div>
              </div>
            )}
            <div ref={bottom} />
          </div>
        </div>

        {error && !sms && (
          <p
            role="alert"
            className="shrink-0 bg-[#fff0e9] px-4 py-2 text-[13px] text-[#873a25] border-t border-[#f5c6b3]"
          >
            {error}
          </p>
        )}

        {/* Media Attachment Tray */}
        {showMedia && (
          <section
            aria-label="Вложения"
            className="shrink-0 space-y-2 border-t border-[#d6e7ea] bg-white px-3 py-2.5 animate-fade-in"
          >
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openLiveCamera}
                disabled={busy || recording}
                className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#eef6f7] hover:bg-[#e0eff1] px-2.5 py-2 text-[12px] font-medium text-[#075a65] cursor-pointer"
              >
                <Camera className="size-4" />
                Сделать фото
              </button>

              <label className="relative inline-flex items-center gap-1.5 rounded-[10px] bg-[#eef6f7] hover:bg-[#e0eff1] px-2.5 py-2 text-[12px] font-medium text-[#075a65] cursor-pointer">
                <Camera className="size-4" />
                Фото реквизитов
                <input
                  type="file"
                  aria-label="Фото реквизитов"
                  className="absolute inset-0 w-full opacity-0 cursor-pointer"
                  disabled={busy || recording}
                  accept="image/jpeg,image/png,image/heic,image/heif,.heic,.heif"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) extract('photo', file);
                  }}
                />
              </label>

              {voiceEnabled && (
                <label className="relative inline-flex items-center gap-1.5 rounded-[10px] bg-[#eef6f7] hover:bg-[#e0eff1] px-2.5 py-2 text-[12px] font-medium text-[#075a65] cursor-pointer">
                  <FileAudio className="size-4" />
                  Аудиофайл
                  <input
                    type="file"
                    aria-label="Аудиофайл"
                    className="absolute inset-0 w-full opacity-0 cursor-pointer"
                    disabled={busy || recording}
                    accept="audio/*,.m4a,.mp4"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) extract('voice', file);
                    }}
                  />
                </label>
              )}

              <button
                type="button"
                onClick={() => setShowMedia(false)}
                className="ml-auto text-[12px] font-medium text-[#75838a] hover:text-[#1a2124] cursor-pointer"
              >
                Скрыть
              </button>
            </div>

            {recognitionHint && (
              <p className="text-[12px] text-[#087481]">{recognitionHint}</p>
            )}
            {photoOffer && (
              <button type="button" disabled={busy || recording || !session || !input.trim()}
                className="rounded-[10px] bg-[#075a65] px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
                onClick={() => send(('Создай черновик перевода. ' + input.trim()).slice(0, 1500))}>
                Создать черновик по реквизитам
              </button>
            )}
            {recognized && (
              <details
                open
                className="max-h-24 overflow-auto rounded-[10px] bg-[#f4f8f9] p-2 text-[12px] text-[#546269]"
              >
                <summary className="cursor-pointer font-medium">
                  Распознанный текст
                </summary>
                <p className="whitespace-pre-wrap break-words mt-1">{recognized}</p>
              </details>
            )}
          </section>
        )}

        {/* Bottom Input / Animated Voice Bar */}
        {recording ? (
          <div className="bg-white border-t border-[#e1ecee] px-3 py-2.5 pb-[max(12px,env(safe-area-inset-bottom))] flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => stopRecording(true)}
              aria-label="Отменить запись"
              className="w-[40px] h-[40px] rounded-full bg-[#fee2e2] text-[#ef4444] flex items-center justify-center active:scale-95 transition cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex-1 h-[42px] px-3.5 rounded-full bg-[#eef6f7] border border-[#087481]/25 flex items-center justify-between gap-2 overflow-hidden">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full bg-[#ef4444] animate-pulse shrink-0" />
                <span className="text-[13px] font-semibold text-[#1a2124] tabular-nums shrink-0">
                  {mm}:{ss}
                </span>
                <span className="text-[12px] text-[#546269] truncate">
                  {signalDetected ? 'Есть звук' : 'Говорите…'}
                </span>
              </div>

              <div className="flex items-center gap-[3px] h-5 shrink-0">
                {[0, 120, 240, 80, 200, 40, 160].map((delay, i) => (
                  <span
                    key={i}
                    style={{ animationDelay: `${delay}ms` }}
                    className="w-[3px] h-4 rounded-full bg-[#087481] animate-voice-wave origin-center"
                  />
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => stopRecording(false)}
              aria-label="Завершить запись"
              className="relative w-[42px] h-[42px] rounded-full bg-[#087481] text-white flex items-center justify-center active:scale-95 transition cursor-pointer shrink-0"
            >
              <span className="absolute inset-0 rounded-full bg-[#087481]/40 animate-ping" />
              <Square className="w-3.5 h-3.5 fill-white relative z-10" />
            </button>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
            className="flex shrink-0 items-center gap-1.5 border-t border-[#d6e7ea] bg-white px-2.5 pt-2.5 pb-[max(12px,env(safe-area-inset-bottom))]"
          >
            <button
              type="button"
              disabled={!session || busy}
              aria-label="Прикрепить файл или фото"
              onClick={() => setShowMedia(!showMedia)}
              className={iconBtnClass}
            >
              <Paperclip size={18} />
            </button>

            <input
              aria-label="Сообщение"
              placeholder="Спросите ИИ-ассистента…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={!session}
              maxLength={1500}
              className="min-w-0 flex-1 h-[42px] rounded-full bg-[#eef6f7] px-3.5 text-[14px] text-[#1a2124] placeholder:text-[#7f8e94] focus:outline-none focus:ring-2 focus:ring-[#087481]/30"
            />

            {voiceEnabled && (
              <button
                type="button"
                disabled={!session || busy}
                aria-label="Голосовой ввод"
                onClick={startRecording}
                className={iconBtnClass}
              >
                <Mic size={18} />
              </button>
            )}

            <button
              type="submit"
              aria-label="Отправить"
              disabled={!session || !input.trim() || busy}
              className="grid w-[42px] h-[42px] shrink-0 place-items-center rounded-full bg-[#087481] text-white disabled:opacity-50 active:scale-95 transition cursor-pointer"
            >
              <Send size={17} />
            </button>
          </form>
        )}

        {/* Live Camera Overlay */}
        {cameraOpen && (
          <div className="absolute inset-0 z-30 bg-black flex flex-col justify-between">
            <div className="p-4 flex items-center justify-between text-white">
              <span className="text-[15px] font-medium">Фото реквизитов</span>
              <button
                type="button"
                onClick={stopCamera}
                className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 flex items-center justify-center overflow-hidden">
              <video
                ref={camVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-6 flex items-center justify-center bg-black/70">
              <button
                type="button"
                onClick={capturePhoto}
                aria-label="Снять фото"
                className="w-16 h-16 rounded-full border-4 border-white bg-[#087481] active:scale-95 transition cursor-pointer"
              />
            </div>
          </div>
        )}

        {/* Virtual SMS Confirmation Modal (backed by FastAPI /sms & /decision) */}
        {sms && (
          <div className="absolute inset-0 z-20 flex items-end justify-center bg-black/50 backdrop-blur-[2px]">
            {/* Virtual SMS Push Notification */}
            <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[80] w-[calc(100%-24px)] max-w-[396px] bg-[#1f272a]/95 backdrop-blur-md text-white rounded-[18px] p-3.5 shadow-2xl border border-white/15 animate-fade-in">
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2.5">
                  <div className="w-9 h-9 rounded-[10px] bg-[#087481] flex items-center justify-center shrink-0 mt-0.5">
                    <MessageSquareCode className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-semibold">SBER BIZ</span>
                      <span className="text-[10px] text-white/60">
                        Виртуальное СМС • сейчас
                      </span>
                    </div>
                    <p className="text-[13px] text-white/95 mt-0.5">
                      Код подтверждения:{' '}
                      <strong className="text-[#2cc6d4] tracking-wider">
                        {sms.code}
                      </strong>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSmsInput(sms.code);
                    decide(sms.draftId, 'confirm', sms.reviewed, sms.code);
                  }}
                  className="px-3 py-1 rounded-full bg-[#087481] hover:bg-[#098897] text-white text-[12px] font-medium active:scale-95 transition cursor-pointer shrink-0"
                >
                  Вставить
                </button>
              </div>
            </div>

            <form
              role="dialog"
              aria-modal="true"
              aria-label="Подтверждение по СМС"
              className="w-full space-y-3 rounded-t-[24px] bg-white p-5 pb-[max(24px,env(safe-area-inset-bottom))] text-[#1a2124] animate-sheet-up"
              onSubmit={(event) => {
                event.preventDefault();
                if (smsInput.length === 4) {
                  decide(sms.draftId, 'confirm', sms.reviewed, smsInput);
                }
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[17px] font-semibold">Подтверждение по СМС</h3>
                <button
                  type="button"
                  aria-label="Закрыть подтверждение"
                  disabled={busy}
                  onClick={() => {
                    setSms(undefined);
                    setError('');
                  }}
                  className={iconBtnClass}
                >
                  <X size={18} />
                </button>
              </div>
              <p className="rounded-[12px] bg-[#e3f4f3] p-3 text-[13px] text-[#075a65]">
                Тестовое СМС от сервера: <strong className="tracking-wider">{sms.code}</strong>
              </p>
              <label className="block text-[13px] font-medium text-[#546269]">
                Код из СМС
                <input
                  autoFocus
                  className={`${controlClass} mt-1 text-center text-[20px] font-bold tracking-[0.35em]`}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={4}
                  value={smsInput}
                  onChange={(event) =>
                    setSmsInput(event.target.value.replace(/\D/g, '').slice(0, 4))
                  }
                />
              </label>
              {error && (
                <p role="alert" className="text-[13px] text-[#873a25]">
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={busy || smsInput.length !== 4}
                className="min-h-[46px] w-full rounded-[12px] bg-[#087481] px-3 text-[15px] font-semibold text-white disabled:opacity-50 active:scale-[0.99] transition cursor-pointer"
              >
                Подтвердить код
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
