import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Camera,
  FileText,
  History,
  Mic,
  Paperclip,
  Plus,
  Send,
  Settings2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { SmsSignModal } from './SmsSignModal';
import {
  banking,
  voiceEnabled,
  type AuditEvent,
  type ChatReply,
  type Client,
  type Session,
  type SessionSummary,
} from '../services/bankingApi';
import { ChatPaymentCard } from './ChatPaymentCard';
import { NewDraftForm } from './NewDraftForm';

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
  const [showHistory, setShowHistory] = useState(false);
  const [pastSessions, setPastSessions] = useState<SessionSummary[]>([]);
  const [pdfFile, setPdfFile] = useState<File>();
  const [pdfPage, setPdfPage] = useState(1);
  const [showMedia, setShowMedia] = useState(false);
  const [allowHistory, setAllowHistory] = useState(true);
  const [allowBalance, setAllowBalance] = useState(true);
  const [allowPayments, setAllowPayments] = useState(true);
  const [onboardingDone, setOnboardingDone] = useState(true);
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
  const [camZoom, setCamZoom] = useState(1);
  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number; key: number } | null>(null);

  // Virtual SMS state
  const [sms, setSms] = useState<{
    draftId: string;
    reviewed: boolean;
    code: string;
  }>();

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
      setShowHistory(false);
      setSession(undefined);
      return;
    }
    if (session) return;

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
          setMessages([greeting]);
          setOutcomes({});
          setPhotoOffer(false);
          setRecognized('');
          setRecognitionHint('');
          setAudit(undefined);
          setSession(next);
          setAllowHistory(saved.allow_history);
          setAllowBalance(saved.allow_balance ?? true);
          setAllowPayments(saved.allow_payments ?? true);
          setLimit((saved.limit_minor / 100).toFixed(2));
          const onboarded = localStorage.getItem(`ai-access-configured:${firstClient.client_id}:${firstAcc}`) === '1';
          setOnboardingDone(onboarded);
        } catch (err) {
          if (active) {
            setError(err instanceof Error ? err.message : 'Не удалось подключить сессию.');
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
  }, [open, session]);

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
      localStorage.setItem(`bank-chat:${client}:${account}`, next.session_id);
      const saved = await banking.settings(next.session_id);
      setSession(next);
      setAllowHistory(saved.allow_history);
      setAllowBalance(saved.allow_balance ?? true);
      setAllowPayments(saved.allow_payments ?? true);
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

  function saveSettings(event: FormEvent, fromOnboarding = false) {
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
        allow_balance: allowBalance,
        allow_payments: allowPayments,
        limit_minor: Math.round(Number(amount) * 100),
      });
      setLimit((saved.limit_minor / 100).toFixed(2));
      localStorage.setItem(`ai-access-configured:${session.client_id}:${session.account_number}`, '1');
      setOnboardingDone(true);
      if (fromOnboarding) {
        setShowSetup(false);
      }
      append(
        'assistant',
        `Права ИИ обновлены: баланс ${saved.allow_balance ? 'разрешён' : 'запрещён'}, история ${
          saved.allow_history ? 'разрешена' : 'запрещена'
        }, платежи ${saved.allow_payments ? 'разрешены' : 'запрещены'}. Лимит ${(
          saved.limit_minor / 100
        ).toFixed(2)} BYN.`
      );
    });
  }

  function skipOnboarding() {
    if (!session) return;
    localStorage.setItem(`ai-access-configured:${session.client_id}:${session.account_number}`, '1');
    setOnboardingDone(true);
  }

  function extract(kind: 'photo' | 'voice', file: Blob, page = 1) {
    void run(async () => {
      setShowMedia(true);
      setPdfFile(file instanceof File && /\.pdf$/i.test(file.name) ? file : undefined);
      setPdfPage(page);
      setPhotoOffer(false);
      setRecognized('');
      setRecognitionHint('');
      if (kind === 'photo') setInput('');
      const reply =
        kind === 'photo' && file instanceof File
          ? await banking.recognize(file, session?.session_id, page)
          : await banking.transcribe(file);
      setRecognized(reply.text);
      if (kind === 'voice') {
        setInput(reply.suggested_message || reply.text);
        setRecognitionHint('Проверьте расшифровку и отправьте сообщение.');
      } else if (reply.text.trim()) {
        setInput(reply.suggested_message || '');
        if (!reply.suggested_message) {
          setRecognitionHint('Текст прочитан, но реквизиты не выделились. Снимите крупнее блок получателя или впишите название и сумму в поле сообщения.');
        }
        setPhotoOffer(true);
        if (!reply.suggested_message) return;
        setRecognitionHint(reply.notice || (reply.sources?.length ? 'IBAN со снимка: «' + reply.sources[0].line + '» (x=' + reply.sources[0].x + ', y=' + reply.sources[0].y + '). Проверьте реквизиты.' : 'Создать черновик перевода по этим реквизитам? Проверьте получателя, сумму и назначение в поле сообщения.'));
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
    setCamZoom(1);
    setFocusPoint(null);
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

  function applyZoom(nextZoom: number) {
    const clamped = Math.min(3, Math.max(1, Number(nextZoom.toFixed(1))));
    setCamZoom(clamped);
    const track = camStream.current?.getVideoTracks()?.[0];
    if (track && typeof track.getCapabilities === 'function') {
      const caps = track.getCapabilities() as { zoom?: { min: number; max: number } };
      if (caps.zoom) {
        const mapped = Math.min(caps.zoom.max, Math.max(caps.zoom.min, clamped));
        void track.applyConstraints({ advanced: [{ zoom: mapped } as MediaTrackConstraintSet] }).catch(() => {});
      }
    }
  }

  function handleTapFocus(e: React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setFocusPoint({ x, y, key: Date.now() });
    const track = camStream.current?.getVideoTracks()?.[0];
    if (track && typeof track.applyConstraints === 'function') {
      void track
        .applyConstraints({
          advanced: [
            {
              focusMode: 'single-shot',
              pointsOfInterest: [{ x: x / rect.width, y: y / rect.height }],
            } as unknown as MediaTrackConstraintSet,
          ],
        })
        .catch(() => {});
    }
    setTimeout(() => {
      setFocusPoint((prev) => (prev && Date.now() - prev.key >= 1000 ? null : prev));
    }, 1100);
  }

  function capturePhoto() {
    const video = camVideoRef.current;
    if (!video) return;
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    const sw = vw / camZoom;
    const sh = vh / camZoom;
    const sx = (vw - sw) / 2;
    const sy = (vh - sh) / 2;
    const canvas = document.createElement('canvas');
    canvas.width = vw;
    canvas.height = vh;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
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
            aria-label="История чатов"
            aria-expanded={showHistory}
            onClick={() => {
              const nextOpen = !showHistory;
              setShowHistory(nextOpen);
              setShowSetup(false);
              if (nextOpen) {
                thread.current?.scrollTo({ top: 0 });
                void banking.sessions(client).then(setPastSessions).catch(() => {});
              }
            }}
            className="relative grid size-9 place-items-center rounded-full bg-white/15 hover:bg-white/25 transition cursor-pointer"
          >
            <History size={18} />
          </button>
          <button
            type="button"
            aria-label="Счёт и безопасность"
            aria-expanded={showSetup}
            onClick={() => {
              setShowSetup(!showSetup);
              setShowHistory(false);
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
          {showHistory && (
            <section
              aria-label="История чатов"
              className="mb-3 space-y-2 rounded-[16px] border border-[#d6e7ea] bg-white p-3.5 shadow-xs animate-fade-in"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-[#1a2124]">
                  История чатов
                </h3>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setShowHistory(false);
                    connect();
                  }}
                  className="inline-flex items-center gap-1 rounded-full bg-[#087481] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#06636e] cursor-pointer"
                >
                  <Plus size={13} />
                  Новый чат
                </button>
              </div>
              {pastSessions.length === 0 ? (
                <p className="text-[12px] text-[#75838a]">
                  Сохранённых прошлых чатов пока нет.
                </p>
              ) : (
                <ul className="max-h-52 space-y-1.5 overflow-y-auto">
                  {pastSessions.map((item) => (
                    <li key={item.session_id}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          void run(async () => {
                            const threadData = await banking.history(item.session_id);
                            const saved = await banking.settings(item.session_id);
                            const restored: Message[] = [greeting];
                            for (const turn of threadData.turns) {
                              restored.push(
                                { id: nextId.current++, role: 'user', text: turn.question },
                                { id: nextId.current++, role: 'assistant', text: turn.answer }
                              );
                            }
                            setSession(threadData.session);
                            setAllowHistory(saved.allow_history);
                            setAllowBalance(saved.allow_balance ?? true);
                            setAllowPayments(saved.allow_payments ?? true);
                            setLimit((saved.limit_minor / 100).toFixed(2));
                            setMessages(restored);
                            setOutcomes({});
                            setShowHistory(false);
                          });
                        }}
                        className={`w-full rounded-[10px] border px-2.5 py-2 text-left transition cursor-pointer ${
                          session?.session_id === item.session_id
                            ? 'border-[#087481] bg-[#eef6f7]'
                            : 'border-[#e5f0f2] bg-[#fafcfd] hover:bg-[#eef6f7]'
                        }`}
                      >
                        <p className="truncate text-[13px] font-medium text-[#1a2124]">
                          {item.title}
                        </p>
                        <p className="text-[11px] text-[#75838a]">
                          Сообщений: {item.turns_count} · Счёт •• {item.account_number.slice(-4)}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {session && !onboardingDone && !showSetup && (
            <section
              aria-label="Начальная настройка доступа ИИ"
              className="mb-3 space-y-3 rounded-[16px] border border-[#087481]/30 bg-white p-4 shadow-sm animate-fade-in"
            >
              <div>
                <h3 className="text-[15px] font-semibold text-[#1a2124]">
                  Начальная настройка доступа ИИ
                </h3>
                <p className="mt-0.5 text-[12px] text-[#546269]">
                  Выберите, к каким данным и операциям банка будет иметь доступ ИИ-ассистент. Вы сможете изменить это в любой момент.
                </p>
              </div>
              <form onSubmit={(e) => saveSettings(e, true)} className="space-y-2.5">
                <label className="flex items-center justify-between gap-2 text-[13px] text-[#1a2124] cursor-pointer">
                  <span>Просмотр баланса счёта</span>
                  <input
                    type="checkbox"
                    checked={allowBalance}
                    onChange={(e) => setAllowBalance(e.target.checked)}
                    className="accent-[#087481] size-4"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-[13px] text-[#1a2124] cursor-pointer">
                  <span>Чтение истории платежей и выписки</span>
                  <input
                    type="checkbox"
                    checked={allowHistory}
                    onChange={(e) => setAllowHistory(e.target.checked)}
                    className="accent-[#087481] size-4"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-[13px] text-[#1a2124] cursor-pointer">
                  <span>Подготовка черновиков платежей</span>
                  <input
                    type="checkbox"
                    checked={allowPayments}
                    onChange={(e) => setAllowPayments(e.target.checked)}
                    className="accent-[#087481] size-4"
                  />
                </label>
                <label className="block text-[12px] font-medium text-[#546269] pt-1">
                  Лимит суммы одного платежа, BYN
                  <input
                    className={`${controlClass} mt-1`}
                    inputMode="decimal"
                    value={limit}
                    onChange={(e) => setLimit(e.target.value)}
                  />
                </label>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={busy}
                    className="flex-1 min-h-[38px] rounded-[10px] bg-[#087481] hover:bg-[#06636e] px-3 text-[13px] font-semibold text-white disabled:opacity-50 cursor-pointer"
                  >
                    Сохранить и начать
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={skipOnboarding}
                    className={chipClass}
                  >
                    По умолчанию
                  </button>
                </div>
              </form>
            </section>
          )}

          {showSetup && (
            <section
              aria-label="Настройки доступа ИИ и счёта"
              className="mb-3 space-y-2.5 rounded-[16px] border border-[#d6e7ea] bg-white p-3.5 shadow-xs animate-fade-in"
            >
              {session && (
                <form
                  onSubmit={(e) => saveSettings(e, false)}
                  className="space-y-2"
                >
                  <p className="text-[12px] font-semibold text-[#1a2124]">
                    Права доступа ИИ
                  </p>
                  <label className="flex items-center gap-2 text-[13px] text-[#1a2124] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowBalance}
                      onChange={(e) => setAllowBalance(e.target.checked)}
                      className="accent-[#087481]"
                    />
                    Доступ к балансу счёта
                  </label>
                  <label className="flex items-center gap-2 text-[13px] text-[#1a2124] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowHistory}
                      onChange={(e) => setAllowHistory(e.target.checked)}
                      className="accent-[#087481]"
                    />
                    Разрешить чтение истории
                  </label>
                  <label className="flex items-center gap-2 text-[13px] text-[#1a2124] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowPayments}
                      onChange={(e) => setAllowPayments(e.target.checked)}
                      className="accent-[#087481]"
                    />
                    Разрешить подготовку платежей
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

              <details className="border-t border-[#e5f0f2] pt-2 text-[12px] text-[#546269]">
                <summary className="cursor-pointer font-medium">
                  Сменить счёт или демо-профиль
                </summary>
                <div className="mt-2 space-y-2">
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
                </div>
              </details>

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
                    className={`max-w-[90%] whitespace-pre-wrap break-words rounded-[18px] px-4 py-3 text-[15px] leading-[22px] ${
                      isUser
                        ? 'rounded-tr-[4px] bg-gradient-to-br from-[#087481] to-[#0a8695] text-white shadow-[0_3px_12px_rgba(8,116,129,0.22)]'
                        : 'rounded-tl-[4px] bg-white text-[#1a2124] border border-[#e3eff1] shadow-[0_2px_10px_rgba(11,92,102,0.06)]'
                    }`}
                  >
                    {reply?.risk_assessment && (
                      <div className="mb-2 flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-tight ${
                            reply.risk_assessment.level === 'GREEN'
                              ? 'bg-[#e6f7f0] text-[#0d7a4e] border border-[#b7ebd5]'
                              : reply.risk_assessment.level === 'YELLOW'
                              ? 'bg-[#fff4d7] text-[#8a5700] border border-[#fde09a]'
                              : 'bg-[#fde8e8] text-[#9b1c1c] border border-[#f8c4c4]'
                          }`}
                        >
                          {reply.risk_assessment.level === 'GREEN'
                            ? '● Низкий риск (GREEN)'
                            : reply.risk_assessment.level === 'YELLOW'
                            ? '▲ Требует проверки (YELLOW)'
                            : '■ Блокировка (RED)'}
                        </span>
                      </div>
                    )}
                    {message.text}
                    {reply?.assumptions.length ? (
                      <p className="mt-2 text-[12px] leading-snug text-[#4e5d64] bg-[#f4f8f9] border border-[#e2eef0] rounded-[10px] px-2.5 py-1.5">
                        {reply.assumptions.join(' ')}
                      </p>
                    ) : null}
                    {reply?.steps.length ? (
                      <ul aria-label="Шаги агента" className="mt-2.5 flex flex-wrap gap-1.5">
                        {reply.steps.map((step, i) => (
                          <li
                            key={i}
                            className="rounded-lg bg-[#eef6f7] border border-[#d6e7ea] px-2.5 py-1 text-[12px] leading-4 text-[#075a65]"
                          >
                            {step}
                          </li>
                        ))}
                      </ul>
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

                  {reply?.status === 'clarification' &&
                    /название получателя и сумму/i.test(reply.message) && (
                      <NewDraftForm
                        disabled={busy || recording || !session}
                        onSubmit={(value) => send(value)}
                      />
                    )}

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

        {/* Extracted Document / Recognition Strip */}
        {(pdfFile || recognitionHint || photoOffer || recognized) && (
          <section
            aria-label="Распознанные данные"
            className="shrink-0 space-y-2 border-t border-[#d6e7ea] bg-white px-3.5 py-2.5 animate-fade-in"
          >
            {pdfFile && (
              <div className="flex items-center gap-2 text-sm">
                <label>Страница PDF <input aria-label="Страница PDF" type="number" min={1}
                  className="w-16 rounded border p-1" value={pdfPage || ''}
                  onChange={e => setPdfPage(Number(e.target.value))} /></label>
                <button disabled={busy || !Number.isInteger(pdfPage) || pdfPage < 1} type="button"
                  onClick={() => extract('photo', pdfFile, pdfPage)}>Распознать страницу</button>
              </div>
            )}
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
          <div className="relative shrink-0">
            {showMedia && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setShowMedia(false)}
                />
                <div
                  role="menu"
                  aria-label="Вложения"
                  className="absolute left-2.5 bottom-full mb-2 z-30 w-[196px] rounded-[16px] bg-white text-[#1a2124] shadow-[0_10px_28px_rgba(11,92,102,0.18)] border border-[#d6e7ea] py-1.5"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={openLiveCamera}
                    disabled={busy || recording}
                    className="w-full px-3.5 py-2.5 flex items-center gap-3 text-[14px] font-medium hover:bg-[#eef6f7] active:bg-[#e1eff1] transition text-left cursor-pointer disabled:opacity-50"
                  >
                    <span className="w-8 h-8 rounded-full bg-[#eef6f7] text-[#087481] flex items-center justify-center shrink-0">
                      <Camera className="size-[17px]" />
                    </span>
                    <span>Камера</span>
                  </button>

                  <label
                    role="menuitem"
                    className="relative w-full px-3.5 py-2.5 flex items-center gap-3 text-[14px] font-medium hover:bg-[#eef6f7] active:bg-[#e1eff1] transition text-left cursor-pointer"
                  >
                    <span className="w-8 h-8 rounded-full bg-[#eef6f7] text-[#087481] flex items-center justify-center shrink-0">
                      <FileText className="size-[17px]" />
                    </span>
                    <span>Файл</span>
                    <input
                      type="file"
                      aria-label="Выбрать файл"
                      className="absolute inset-0 w-full opacity-0 cursor-pointer"
                      disabled={busy || recording}
                      accept=".pdf,application/pdf,image/jpeg,image/png,image/heic,image/heif,.heic,.heif,audio/*,.m4a,.mp4"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        setShowMedia(false);
                        if (!file) return;
                        const isAudio =
                          file.type.startsWith('audio/') || /\.(m4a|mp3|wav|ogg|webm|mp4)$/i.test(file.name);
                        extract(isAudio ? 'voice' : 'photo', file);
                      }}
                    />
                  </label>
                </div>
              </>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
              className="flex items-center gap-1.5 border-t border-[#d6e7ea] bg-white px-2.5 pt-2.5 pb-[max(12px,env(safe-area-inset-bottom))]"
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
          </div>
        )}

        {/* Minimalist Live Camera Overlay (with Zoom Slider & Tap-to-Focus) */}
        {cameraOpen && (
          <div className="absolute inset-0 z-30 bg-black flex flex-col">
            <div className="shrink-0 flex items-center justify-end p-3 bg-black/70">
              <button
                type="button"
                onClick={stopCamera}
                aria-label="Закрыть камеру"
                className="w-9 h-9 rounded-full bg-white/15 text-white flex items-center justify-center hover:bg-white/25 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div
              onClick={handleTapFocus}
              className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden cursor-crosshair"
            >
              <video
                ref={camVideoRef}
                autoPlay
                playsInline
                muted
                style={{ transform: `scale(${camZoom})` }}
                className="w-full h-full object-cover transition-transform duration-150 ease-out"
              />
              {focusPoint && (
                <div
                  key={focusPoint.key}
                  style={{ left: focusPoint.x - 24, top: focusPoint.y - 24 }}
                  className="pointer-events-none absolute w-12 h-12 rounded-full border border-[#fbbf24] animate-ping"
                />
              )}
            </div>

            <div className="shrink-0 px-6 pt-3 pb-[max(24px,env(safe-area-inset-bottom))] flex flex-col items-center gap-3.5 bg-black/80">
              <div className="w-full max-w-[240px] flex items-center gap-2.5">
                <span className="text-[11px] font-medium text-white/75 w-6 text-right">1x</span>
                <input
                  type="range"
                  aria-label="Масштаб камеры"
                  min={1}
                  max={3}
                  step={0.1}
                  value={camZoom}
                  onChange={(e) => applyZoom(Number(e.target.value))}
                  className="flex-1 accent-[#087481] cursor-pointer"
                />
                <span className="text-[11px] font-medium text-white/75 w-8">{camZoom.toFixed(1)}x</span>
              </div>

              <button
                type="button"
                onClick={capturePhoto}
                aria-label="Снять фото"
                className="w-[64px] h-[64px] rounded-full border-[3px] border-white p-1 flex items-center justify-center active:scale-95 transition cursor-pointer"
              >
                <span className="w-full h-full rounded-full bg-white" />
              </button>
            </div>
          </div>
        )}

        {/* Virtual SMS Confirmation Modal (same SmsSignModal as Create Payment) */}
        <SmsSignModal
          open={!!sms}
          title="Подтверждение по СМС"
          description="Введите одноразовый СМС-код из уведомления для подписания и отправки платежа."
          serverCode={sms?.code}
          onResendRequest={async () => {
            if (!session || !sms) return '';
            const challenge = await banking.sms(session.session_id, sms.draftId);
            setSms({ ...sms, code: challenge.demo_code });
            return challenge.demo_code;
          }}
          onClose={() => {
            setSms(undefined);
            setError('');
          }}
          onConfirm={async (_enteredCode) => {
            if (!session || !sms) return;
            // Получаем актуальный challenge перед подписью. Это устраняет
            // рассинхронизацию кода при повторном открытии карточки или
            // когда старый SMS успел истечь во время проверки реквизитов.
            const challenge = await banking.sms(session.session_id, sms.draftId);
            const reply = await banking.decide(
              session.session_id,
              sms.draftId,
              'confirm',
              sms.reviewed,
              challenge.demo_code
            );
            setSms(undefined);
            append('assistant', reply.message, reply);
            const status = reply.status;
            if (status === 'executed' || status === 'accepted' || status === 'cancelled') {
              setOutcomes((current) => ({ ...current, [sms.draftId]: status }));
              if (status !== 'cancelled') {
                onDataChanged?.();
              }
            }
          }}
        />
      </div>
    </div>
  );
}
