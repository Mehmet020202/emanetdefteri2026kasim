export interface BrowserSpeechRecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: {
      transcript: string;
      confidence?: number;
    };
  }>;
}

export interface BrowserSpeechRecognitionErrorEvent {
  error: string;
  message?: string;
}

export interface BrowserSpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  onresult: ((event: BrowserSpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognitionInstance;

interface WindowWithSpeech {
  SpeechRecognition?: BrowserSpeechRecognitionConstructor;
  webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  speechSynthesis?: SpeechSynthesis;
}

function getSpeechGlobal(): WindowWithSpeech {
  if (typeof window === 'undefined') return {};
  return window as unknown as WindowWithSpeech;
}

export function getSpeechRecognitionConstructor(
  target: WindowWithSpeech = getSpeechGlobal(),
): BrowserSpeechRecognitionConstructor | null {
  return target.SpeechRecognition || target.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(target?: WindowWithSpeech): boolean {
  return Boolean(getSpeechRecognitionConstructor(target));
}

export function isSpeechSynthesisSupported(target: WindowWithSpeech = getSpeechGlobal()): boolean {
  return Boolean(target.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined');
}

export function mapSpeechErrorToTurkish(errorCode: string): string {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Mikrofon erişim izni verilmedi. Lütfen tarayıcı izinlerinden mikrofonu etkinleştirin.';
    case 'no-speech':
      return 'Ses algılanamadı. Lütfen mikrofona daha net konuşun ve tekrar deneyin.';
    case 'audio-capture':
      return 'Mikrofon cihazı bulunamadı veya şu anda başka bir uygulama tarafından kullanılıyor.';
    case 'network':
      return 'Ses tanıma servisi için ağ bağlantısı sağlanamadı.';
    case 'aborted':
      return 'Sesli dinleme durduruldu.';
    default:
      return 'Ses komutu algılanırken bir hata oluştu. Lütfen yazılı giriş veya tekrar deneme yapın.';
  }
}

export interface VoiceRecognitionSession {
  stop: () => void;
  abort: () => void;
}

export function startTurkishVoiceRecognition(
  callbacks: {
    onInterim?: (text: string) => void;
    onFinal: (text: string) => void;
    onError: (message: string) => void;
    onEnd?: () => void;
  },
  customConstructor?: BrowserSpeechRecognitionConstructor | null,
): VoiceRecognitionSession {
  const Ctor =
    customConstructor !== undefined ? customConstructor : getSpeechRecognitionConstructor();

  if (!Ctor) {
    throw new Error(
      'Bu tarayıcı Türkçe ses tanıma özelliğini (Web Speech API) desteklemiyor. Komutlarınızı yazılı olarak girebilirsiniz.',
    );
  }

  const recognition = new Ctor();
  recognition.lang = 'tr-TR';
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let finalizedText = '';
  let deliveredFinal = false;

  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const transcript = result?.[0]?.transcript || '';
      if (result?.isFinal) {
        finalizedText = `${finalizedText} ${transcript}`.trim();
      } else {
        interim = `${interim} ${transcript}`.trim();
      }
    }

    if (interim && callbacks.onInterim) {
      callbacks.onInterim(`${finalizedText} ${interim}`.trim());
    }

    if (finalizedText && !deliveredFinal) {
      deliveredFinal = true;
      callbacks.onFinal(finalizedText);
    }
  };

  recognition.onerror = (event) => {
    callbacks.onError(mapSpeechErrorToTurkish(event.error));
  };

  recognition.onend = () => {
    if (finalizedText && !deliveredFinal) {
      deliveredFinal = true;
      callbacks.onFinal(finalizedText);
    }
    callbacks.onEnd?.();
  };

  recognition.start();

  return {
    stop: () => recognition.stop(),
    abort: () => (recognition.abort ? recognition.abort() : recognition.stop()),
  };
}

export function stopTurkishSpeech(target: WindowWithSpeech = getSpeechGlobal()): void {
  if (!target.speechSynthesis) return;
  target.speechSynthesis.cancel();
}

export function speakTurkishText(
  rawText: string,
  callbacks?: {
    onStart?: () => void;
    onEnd?: () => void;
    onError?: () => void;
  },
  target: WindowWithSpeech = getSpeechGlobal(),
): boolean {
  if (!isSpeechSynthesisSupported(target)) {
    return false;
  }

  const cleanText = rawText
    .replace(/[•✅⚠️❌]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanText) return false;

  const synthesis = target.speechSynthesis!;
  synthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(cleanText);
  utterance.lang = 'tr-TR';
  utterance.rate = 1;

  const voices = typeof synthesis.getVoices === 'function' ? synthesis.getVoices() : [];
  const turkishVoice =
    voices.find((v) => v.lang.toLowerCase() === 'tr-tr') ||
    voices.find((v) => v.lang.toLowerCase().startsWith('tr'));
  if (turkishVoice) {
    utterance.voice = turkishVoice;
  }

  utterance.onstart = () => callbacks?.onStart?.();
  utterance.onend = () => callbacks?.onEnd?.();
  utterance.onerror = () => callbacks?.onError?.();

  synthesis.speak(utterance);
  return true;
}
