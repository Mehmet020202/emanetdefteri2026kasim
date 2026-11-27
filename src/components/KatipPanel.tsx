import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Mic,
  MicOff,
  Printer,
  RotateCcw,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatDate, formatMiktarWithBirim, formatNetBakiye } from '../lib/calculations';
import {
  cancelKatipAction,
  confirmKatipAction,
  isWorkerCoordinatorEnabled,
  sendKatipMessage,
  type KatipApiResponse,
  type KatipClientOptions,
  type KatipStatementPayload,
} from '../lib/katipClient';
import {
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  speakTurkishText,
  startTurkishVoiceRecognition,
  stopTurkishSpeech,
  type VoiceRecognitionSession,
} from '../lib/katipSpeech';
import { useToast } from '../contexts/ToastContext';

export interface KatipChatEntry {
  id: string;
  role: 'user' | 'assistant';
  inputMode?: 'text' | 'voice';
  text: string;
  createdAt: string;
  responseKind?: KatipApiResponse['kind'];
  actionId?: string;
  summary?: string;
  actionState?: 'pending' | 'confirming' | 'cancelling' | 'completed' | 'cancelled' | 'failed';
  actionResultMessage?: string;
  statementPayload?: KatipStatementPayload;
}

const SAMPLE_COMMANDS: string[] = [
  "Ahmet'in toplam borcunu göster.",
  "Ahmet'e 25 gram has altın emanet ekle.",
  "Ahmet'in 10 gram has altın emanetini iade al.",
  'Yeni altın türü oluştur, 22 ayar Trabzon hasır.',
  'Bugün hangi işlemler yapıldı?',
];

interface KatipPanelProps {
  compact?: boolean;
  clientOptions?: KatipClientOptions;
}

