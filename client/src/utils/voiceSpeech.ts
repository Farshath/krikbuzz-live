/**
 * Pure browser-native Web Speech API helpers (Phase 11D — Voice Ask the Match).
 * Zero external dependencies, zero audio recording or upload to backend.
 */

export interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}

export interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

export function getSpeechRecognitionConstructor(
  target: unknown = typeof window !== 'undefined' ? window : undefined,
): SpeechRecognitionConstructor | null {
  if (!target || typeof target !== 'object') return null;
  const win = target as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isSpeechSynthesisSupported(
  target: unknown = typeof window !== 'undefined' ? window : undefined,
): boolean {
  if (!target || typeof target !== 'object') return false;
  const win = target as { speechSynthesis?: unknown; SpeechSynthesisUtterance?: unknown };
  return (
    typeof win.speechSynthesis === 'object' &&
    win.speechSynthesis !== null &&
    typeof win.SpeechSynthesisUtterance === 'function'
  );
}

/**
 * Improves spoken pronunciation of cricket notation WITHOUT changing any
 * numeric fact or modifying the displayed answer text.
 */
export function formatTextForSpeech(text: string): string {
  return text
    .replace(/\b(\d+)\/(\d+)\b/g, '$1 for $2')
    .replace(/\b(\d+)\.(\d+)\s*(ov|over|overs)\b/gi, '$1 point $2 $3')
    .replace(/\bCRR\b/g, 'current run rate')
    .replace(/\bRRR\b/g, 'required run rate')
    .replace(/\bLBW\b/g, 'L B W')
    .replace(/\s+/g, ' ')
    .trim();
}

export function mapSpeechErrorToMessage(errorCode: string): string | null {
  switch (errorCode) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Enable microphone access in browser settings or type your question.';
    case 'no-speech':
      return 'No speech detected. Tap the microphone and try speaking clearly.';
    case 'audio-capture':
      return 'No microphone was found on this device. You can still type your question.';
    case 'network':
      return 'Voice recognition requires an active internet connection.';
    default:
      return 'Voice input could not be completed. Please try again or type your question.';
  }
}

export function shouldShowOfflineOverUnavailable(
  isOffline: boolean,
  overBallCount: number,
  currentLegalBalls: number,
): boolean {
  return isOffline && overBallCount === 0 && currentLegalBalls > 0;
}
