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
  activeClientId?: number;
  activeAccountNumber?: string;
}

interface Message {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  reply?: ChatReply;
}

type Outcome = 'executed' | 'accepted' | 'cancelled';

const iconBtnClass =
  'w-[44px] h-[44px] rounded-full bg-[#eef6f7] text-[#087481] hover:bg-[#dff0f2] flex items-center justify-center active:scale-95 transition disabled:opacity-50 cursor-pointer shrink-0';
const chipClass =
  'px-3.5 py-2 rounded-full bg-white border border-[#d6e7ea] text-[#075a65] text-[13px] font-medium hover:bg-[#eef6f7] active:scale-95 transition shadow-2xs disabled:opacity-50 cursor-pointer';
const controlClass =
  'min-h-[42px] w-full rounded-[12px] border border-[#d6e7ea] bg-[#f8fbfb] px-3 text-[14px] text-[#1a2124] focus:outline-none focus:border-[#087481] focus:bg-white';

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-full py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer"
    >
      <span className="text-[14.5px] text-[#1a2124]">{label}</span>
      <span
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
          checked ? 'bg-[#087481]' : 'bg-[#cbd5d9]'
        }`}
      >
        <span
          className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0.5'
          }`}
        />
      </span>
    </button>
  );
}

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

export function AiChatModal({ open, onClose, onDataChanged, activeClientId, activeAccountNumber }: Props) {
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
  const nativeCameraRef = useRef<HTMLInputElement>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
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
    setCameraReady(false);
  }

  function openNativeCamera() {
    stopCamera();
    setShowMedia(false);
    nativeCameraRef.current?.click();
  }

  useEffect(() => {
    if (!cameraOpen) return;
    const video = camVideoRef.current;
    if (!video || !camStream.current) return;
    let active = true;
    setCameraReady(false);
    setCameraError('');
    video.srcObject = camStream.current;
    void video.play().catch(() => {
      if (active) setCameraError('Не удалось показать камеру. Используйте камеру телефона.');
    });
    const timer = setTimeout(() => {
      if (active && (video.readyState < 2 || !video.videoWidth))
        setCameraError('Предпросмотр недоступен. Откройте камеру телефона.');
    }, 5000);
    return () => { active = false; clearTimeout(timer); video.srcObject = null; };
  }, [cameraOpen]);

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
    if (recording && recordSeconds >= 60) stopRecording(false);
  }, [recording, recordSeconds]);

  const [vpStyle, setVpStyle] = useState<{ top: number; height: number }>();

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const vv = window.visualViewport;
    const syncViewport = () => {
      if (!vv) return;
      setVpStyle({ top: vv.offsetTop, height: vv.height });
    };
    syncViewport();
    vv?.addEventListener('resize', syncViewport);
    vv?.addEventListener('scroll', syncViewport);
    return () => {
      document.body.style.overflow = prevOverflow;
      vv?.removeEventListener('resize', syncViewport);
      vv?.removeEventListener('scroll', syncViewport);
      setVpStyle(undefined);
    };
  }, [open]);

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
    const demoSlot = Number(new URLSearchParams(location.search).get('demo'));
    const demoClientId = demoSlot >= 1 && demoSlot <= 4 ? 9000 + demoSlot : undefined;
    if (session && ((!activeClientId || session.client_id === activeClientId) &&
        (!activeAccountNumber || session.account_number === activeAccountNumber))) {
      return;
    }

    let active = true;
    banking
      .clients()
      .then(async (list) => {
        if (!active) return;
        const available = list.filter((item) => item.accounts.length);
        const firstClient =
          (activeClientId ? available.find((item) => item.client_id === activeClientId) : undefined) ||
          available.find((item) => item.client_id === demoClientId) ||
          available[0];
        if (!firstClient) {
          setError('В тестовом банке нет доступных счетов.');
          return;
        }
        const firstAcc =
          (activeAccountNumber && firstClient.accounts.includes(activeAccountNumber)
            ? activeAccountNumber
            : undefined) || firstClient.accounts[0];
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
  }, [open, activeClientId, activeAccountNumber]);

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
      if (reply.draft) {
        const updated = reply.draft;
        setMessages(list => list.map(item => item.reply?.draft?.draft_id === updated.draft_id && item.reply
          ? { ...item, reply: { ...item.reply, draft: updated } } : item));
        setSms(undefined);
      }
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
        if (!reviewed) throw new Error('Сначала проверьте данные и отметьте «Я сверил реквизиты».');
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
      if (kind === 'photo') {
        setShowMedia(false);
        setPdfFile(file instanceof File && /\.pdf$/i.test(file.name) ? file : undefined);
        setPdfPage(page);
        setPhotoOffer(false);
        setRecognized('');
        setRecognitionHint('');
        setInput('');
      }
      const reply =
        kind === 'photo' && file instanceof File
          ? await banking.recognize(file, session?.session_id, page)
          : await banking.transcribe(file);
      if (kind === 'voice') {
        setInput(reply.suggested_message || reply.text);
        return;
      }
      setRecognized(reply.text);
      if (reply.text.trim()) {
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
    if (!window.isSecureContext) {
      setError('Запись микрофона доступна по HTTPS. В локальной сети нажмите микрофон на клавиатуре телефона или прикрепите аудиофайл через скрепку.');
      return;
    }

    void run(async () => {
      if (
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === 'undefined'
      ) {
        throw new Error('Микрофон недоступен. Выберите аудиофайл через скрепку.');
      }
      let media: MediaStream;
      try {
        media = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (error) {
        const name = error instanceof DOMException ? error.name : '';
        throw new Error(name === 'NotAllowedError'
          ? 'Разрешите микрофон для этого сайта в настройках Safari или Chrome и повторите запись.'
          : name === 'NotFoundError' ? 'Микрофон не найден. Проверьте гарнитуру.'
          : 'Не удалось включить микрофон. Закройте другие приложения записи и повторите.');
      }
      if (!isOpen.current) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = media;
      try {
        const mimeType = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
          .find(type => MediaRecorder.isTypeSupported(type));
        const active = mimeType ? new MediaRecorder(media, { mimeType }) : new MediaRecorder(media);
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
          if (!chunks.length) {
            setError('В записи не слышно голоса. Проверьте выбранный микрофон и повторите запись.');
          } else {
            const mime = active.mimeType || chunks[0]?.type || '';
            extract('voice', new Blob(chunks, { type: mime }));
          }
        };
        recorder.current = active;
        active.onerror = () => {
          stopRecording(true);
          setError('Запись прервалась. Попробуйте ещё раз или прикрепите аудиофайл.');
        };
        active.start();
        setRecording(true);
      } catch (e) {
        stopRecording(true);
        throw e;
      }
    });
  }

  async function openLiveCamera() {
    if (/Android/i.test(navigator.userAgent) || !navigator.mediaDevices?.getUserMedia) {
      openNativeCamera();
      return;
    }
    setShowMedia(false);
    setCamZoom(1);
    setFocusPoint(null);
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 3840 },
            height: { ideal: 2160 },
          },
          audio: false,
        });
        if (!isOpen.current) {
          s.getTracks().forEach(track => track.stop());
          return;
        }
        camStream.current = s;
        setCameraOpen(true);
        return;
      } catch {
        // fallback to file input
      }
    }
    setError('Не удалось открыть предпросмотр. Используйте камеру телефона или выберите готовое фото через скрепку.');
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

  async function capturePhoto() {
    const video = camVideoRef.current;
    if (!video || !cameraReady || !video.videoWidth || !video.videoHeight) return;
    const track = camStream.current?.getVideoTracks()?.[0];
    const ImageCaptureCtor = (window as unknown as {
      ImageCapture?: new (t: MediaStreamTrack) => { takePhoto: () => Promise<Blob> };
    }).ImageCapture;
    if (track && ImageCaptureCtor && camZoom === 1) {
      try {
        const blob = await new ImageCaptureCtor(track).takePhoto();
        const file = new File([blob], 'photo.jpg', { type: blob.type || 'image/jpeg' });
        stopCamera();
        extract('photo', file);
        return;
      } catch {
        // fallback to high-res canvas capture below
      }
    }
    const vw = video.videoWidth || 1920;
    const vh = video.videoHeight || 1080;
    const sw = vw / camZoom;
    const sh = vh / camZoom;
    const sx = (vw - sw) / 2;
    const sy = (vh - sh) / 2;
    const scale = Math.min(1, 2048 / Math.max(vw, vh));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vw * scale);
    canvas.height = Math.round(vh * scale);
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

  function getContextualSuggestions(reply?: ChatReply): { label: string; value: string }[] {
    if (!reply) {
      const items: { label: string; value: string }[] = [];
      if (allowBalance) items.push({ label: 'Баланс счёта', value: 'Покажи баланс' });
      if (allowHistory) items.push({ label: 'Последний платёж', value: 'Покажи последний платёж' });
      if (allowBalance && allowHistory) {
        items.push({ label: 'Прогноз остатка', value: 'Хватит ли денег, если повторить последний платёж?' });
      }
      if (allowPayments) items.push({ label: 'Открыть черновик', value: 'Открой последний черновик' });
      return items;
    }
    if (reply.options?.length) return reply.options;
    if (reply.status === 'error') {
      const items: { label: string; value: string }[] = [
        { label: 'Настроить доступ', value: '__OPEN_SETUP__' },
      ];
      if (allowBalance) items.push({ label: 'Баланс счёта', value: 'Покажи баланс' });
      return items;
    }
    if (reply.status === 'confirmation_required') {
      return allowBalance ? [{ label: 'Баланс счёта', value: 'Покажи баланс' }] : [];
    }
    if (reply.status === 'executed' || reply.status === 'accepted') {
      const items: { label: string; value: string }[] = [];
      if (allowBalance) items.push({ label: 'Проверить остаток', value: 'Покажи баланс' });
      if (allowHistory) items.push({ label: 'Последний платёж', value: 'Покажи последний платёж' });
      return items;
    }
    const facts = reply.facts as Record<string, unknown> | undefined;
    if (facts?.source_document) {
      const items: { label: string; value: string }[] = [];
      if (allowPayments) items.push({ label: 'Повторить этот платёж', value: 'Повтори последний платёж' });
      if (allowBalance) items.push({ label: 'Хватит ли денег?', value: 'Хватит ли денег на повтор?' });
      if (allowBalance) items.push({ label: 'Баланс счёта', value: 'Покажи баланс' });
      return items;
    }
    if (facts?.balance !== undefined || facts?.projected_balance !== undefined) {
      const items: { label: string; value: string }[] = [];
      if (allowHistory && allowPayments) items.push({ label: 'Повторить последний платёж', value: 'Повтори последний платёж' });
      if (allowHistory) items.push({ label: 'Платежи за ноябрь', value: 'Покажи платежи за ноябрь' });
      return items;
    }
    const fallback: { label: string; value: string }[] = [];
    if (allowBalance) fallback.push({ label: 'Показать баланс', value: 'Покажи баланс' });
    if (allowHistory) fallback.push({ label: 'Последний платёж', value: 'Покажи последний платёж' });
    if (allowPayments) fallback.push({ label: 'Открыть черновик', value: 'Открой последний черновик' });
    return fallback;
  }

  const mm = String(Math.floor(recordSeconds / 60)).padStart(2, '0');
  const ss = String(recordSeconds % 60).padStart(2, '0');

  return (
    <div
      className="fixed inset-x-0 z-50 flex items-end justify-center overscroll-none"
      style={vpStyle ? { top: vpStyle.top, height: vpStyle.height } : { top: 0, bottom: 0 }}
    >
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
        className="relative flex h-[94%] max-h-full w-full max-w-[420px] flex-col overflow-hidden rounded-t-[24px] sber-page-bg shadow-2xl animate-sheet-up"
      >
        {/* Sber Business Teal Header */}
        <header
          className="relative flex shrink-0 items-center gap-3 overflow-hidden px-4 py-4 text-white"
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
          <div className="relative w-11 h-11 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center border border-white/25 shrink-0">
            <img
              src="/assets/figma/4343f.svg"
              alt=""
              className="w-6 h-6 brightness-0 invert"
            />
          </div>
          <div className="relative flex-1 min-w-0">
            <h2 className="text-[18px] font-semibold leading-tight truncate">
              ИИ Помощник
            </h2>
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
            className="relative grid size-10 place-items-center rounded-full bg-white/15 hover:bg-white/25 transition cursor-pointer"
          >
            <History size={20} />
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
            className="relative grid size-10 place-items-center rounded-full bg-white/15 hover:bg-white/25 transition cursor-pointer"
          >
            <Settings2 size={20} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть чат"
            className="relative grid size-10 place-items-center rounded-full bg-white/15 hover:bg-white/25 transition cursor-pointer"
          >
            <X size={20} />
          </button>
        </header>

        {/* Thread */}
        <div ref={thread} className="flex-1 overflow-y-auto px-3.5 py-3 no-scrollbar">
          {showHistory && (
            <section
              aria-label="История чатов"
              className="mb-3.5 space-y-3 rounded-[20px] border border-[#cde1e4] bg-white p-4 shadow-[0_6px_24px_rgba(11,92,102,0.08)] animate-fade-in"
            >
              <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#eef5f6]">
                <div>
                  <h3 className="text-[15px] font-bold text-[#1a2124]">
                    История чатов
                  </h3>
                  <p className="text-[11.5px] text-[#75838a]">
                    Выберите диалог или начните новый
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setShowHistory(false);
                    connect();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#087481] px-3.5 py-2 text-[12.5px] font-semibold text-white shadow-xs hover:bg-[#06636e] active:scale-95 transition cursor-pointer"
                >
                  <Plus size={15} />
                  Новый чат
                </button>
              </div>
              {pastSessions.length === 0 ? (
                <p className="py-3 text-center text-[13px] text-[#75838a]">
                  Сохранённых прошлых чатов пока нет.
                </p>
              ) : (
                <ul className="max-h-[52vh] space-y-2 overflow-y-auto no-scrollbar pr-0.5">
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
                        className={`w-full rounded-[14px] border px-3.5 py-3 text-left transition active:scale-[0.99] cursor-pointer ${
                          session?.session_id === item.session_id
                            ? 'border-[#087481] bg-[#eef6f7] shadow-[0_2px_10px_rgba(8,116,129,0.1)]'
                            : 'border-[#e2eef0] bg-[#f8fbfc] hover:bg-[#eef6f7]'
                        }`}
                      >
                        <p className="truncate text-[14px] font-semibold text-[#1a2124]">
                          {item.title}
                        </p>
                        <div className="mt-1 flex items-center gap-2 text-[12px] text-[#6d7c83]">
                          <span className="rounded-md bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#087481] border border-[#d6e7ea]">
                            Счёт •• {item.account_number.slice(-4)}
                          </span>
                          <span>Сообщений: {item.turns_count}</span>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {session && !onboardingDone && !showSetup && (
            <section
              aria-label="Начальная настройка доступа"
              className="mb-3 space-y-3 rounded-[18px] bg-white p-4 shadow-[0_2px_10px_rgba(11,92,102,0.06)] animate-fade-in"
            >
              <div>
                <h3 className="text-[16px] font-semibold text-[#1a2124]">
                  Права доступа помощника
                </h3>
                <p className="mt-0.5 text-[13px] text-[#75838a]">
                  Настройте, к каким разделам счёта открыт доступ. Изменить можно в любой момент.
                </p>
              </div>
              <form onSubmit={(e) => saveSettings(e, true)} className="space-y-3">
                <div className="divide-y divide-[#f1f5f7]">
                  <ToggleSwitch
                    checked={allowBalance}
                    onChange={setAllowBalance}
                    label="Просмотр баланса счёта"
                  />
                  <ToggleSwitch
                    checked={allowHistory}
                    onChange={setAllowHistory}
                    label="Чтение истории и выписки"
                  />
                  <ToggleSwitch
                    checked={allowPayments}
                    onChange={setAllowPayments}
                    label="Подготовка черновиков платежей"
                  />
                </div>
                <label className="block text-[12px] font-medium text-[#75838a] pt-1">
                  Лимит одного платежа, BYN
                  <input
                    className={`${controlClass} mt-1.5`}
                    inputMode="decimal"
                    value={limit}
                    onChange={(e) => setLimit(e.target.value)}
                  />
                </label>
                <div className="flex gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={busy}
                    className="flex-1 h-[44px] rounded-[12px] bg-[#087481] hover:bg-[#06636e] px-3 text-[14px] font-medium text-white disabled:opacity-50 cursor-pointer transition"
                  >
                    Сохранить и продолжить
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={skipOnboarding}
                    className="h-[44px] rounded-[12px] bg-[#eef6f7] hover:bg-[#e1eff1] px-4 text-[14px] font-medium text-[#075a65] cursor-pointer transition"
                  >
                    Пропустить
                  </button>
                </div>
              </form>
            </section>
          )}

          {showSetup && (
            <section
              aria-label="Настройки доступа и счёта"
              className="mb-3 space-y-3 rounded-[18px] bg-white p-4 shadow-[0_2px_10px_rgba(11,92,102,0.06)] animate-fade-in"
            >
              {session && (
                <form
                  onSubmit={(e) => saveSettings(e, false)}
                  className="space-y-3"
                >
                  <p className="text-[12px] font-semibold uppercase tracking-[0.4px] text-[#5e6c73]">
                    Доступ и лимиты
                  </p>
                  <div className="divide-y divide-[#f1f5f7]">
                    <ToggleSwitch
                      checked={allowBalance}
                      onChange={setAllowBalance}
                      label="Просмотр баланса счёта"
                    />
                    <ToggleSwitch
                      checked={allowHistory}
                      onChange={setAllowHistory}
                      label="Чтение истории платежей"
                    />
                    <ToggleSwitch
                      checked={allowPayments}
                      onChange={setAllowPayments}
                      label="Подготовка платежей"
                    />
                  </div>
                  <label className="block text-[12px] font-medium text-[#75838a]">
                    Лимит платежа, BYN
                    <input
                      className={`${controlClass} mt-1.5`}
                      inputMode="decimal"
                      value={limit}
                      onChange={(e) => setLimit(e.target.value)}
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full h-[44px] rounded-[12px] bg-[#087481] hover:bg-[#06636e] text-[14px] font-medium text-white disabled:opacity-50 cursor-pointer transition"
                  >
                    Сохранить настройки
                  </button>
                  <div className="flex flex-wrap gap-2 pt-0.5">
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

          <div className="space-y-3" aria-live="polite">
            {messages.map((message, idx) => {
              const reply = message.reply;
              const isLast = idx === messages.length - 1;
              const options =
                message.id === greeting.id && messages.length === 1
                  ? getContextualSuggestions(undefined)
                  : isLast && message.role === 'assistant'
                  ? getContextualSuggestions(reply)
                  : reply?.options;
              const isUser = message.role === 'user';
              return (
                <div
                  key={message.id}
                  className={`flex flex-col ${
                    isUser ? 'items-end' : 'items-start'
                  } animate-fade-in`}
                >
                  <div
                    className={`max-w-[90%] whitespace-pre-wrap break-words rounded-[18px] px-4 py-3 text-[15.5px] leading-[23px] ${
                      isUser
                        ? 'rounded-tr-[4px] bg-[#087481] text-white shadow-[0_2px_10px_rgba(8,116,129,0.2)]'
                        : 'rounded-tl-[4px] bg-white text-[#1a2124] shadow-[0_2px_10px_rgba(11,92,102,0.06)]'
                    }`}
                  >
                    {reply?.risk_assessment && (
                      <div className="mb-2 flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-tight ${
                            reply.risk_assessment.level === 'GREEN'
                              ? 'bg-[#e6f7f0] text-[#0d7a4e]'
                              : reply.risk_assessment.level === 'YELLOW'
                              ? 'bg-[#fff4d7] text-[#8a5700]'
                              : 'bg-[#fde8e8] text-[#9b1c1c]'
                          }`}
                        >
                          {reply.risk_assessment.level === 'GREEN'
                            ? '● Проверка пройдена'
                            : reply.risk_assessment.level === 'YELLOW'
                            ? '▲ Требует проверки'
                            : '■ Операция отклонена'}
                        </span>
                      </div>
                    )}
                    {message.text}
                    {(reply?.steps.length || reply?.assumptions.length) ? (
                      <div className="mt-3 rounded-[12px] bg-[#f4f8f9] border border-[#e3eef0] p-3 text-[13px] text-[#3a464c]">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.4px] text-[#5e6c73] mb-2">
                          Ход рассуждений
                        </p>
                        {reply.steps.length ? (
                          <ol aria-label="Шаги агента" className="space-y-1.5">
                            {reply.steps.map((step, i) => (
                              <li key={i} className="flex items-start gap-2 leading-[18px]">
                                <span className="mt-0.5 w-4 h-4 rounded-full bg-[#087481]/12 text-[#087481] text-[10px] font-bold flex items-center justify-center shrink-0">
                                  {i + 1}
                                </span>
                                <span>{step}</span>
                              </li>
                            ))}
                          </ol>
                        ) : null}
                        {reply.assumptions.length ? (
                          <p className="mt-2 pt-2 border-t border-[#e3eef0] text-[12px] leading-snug text-[#5e6c73]">
                            {reply.assumptions.join(' ')}
                          </p>
                        ) : null}
                      </div>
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
                          onClick={() => {
                            if (option.value === '__OPEN_SETUP__') {
                              setShowSetup(true);
                              thread.current?.scrollTo({ top: 0 });
                              return;
                            }
                            send(option.value, option.label);
                          }}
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
                      onSave={async (account, purpose, amount) => {
                        if (!session || !reply.draft) throw new Error('Откройте чат заново.');
                        const updated = await banking.edit(session.session_id, reply.draft, account, purpose, amount);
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
        {(pdfFile || recognitionHint || photoOffer) && (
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
                <Paperclip size={20} />
              </button>

              <input
                aria-label="Сообщение"
                placeholder="Спросите помощника…"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={!session}
                maxLength={1500}
                className="min-w-0 flex-1 h-[44px] rounded-full bg-[#eef6f7] px-4 text-[15px] text-[#1a2124] placeholder:text-[#7f8e94] focus:outline-none focus:ring-2 focus:ring-[#087481]/30"
              />

              {voiceEnabled && (
                <button
                  type="button"
                  disabled={!session || busy}
                  aria-label="Голосовой ввод"
                  onClick={startRecording}
                  className={iconBtnClass}
                >
                  <Mic size={20} />
                </button>
              )}

              <button
                type="submit"
                aria-label="Отправить"
                disabled={!session || !input.trim() || busy}
                className="grid w-[44px] h-[44px] shrink-0 place-items-center rounded-full bg-[#087481] text-white disabled:opacity-50 active:scale-95 transition cursor-pointer"
              >
                <Send size={19} />
              </button>
            </form>
          </div>
        )}

        <input ref={nativeCameraRef} type="file" accept="image/*" capture="environment"
          aria-label="Снимок камерой телефона" className="hidden"
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) extract('photo', file);
          }} />
        {/* Minimalist Live Camera Overlay (with Zoom Slider & Tap-to-Focus) */}
        {cameraOpen && (
          <div className="absolute inset-0 z-30 bg-black flex flex-col">
            <div className="shrink-0 flex items-center justify-end p-3 bg-black/70">
              <button type="button" onClick={openNativeCamera}
                className="mr-auto text-white text-xs underline px-2">Камера телефона</button>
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
                onPlaying={() => setCameraReady(true)}
                onLoadedData={() => setCameraReady(true)}
                style={{ transform: `scale(${camZoom})` }}
                className="w-full h-full object-cover transition-transform duration-150 ease-out"
              />
              {!cameraReady && <p className="absolute inset-x-4 top-4 text-white text-center" role="status">{cameraError || 'Запускаем камеру…'}</p>}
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
                disabled={!cameraReady}
                aria-label="Снять фото"
                className="w-[64px] h-[64px] rounded-full border-[3px] border-white p-1 flex items-center justify-center active:scale-95 transition cursor-pointer"
              >
                <span className="w-full h-full rounded-full bg-white" />
              </button>
            </div>
          </div>
        )}

      </div>

      {/* Virtual SMS Confirmation Modal (rendered outside transformed sheet so fixed top aligns to viewport) */}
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
        onConfirm={async (enteredCode) => {
          if (!session || !sms) return;
          const reply = await banking.decide(
            session.session_id,
            sms.draftId,
            'confirm',
            sms.reviewed,
            enteredCode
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
  );
}