export const KatipPanel: React.FC<KatipPanelProps> = ({ compact = false, clientOptions }) => {
  const toast = useToast();
  const workerEnabled = isWorkerCoordinatorEnabled(clientOptions?.baseUrl);
  const sttSupported = useMemo(() => isSpeechRecognitionSupported(), []);
  const ttsSupported = useMemo(() => isSpeechSynthesisSupported(), []);

  const [messages, setMessages] = useState<KatipChatEntry[]>([]);
  const [inputText, setInputText] = useState('');
  const [interimVoiceText, setInterimVoiceText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState<boolean>(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);

  const voiceSessionRef = useRef<VoiceRecognitionSession | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isSending, interimVoiceText]);

  useEffect(() => {
    return () => {
      voiceSessionRef.current?.abort();
      stopTurkishSpeech();
    };
  }, []);

  const speakAssistantReply = useCallback(
    (entryId: string, text: string) => {
      if (!ttsSupported) return;
      if (speakingMessageId === entryId) {
        stopTurkishSpeech();
        setSpeakingMessageId(null);
        return;
      }
      speakTurkishText(text, {
        onStart: () => setSpeakingMessageId(entryId),
        onEnd: () => setSpeakingMessageId((curr) => (curr === entryId ? null : curr)),
        onError: () => setSpeakingMessageId((curr) => (curr === entryId ? null : curr)),
      });
    },
    [ttsSupported, speakingMessageId],
  );

  const submitCommand = useCallback(
    async (rawText: string, inputMode: 'text' | 'voice' = 'text') => {
      const text = rawText.trim();
      if (!text || isSending) return;

      setVoiceError(null);
      const userEntry: KatipChatEntry = {
        id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        inputMode,
        text,
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, userEntry]);
      if (inputMode === 'text') {
        setInputText('');
      }
      setIsSending(true);

      try {
        const res = await sendKatipMessage(text, clientOptions);
        const assistantId = `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const assistantEntry: KatipChatEntry = {
          id: assistantId,
          role: 'assistant',
          text: res.message,
          createdAt: new Date().toISOString(),
          responseKind: res.kind,
          actionId: res.actionId,
          summary: res.summary,
          actionState: res.kind === 'needs_confirmation' && res.actionId ? 'pending' : undefined,
          statementPayload: res.details?.statementPayload,
        };

        setMessages((prev) => [...prev, assistantEntry]);

        if (autoSpeak && ttsSupported) {
          speakTurkishText(res.message, {
            onStart: () => setSpeakingMessageId(assistantId),
            onEnd: () => setSpeakingMessageId((curr) => (curr === assistantId ? null : curr)),
            onError: () => setSpeakingMessageId((curr) => (curr === assistantId ? null : curr)),
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'KÂTİP komut işlenemedi.';
        setMessages((prev) => [
          ...prev,
          {
            id: `e_${Date.now()}`,
            role: 'assistant',
            text: msg,
            createdAt: new Date().toISOString(),
            responseKind: 'error',
          },
        ]);
        toast.error('KÂTİP hatası', msg);
      } finally {
        setIsSending(false);
      }
    },
    [isSending, clientOptions, autoSpeak, ttsSupported, toast],
  );

  const handleToggleMicrophone = () => {
    if (!sttSupported) {
      setVoiceError(
        'Tarayıcınız Türkçe ses tanıma (Web Speech API) özelliğini desteklemiyor. Komutlarınızı alttaki kutuya yazabilirsiniz.',
      );
      return;
    }

    if (isListening) {
      voiceSessionRef.current?.stop();
      voiceSessionRef.current = null;
      setIsListening(false);
      setInterimVoiceText('');
      return;
    }

    stopTurkishSpeech();
    setSpeakingMessageId(null);
    setVoiceError(null);
    setInterimVoiceText('');

    try {
      setIsListening(true);
      voiceSessionRef.current = startTurkishVoiceRecognition({
        onInterim: (interim) => {
          setInterimVoiceText(interim);
        },
        onFinal: (finalText) => {
          setInterimVoiceText('');
          setIsListening(false);
          voiceSessionRef.current = null;
          void submitCommand(finalText, 'voice');
        },
        onError: (errMessage) => {
          setInterimVoiceText('');
          setIsListening(false);
          voiceSessionRef.current = null;
          setVoiceError(errMessage);
        },
        onEnd: () => {
          setIsListening(false);
          setInterimVoiceText('');
          voiceSessionRef.current = null;
        },
      });
    } catch (err) {
      setIsListening(false);
      setVoiceError(err instanceof Error ? err.message : 'Sesli dinleme başlatılamadı.');
    }
  };

  const handleConfirmAction = async (entry: KatipChatEntry) => {
    if (!entry.actionId || entry.actionState !== 'pending') return;

    setMessages((prev) =>
      prev.map((m) => (m.id === entry.id ? { ...m, actionState: 'confirming' } : m)),
    );

    try {
      const res = await confirmKatipAction(entry.actionId, clientOptions);
      if (res.ok) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === entry.id
              ? {
                  ...m,
                  actionState: 'completed',
                  actionResultMessage: res.message,
                }
              : m,
          ),
        );
        toast.success('KÂTİP işlemi tamamlandı', res.message);
        if (autoSpeak && ttsSupported) {
          speakTurkishText(res.message);
        }
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === entry.id
              ? {
                  ...m,
                  actionState: 'failed',
                  actionResultMessage: res.message,
                }
              : m,
          ),
        );
        toast.warning('İşlem uygulanamadı', res.message);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Onay sırasında hata oluştu.';
      setMessages((prev) =>
        prev.map((m) =>
          m.id === entry.id
            ? {
                ...m,
                actionState: 'failed',
                actionResultMessage: msg,
              }
            : m,
        ),
      );
      toast.error('Onay hatası', msg);
    }
  };

  const handleCancelAction = async (entry: KatipChatEntry) => {
    if (!entry.actionId || entry.actionState !== 'pending') return;

    setMessages((prev) =>
      prev.map((m) => (m.id === entry.id ? { ...m, actionState: 'cancelling' } : m)),
    );

    try {
      const res = await cancelKatipAction(entry.actionId, clientOptions);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === entry.id
            ? {
                ...m,
                actionState: 'cancelled',
                actionResultMessage: res.message || 'İşlem iptal edildi.',
              }
            : m,
        ),
      );
      toast.info('İşlem iptal edildi', res.message || 'Kayıt oluşturulmadı.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'İptal sırasında hata oluştu.';
      setMessages((prev) =>
        prev.map((m) =>
          m.id === entry.id
            ? {
                ...m,
                actionState: 'pending',
              }
            : m,
        ),
      );
      toast.error('İptal hatası', msg);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitCommand(inputText, 'text');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitCommand(inputText, 'text');
    }
  };

  const handleClearChat = () => {
    stopTurkishSpeech();
    setSpeakingMessageId(null);
    setMessages([]);
    setVoiceError(null);
  };

  return (
    <div
      className={`flex flex-col rounded-xl border border-[#E5DFD3] bg-[#FFFFFF] dark:border-[#2C2A25] dark:bg-[#181714] ${
        compact ? 'h-full' : 'min-h-[calc(100vh-11rem)]'
      }`}
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFEAE0] px-4 py-3 sm:px-5 dark:border-[#2B2924]">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-bold tracking-tight text-[#1A1917] sm:text-base dark:text-[#F4F0E8]">
            KÂTİP Defter Asistanı
          </h2>
          <p className="text-xs text-[#6B665D] dark:text-[#A69F93]">
            Yazılı veya sesli Türkçe komutlarla bakiye sorgulayın, onaylı kayıt oluşturun
          </p>
        </div>

        <div className="flex items-center gap-2">
          {ttsSupported && (
            <button
              type="button"
              onClick={() => {
                if (autoSpeak) stopTurkishSpeech();
                setAutoSpeak((v) => !v);
              }}
              aria-pressed={autoSpeak}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                autoSpeak
                  ? 'border-[#B38B3F] bg-[#FAF5E9] text-[#8B6924] dark:border-[#C9A45C] dark:bg-[#2A2418] dark:text-[#E5C57B]'
                  : 'border-[#E5DFD3] text-[#524E46] hover:bg-[#F7F4EE] dark:border-[#302E29] dark:text-[#CFC9BD] dark:hover:bg-[#24231E]'
              }`}
            >
              {autoSpeak ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">Yanıtları sesli oku</span>
            </button>
          )}

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#E5DFD3] px-2.5 py-1.5 text-xs font-medium text-[#524E46] transition-colors hover:bg-[#F7F4EE] dark:border-[#302E29] dark:text-[#CFC9BD] dark:hover:bg-[#24231E]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Temizle</span>
            </button>
          )}
        </div>
      </div>

      {/* Worker URL Missing Notice */}
      {!workerEnabled && (
        <div className="border-b border-[#B38B3F]/30 bg-[#FAF5E9] px-4 py-2.5 text-xs text-[#6B501B] sm:px-5 dark:border-[#C9A45C]/25 dark:bg-[#241E14] dark:text-[#E5C57B]">
          KÂTİP sunucu adresi (<code>VITE_KATIP_WORKER_URL</code>) henüz tanımlanmadığı için komutlar şu anda sunucuya iletilemez. Yerel Worker çalışıyorken adresi tanımlayarak etkinleştirebilirsiniz.
        </div>
      )}

      {/* Conversation Area */}
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col justify-between gap-6 py-2">
            <div className="space-y-3">
              <p className="text-sm font-medium text-[#1A1917] dark:text-[#F4F0E8]">
                Örnek komutlardan birini seçin veya alttan kendi komutunuzu yazıp mikrofonla dikte edin:
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {SAMPLE_COMMANDS.map((cmd) => (
                  <button
                    key={cmd}
                    type="button"
                    disabled={isSending}
                    onClick={() => void submitCommand(cmd, 'text')}
                    className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-left text-xs font-medium text-[#1A1917] transition-colors hover:border-[#B38B3F] hover:bg-[#F3EFE6] disabled:opacity-50 dark:border-[#2C2A25] dark:bg-[#1E1D1A] dark:text-[#F4F0E8] dark:hover:border-[#C9A45C] dark:hover:bg-[#262520]"
                  >
                    {cmd}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-[#EFEAE0] pt-3 text-xs text-[#6B665D] dark:border-[#2B2924] dark:text-[#A69F93]">
              Tüm finansal değişiklikler, yeni müşteri veya altın türü oluşturma işlemleri siz{' '}
              <strong className="font-semibold text-[#1A1917] dark:text-[#F4F0E8]">
                Onayla ve Kaydet
              </strong>{' '}
              butonuna basmadan veritabanına yazılmaz.
            </div>
          </div>
        ) : (
          messages.map((entry) => {
            const isUser = entry.role === 'user';
            return (
              <div
                key={entry.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] rounded-xl px-4 py-3 text-sm sm:max-w-[82%] ${
                    isUser
                      ? 'bg-[#1A1917] text-[#FAF8F4] dark:bg-[#C9A45C] dark:text-[#1A1917]'
                      : 'border border-[#E5DFD3] bg-[#FAF8F4] text-[#1A1917] dark:border-[#2C2A25] dark:bg-[#1E1D1A] dark:text-[#F4F0E8]'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-4 text-[11px] opacity-70">
                    <span>
                      {isUser
                        ? entry.inputMode === 'voice'
                          ? 'Siz · Sesli komut'
                          : 'Siz'
                        : 'KÂTİP'}
                    </span>
                    <span className="font-mono-num">
                      {new Date(entry.createdAt).toLocaleTimeString('tr-TR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>

                  <div className="whitespace-pre-line leading-relaxed">{entry.text}</div>

                  {/* Statement Table (when KÂTİP builds statementPayload) */}
                  {entry.statementPayload && (
                    <StatementCard statement={entry.statementPayload} />
                  )}

                  {/* Confirmation Controls */}
                  {entry.responseKind === 'needs_confirmation' && entry.actionId && (
                    <div className="mt-3 border-t border-[#E5DFD3] pt-3 dark:border-[#32302A]">
                      {entry.actionState === 'pending' && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleConfirmAction(entry)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#15803D] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#166534] dark:bg-[#22C55E] dark:text-[#0F1A12] dark:hover:bg-[#16A34A]"
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>Onayla ve Kaydet</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCancelAction(entry)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#D5CEC0] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#524E46] transition-colors hover:bg-[#F3EFE6] dark:border-[#3A3730] dark:bg-[#181714] dark:text-[#CFC9BD] dark:hover:bg-[#262520]"
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>İptal Et</span>
                          </button>
                        </div>
                      )}

                      {(entry.actionState === 'confirming' ||
                        entry.actionState === 'cancelling') && (
                        <p className="text-xs font-medium text-[#6B665D] dark:text-[#A69F93]">
                          {entry.actionState === 'confirming'
                            ? 'İşlem doğrulanıp kaydediliyor...'
                            : 'İşlem iptal ediliyor...'}
                        </p>
                      )}

                      {entry.actionState === 'completed' && (
                        <p className="text-xs font-semibold text-[#15803D] dark:text-[#4ADE80]">
                          Onaylandı: {entry.actionResultMessage || 'Kayıt veritabanına yazıldı.'}
                        </p>
                      )}

                      {entry.actionState === 'cancelled' && (
                        <p className="text-xs font-medium text-[#6B665D] dark:text-[#A69F93]">
                          İptal edildi: {entry.actionResultMessage || 'Herhangi bir değişiklik yapılmadı.'}
                        </p>
                      )}

                      {entry.actionState === 'failed' && (
                        <p className="text-xs font-semibold text-[#B91C1C] dark:text-[#F87171]">
                          Reddedildi: {entry.actionResultMessage || 'İşlem tamamlanamadı.'}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Per-message TTS Readout */}
                  {!isUser && ttsSupported && (
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() => speakAssistantReply(entry.id, entry.text)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6B665D] hover:text-[#1A1917] dark:text-[#A69F93] dark:hover:text-[#F4F0E8]"
                      >
                        {speakingMessageId === entry.id ? (
                          <>
                            <Square className="h-3 w-3" />
                            <span>Durdur</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3 w-3" />
                            <span>Sesli Oku</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {isSending && (
          <div className="flex justify-start">
            <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-4 py-2.5 text-xs font-medium text-[#6B665D] dark:border-[#2C2A25] dark:bg-[#1E1D1A] dark:text-[#A69F93]">
              KÂTİP defteri kontrol ediyor...
            </div>
          </div>
        )}

        <div ref={threadEndRef} />
      </div>

      {/* Live Voice Transcript / Voice Fallback Alerts */}
      {(isListening || interimVoiceText || voiceError) && (
        <div className="border-t border-[#EFEAE0] bg-[#FAF8F4] px-4 py-2 text-xs sm:px-5 dark:border-[#2B2924] dark:bg-[#141311]">
          {isListening && (
            <p className="font-medium text-[#8B6924] dark:text-[#D1AF68]">
              Türkçe ses dinleniyor... {interimVoiceText ? `“${interimVoiceText}”` : 'Konuşabilirsiniz.'}
            </p>
          )}
          {voiceError && (
            <p className="font-medium text-[#B91C1C] dark:text-[#F87171]">{voiceError}</p>
          )}
        </div>
      )}

      {/* Command Input Form */}
      <form
        onSubmit={handleFormSubmit}
        className="border-t border-[#EFEAE0] p-3 sm:p-4 dark:border-[#2B2924]"
      >
        <div className="flex items-end gap-2">
          <button
            type="button"
            onClick={handleToggleMicrophone}
            aria-label={isListening ? 'Sesli dinlemeyi durdur' : 'Sesli komut ver'}
            title={
              sttSupported
                ? isListening
                  ? 'Dinlemeyi durdur'
                  : 'Türkçe sesli komut ver'
                : 'Tarayıcı ses tanımayı desteklemiyor'
            }
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition-colors ${
              isListening
                ? 'border-[#B91C1C] bg-[#B91C1C] text-white dark:border-[#EF4444] dark:bg-[#EF4444]'
                : sttSupported
                  ? 'border-[#D5CEC0] bg-[#FAF8F4] text-[#1A1917] hover:border-[#B38B3F] dark:border-[#34322C] dark:bg-[#23221E] dark:text-[#F4F0E8]'
                  : 'border-[#E5DFD3] bg-[#F5F2EB] text-[#8A8479] dark:border-[#2C2A25] dark:bg-[#1A1916] dark:text-[#6E695F]'
            }`}
          >
            {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>

          <textarea
            rows={1}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isSending}
            placeholder="Örn: Ahmet'e 25 gram has altın emanet ekle..."
            className="max-h-32 min-h-11 flex-1 resize-none rounded-lg border border-[#D5CEC0] bg-[#FAF8F4] px-3.5 py-2.5 text-sm text-[#1A1917] placeholder:text-[#8A8479] focus:border-[#B38B3F] focus:outline-none dark:border-[#34322C] dark:bg-[#121210] dark:text-[#F4F0E8] dark:placeholder:text-[#6E695F] dark:focus:border-[#C9A45C]"
          />

          <button
            type="submit"
            disabled={isSending || !inputText.trim()}
            aria-label="Komutu gönder"
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg bg-[#1A1917] px-4 text-sm font-semibold text-[#FAF8F4] transition-colors hover:bg-[#2E2C28] disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#C9A45C] dark:text-[#1A1917] dark:hover:bg-[#D6B46F]"
          >
            <Send className="h-4 w-4" />
            <span className="hidden sm:inline">Gönder</span>
          </button>
        </div>
      </form>
    </div>
  );
};

const StatementCard: React.FC<{ statement: KatipStatementPayload }> = ({ statement }) => {
  const fullName = `${statement.customer.ad} ${statement.customer.soyad}`.trim();

  return (
    <div className="mt-3 rounded-lg border border-[#E5DFD3] bg-white p-3 text-xs dark:border-[#2C2A25] dark:bg-[#141311]">
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-[#EFEAE0] pb-2 dark:border-[#2B2924]">
        <div>
          <p className="font-display font-bold text-[#1A1917] dark:text-[#F4F0E8]">
            {fullName} — Hesap Ekstresi
          </p>
          <p className="text-[11px] text-[#6B665D] dark:text-[#A69F93]">
            Düzenlenme: {formatDate(statement.generatedAt)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1 rounded-md border border-[#E5DFD3] px-2 py-1 text-[11px] font-medium text-[#524E46] hover:bg-[#FAF8F4] print:hidden dark:border-[#302E29] dark:text-[#CFC9BD] dark:hover:bg-[#1E1D1A]"
        >
          <Printer className="h-3 w-3" />
          <span>Yazdır</span>
        </button>
      </div>

      {statement.balancesByType.length > 0 && (
        <div className="mb-3 grid gap-1.5 sm:grid-cols-2">
          {statement.balancesByType.map((b) => (
            <div
              key={b.turId}
              className="rounded-md border border-[#EFEAE0] bg-[#FAF8F4] px-2.5 py-2 dark:border-[#2B2924] dark:bg-[#1B1A17]"
            >
              <div className="font-semibold text-[#1A1917] dark:text-[#F4F0E8]">{b.turIsmi}</div>
              <div className="font-mono-num mt-0.5 text-[11px] text-[#524E46] dark:text-[#B5AEA2]">
                Emanet: {formatMiktarWithBirim(b.emanet, b.takipSekli)} · Borç:{' '}
                {formatMiktarWithBirim(b.borc, b.takipSekli)} · Net:{' '}
                {formatNetBakiye(b.net, { takipSekli: b.takipSekli })}
              </div>
            </div>
          ))}
        </div>
      )}

      {statement.rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[11px]">
            <thead>
              <tr className="border-b border-[#EFEAE0] text-[#6B665D] dark:border-[#2B2924] dark:text-[#A69F93]">
                <th className="py-1.5 pr-2 font-medium">Tarih</th>
                <th className="py-1.5 pr-2 font-medium">İşlem</th>
                <th className="py-1.5 pr-2 font-medium">Tür</th>
                <th className="py-1.5 text-right font-medium">Miktar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3EFE6] dark:divide-[#262520]">
              {statement.rows.slice(0, 12).map((row) => {
                const label =
                  row.islemTipi === 'emanet-birak'
                    ? 'Emanet Giriş'
                    : row.islemTipi === 'emanet-al'
                      ? 'Emanet İade'
                      : row.islemTipi === 'borc-ver'
                        ? 'Borç Verme'
                        : 'Borç Ödeme';
                return (
                  <tr key={row.id}>
                    <td className="font-mono-num py-1.5 pr-2 whitespace-nowrap">
                      {formatDate(row.tarih)}
                    </td>
                    <td className="py-1.5 pr-2">{label}</td>
                    <td className="py-1.5 pr-2">{row.turIsmi}</td>
                    <td className="font-mono-num py-1.5 text-right font-semibold whitespace-nowrap">
                      {formatMiktarWithBirim(row.miktar, row.takipSekli)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-[11px] text-[#6B665D] dark:text-[#A69F93]">
          Bu dönem için hareket kaydı bulunmuyor.
        </p>
      )}
    </div>
  );
};
