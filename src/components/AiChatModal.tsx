import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  FileText,
  Mic,
  Paperclip,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChatAction,
  ChatAttachment,
  ChatMessage,
  TabId,
} from '../types/domain';
import { db } from '../services/database';
import { generateAiResponse } from '../services/aiAgent';

interface AiChatModalProps {
  open: boolean;
  onClose: () => void;
  onNavigateTab: (tab: TabId) => void;
  onOpenPaymentForm: () => void;
  onSignPendingDocs: () => Promise<void>;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export const AiChatModal: React.FC<AiChatModalProps> = ({
  open,
  onClose,
  onNavigateTab,
  onOpenPaymentForm,
  onSignPendingDocs,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [isTyping, setIsTyping] = useState(false);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  // Live camera modal state (desktop + mobile)
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraFileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const stopVoiceRecognition = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
  };

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) return;
    db.getChatHistory().then(setMessages);
  }, [open]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping, open, attachments]);

  useEffect(() => {
    if (!isRecording) return;
    const id = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [isRecording]);

  useEffect(() => {
    if (!open) {
      stopCameraStream();
      stopVoiceRecognition();
      setIsRecording(false);
      setAttachMenuOpen(false);
    }
  }, [open]);

  if (!open) return null;

  const startRecording = () => {
    setAttachMenuOpen(false);
    setVoiceTranscript('');
    setRecordSeconds(0);
    setIsRecording(true);

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = 'ru-RU';
        rec.interimResults = true;
        rec.continuous = true;
        rec.onresult = (event) => {
          let full = '';
          for (let i = 0; i < event.results.length; i++) {
            full += event.results[i][0].transcript + ' ';
          }
          setVoiceTranscript(full.trim());
        };
        rec.onerror = () => {
          // Keep visual recording active even if speech API errors
        };
        rec.start();
        recognitionRef.current = rec;
      } catch {
        // fallback to animated voice capture
      }
    }
  };

  const cancelRecording = () => {
    stopVoiceRecognition();
    setIsRecording(false);
    setVoiceTranscript('');
    setRecordSeconds(0);
  };

  const finishRecordingAndSend = async () => {
    stopVoiceRecognition();
    const text =
      voiceTranscript.trim() || 'Покажи балансы по всем счетам';
    setIsRecording(false);
    setVoiceTranscript('');
    setRecordSeconds(0);
    await sendMessage(text);
  };

  const handleFilesSelected = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    Array.from(files).forEach((file) => {
      const isImage = file.type.startsWith('image/');
      if (isImage) {
        const reader = new FileReader();
        reader.onload = () => {
          setAttachments((prev) => [
            ...prev,
            {
              id: `att_${Date.now()}_${Math.random()}`,
              name: file.name,
              type: 'image',
              sizeLabel: formatFileSize(file.size),
              previewUrl: typeof reader.result === 'string' ? reader.result : undefined,
            },
          ]);
        };
        reader.readAsDataURL(file);
      } else {
        setAttachments((prev) => [
          ...prev,
          {
            id: `att_${Date.now()}_${Math.random()}`,
            name: file.name,
            type: 'file',
            sizeLabel: formatFileSize(file.size),
          },
        ]);
      }
    });
    setAttachMenuOpen(false);
  };

  const openCamera = async () => {
    setAttachMenuOpen(false);
    setCameraError(null);

    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
        streamRef.current = stream;
        setCameraOpen(true);
        setTimeout(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
          }
        }, 60);
        return;
      } catch {
        // Fallback to native file camera capture input
        cameraFileInputRef.current?.click();
        return;
      }
    }
    cameraFileInputRef.current?.click();
  };

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      setAttachments((prev) => [
        ...prev,
        {
          id: `cam_${Date.now()}`,
          name: `Фото_${new Date().toLocaleTimeString('ru-RU').replace(/:/g, '-')}.jpg`,
          type: 'image',
          sizeLabel: 'Фото',
          previewUrl: dataUrl,
        },
      ]);
    }
    stopCameraStream();
    setCameraOpen(false);
  };

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    const currentAtts = [...attachments];
    if ((!trimmed && currentAtts.length === 0) || isTyping) return;

    const d = new Date();
    const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(
      d.getMinutes()
    ).padStart(2, '0')}`;

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: trimmed || (currentAtts.length > 0 ? 'Прикреплённый файл' : ''),
      createdAt: timeStr,
      attachments: currentAtts.length > 0 ? currentAtts : undefined,
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput('');
    setAttachments([]);
    setIsTyping(true);
    await db.saveChatHistory(nextMessages);

    const reply = await generateAiResponse(trimmed, currentAtts);
    const updated = [...nextMessages, reply];
    setMessages(updated);
    setIsTyping(false);
    await db.saveChatHistory(updated);
  };

  const handleAction = async (action: ChatAction) => {
    if (action.type === 'prompt' && action.payload) {
      await sendMessage(action.payload);
      return;
    }
    if (action.type === 'navigate' && action.payload) {
      onNavigateTab(action.payload as TabId);
      onClose();
      return;
    }
    if (action.type === 'create_payment') {
      onClose();
      onOpenPaymentForm();
      return;
    }
    if (action.type === 'sign_docs') {
      await onSignPendingDocs();
      const d = new Date();
      const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(
        d.getMinutes()
      ).padStart(2, '0')}`;
      const confirmMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: 'Открыл окно подтверждения по СМС — введите код из виртуального уведомления, чтобы завершить подписание.',
        createdAt: timeStr,
        actions: [
          {
            id: 'v_docs',
            label: 'Открыть Документы',
            type: 'navigate',
            payload: 'documents',
          },
        ],
      };
      const updated = [...messages, confirmMsg];
      setMessages(updated);
      await db.saveChatHistory(updated);
    }
  };

  const handleClear = async () => {
    const reset = await db.clearChatHistory();
    setMessages(reset);
  };

  const mm = String(Math.floor(recordSeconds / 60)).padStart(2, '0');
  const ss = String(recordSeconds % 60).padStart(2, '0');

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div
        className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div className="relative w-full max-w-[420px] h-[94dvh] bg-[#eef6f7] rounded-t-[24px] shadow-2xl overflow-hidden flex flex-col animate-sheet-up">
        {/* Figma-styled Teal Header */}
        <div
          className="relative px-4 pt-4 pb-3.5 text-white shrink-0 overflow-hidden"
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
          <div className="relative flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center border border-white/25 shadow-sm">
                <img
                  src="/assets/figma/4343f.svg"
                  alt="AI"
                  className="w-6 h-6 brightness-0 invert"
                />
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <h2 className="text-[16px] font-semibold leading-tight">
                    ИИ-Ассистент
                  </h2>
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-white/20 text-[10px] font-medium">
                    <Sparkles className="w-2.5 h-2.5" /> AI
                  </span>
                </div>
                <p className="text-[12px] text-white/80 flex items-center gap-1.5 mt-0.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#34d399]" />
                  СБЕР Бизнес • Онлайн
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleClear}
                title="Очистить историю"
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Закрыть чат"
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-3.5 py-4 space-y-3 no-scrollbar">
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  isUser ? 'items-end' : 'items-start'
                } animate-fade-in`}
              >
                <div
                  className={`max-w-[85%] px-3.5 py-2.5 text-[14px] leading-[20px] whitespace-pre-line ${
                    isUser
                      ? 'bg-[#087481] text-white rounded-[16px] rounded-tr-[4px] shadow-sm'
                      : 'bg-white text-[#1a2124] rounded-[16px] rounded-tl-[4px] shadow-[0_2px_8px_rgba(11,92,102,0.08)]'
                  }`}
                >
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="mb-2 space-y-1.5">
                      {msg.attachments.map((att) =>
                        att.type === 'image' && att.previewUrl ? (
                          <img
                            key={att.id}
                            src={att.previewUrl}
                            alt={att.name}
                            className="max-h-[180px] w-full object-cover rounded-[10px] border border-white/20"
                          />
                        ) : (
                          <div
                            key={att.id}
                            className="flex items-center gap-2 px-2.5 py-1.5 rounded-[10px] bg-white/15 text-[12px]"
                          >
                            <FileText className="w-4 h-4 shrink-0" />
                            <span className="truncate">{att.name}</span>
                            <span className="opacity-75 shrink-0">
                              {att.sizeLabel}
                            </span>
                          </div>
                        )
                      )}
                    </div>
                  )}

                  {msg.text}
                  <div
                    className={`text-[10px] mt-1 text-right ${
                      isUser ? 'text-white/70' : 'text-[#8c9aa0]'
                    }`}
                  >
                    {msg.createdAt}
                  </div>
                </div>

                {!isUser && msg.actions && msg.actions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2 max-w-[90%]">
                    {msg.actions.map((act) => (
                      <button
                        key={act.id}
                        type="button"
                        onClick={() => handleAction(act)}
                        className="px-3 py-1.5 rounded-full bg-white border border-[#087481]/25 text-[#087481] text-[12px] font-medium hover:bg-[#e1f3f5] active:scale-95 transition shadow-xs cursor-pointer"
                      >
                        {act.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {isTyping && (
            <div className="flex items-start">
              <div className="bg-white px-4 py-3 rounded-[16px] rounded-tl-[4px] shadow-xs flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#087481]/50 animate-bounce [animation-delay:-0.2s]" />
                <span className="w-2 h-2 rounded-full bg-[#087481]/50 animate-bounce [animation-delay:-0.1s]" />
                <span className="w-2 h-2 rounded-full bg-[#087481]/50 animate-bounce" />
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Attachment Preview Strip */}
        {attachments.length > 0 && (
          <div className="bg-white/95 border-t border-[#e1ecee] px-3 py-2 flex gap-2 overflow-x-auto no-scrollbar shrink-0">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="relative shrink-0 rounded-[12px] bg-[#eef6f7] border border-[#d6e7ea] p-1.5 pr-6 flex items-center gap-2 max-w-[180px]"
              >
                {att.type === 'image' && att.previewUrl ? (
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    className="w-9 h-9 rounded-[8px] object-cover"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-[8px] bg-[#087481]/10 flex items-center justify-center text-[#087481]">
                    <FileText className="w-4 h-4" />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-[#1a2124] truncate">
                    {att.name}
                  </p>
                  <p className="text-[10px] text-[#75838a]">{att.sizeLabel}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((p) => p.id !== att.id))
                  }
                  className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#1f272a]/70 text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Hidden File & Camera Inputs */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt"
          className="hidden"
          onChange={(e) => {
            handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={cameraFileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />

        {/* Attachment Menu Popover */}
        {attachMenuOpen && (
          <div className="absolute bottom-[68px] left-3 z-20 bg-white rounded-[16px] shadow-xl border border-[#dce8eb] p-1.5 w-[210px] animate-fade-in">
            <button
              type="button"
              onClick={openCamera}
              className="w-full px-3 py-2.5 rounded-[12px] hover:bg-[#eef6f7] flex items-center gap-2.5 text-[13px] font-medium text-[#1a2124] cursor-pointer"
            >
              <div className="w-8 h-8 rounded-full bg-[#087481]/10 text-[#087481] flex items-center justify-center">
                <Camera className="w-4 h-4" />
              </div>
              Сделать фото
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full px-3 py-2.5 rounded-[12px] hover:bg-[#eef6f7] flex items-center gap-2.5 text-[13px] font-medium text-[#1a2124] cursor-pointer"
            >
              <div className="w-8 h-8 rounded-full bg-[#087481]/10 text-[#087481] flex items-center justify-center">
                <FileText className="w-4 h-4" />
              </div>
              Файл или фото
            </button>
          </div>
        )}

        {/* Bottom Input / Voice Recording Bar */}
        {isRecording ? (
          <div className="bg-white border-t border-[#e1ecee] px-3 py-2.5 pb-[max(12px,env(safe-area-inset-bottom))] flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={cancelRecording}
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
                  {voiceTranscript || 'Слушаю...'}
                </span>
              </div>

              {/* Animated Voice Waveform */}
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
              onClick={finishRecordingAndSend}
              aria-label="Отправить голосовое"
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
              sendMessage(input);
            }}
            className="bg-white border-t border-[#e1ecee] px-2.5 py-2.5 pb-[max(12px,env(safe-area-inset-bottom))] flex items-center gap-1.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => setAttachMenuOpen((v) => !v)}
              aria-label="Прикрепить файл или фото"
              className={`w-[40px] h-[40px] rounded-full flex items-center justify-center transition cursor-pointer shrink-0 ${
                attachMenuOpen
                  ? 'bg-[#087481] text-white'
                  : 'bg-[#eef6f7] text-[#546269] hover:bg-[#e1eff1]'
              }`}
            >
              <Paperclip className="w-[18px] h-[18px]" />
            </button>

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onFocus={() => setAttachMenuOpen(false)}
              placeholder="Спросите ИИ-ассистента..."
              className="flex-1 min-w-0 h-[42px] px-3.5 rounded-full bg-[#eef6f7] text-[14px] text-[#1a2124] placeholder:text-[#7f8e94] focus:outline-none focus:ring-2 focus:ring-[#087481]/30"
            />

            <button
              type="button"
              onClick={startRecording}
              aria-label="Голосовой ввод"
              className="w-[40px] h-[40px] rounded-full bg-[#eef6f7] text-[#087481] hover:bg-[#dff0f2] flex items-center justify-center active:scale-95 transition cursor-pointer shrink-0"
            >
              <Mic className="w-[18px] h-[18px]" />
            </button>

            <button
              type="submit"
              disabled={(!input.trim() && attachments.length === 0) || isTyping}
              aria-label="Отправить"
              className="w-[42px] h-[42px] rounded-full bg-[#087481] disabled:bg-[#9ec3c7] text-white flex items-center justify-center active:scale-95 transition cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        )}

        {/* Live Camera Capture Overlay */}
        {cameraOpen && (
          <div className="absolute inset-0 z-30 bg-black flex flex-col justify-between">
            <div className="p-4 flex items-center justify-between text-white">
              <span className="text-[15px] font-medium">Камера</span>
              <button
                type="button"
                onClick={() => {
                  stopCameraStream();
                  setCameraOpen(false);
                }}
                className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 flex items-center justify-center overflow-hidden">
              {cameraError ? (
                <p className="text-white/80 text-sm px-6 text-center">
                  {cameraError}
                </p>
              ) : (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
              )}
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
      </div>
    </div>
  );
};
