import { useCallback, useEffect, useRef, useState } from 'react';
import {
  formatTextForSpeech,
  getSpeechRecognitionConstructor,
  isSpeechSynthesisSupported,
  mapSpeechErrorToMessage,
  type SpeechRecognitionLike,
} from '../utils/voiceSpeech';

export type VoiceListeningState = 'idle' | 'listening' | 'processing';

interface UseVoiceAskOptions {
  onTranscript: (transcript: string, isFinal: boolean) => void;
  locale?: string;
  isOffline?: boolean;
}

export function useVoiceAsk({
  onTranscript,
  locale = 'en-IN',
  isOffline = false,
}: UseVoiceAskOptions) {
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const cancelledRef = useRef(false);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const isRecognitionSupported = getSpeechRecognitionConstructor() !== null;
  const isSynthesisSupported = isSpeechSynthesisSupported();

  const [listeningState, setListeningState] = useState<VoiceListeningState>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(false);

  const stopSpeaking = useCallback(() => {
    if (isSpeechSynthesisSupported()) {
      window.speechSynthesis.cancel();
    }
    setSpeakingId(null);
  }, []);

  const destroyRecognition = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec) return;
    rec.onstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    recognitionRef.current = null;
  }, []);

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec) return;
    cancelledRef.current = false;
    setListeningState('processing');
    try {
      rec.stop();
    } catch {
      destroyRecognition();
      setListeningState('idle');
    }
  }, [destroyRecognition]);

  const cancelListening = useCallback(() => {
    const rec = recognitionRef.current;
    cancelledRef.current = true;
    setVoiceError(null);
    setListeningState('idle');
    if (!rec) return;
    try {
      rec.abort();
    } catch {
      // Ignore abort errors on already-stopped recognition instances.
    } finally {
      destroyRecognition();
    }
  }, [destroyRecognition]);

  const startListening = useCallback(() => {
    setVoiceError(null);
    if (isOffline) {
      setVoiceError('Voice input is unavailable while offline. Reconnect to ask a question.');
      return;
    }

    const RecognitionCtor = getSpeechRecognitionConstructor();
    if (!RecognitionCtor) {
      setVoiceError('Voice input is not supported in this browser. Please type your question.');
      return;
    }

    // Never allow overlapping sessions or speech during dictation.
    stopSpeaking();
    cancelListening();
    cancelledRef.current = false;

    const recognition = new RecognitionCtor();
    recognition.lang = locale;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    recognitionRef.current = recognition;

    recognition.onstart = () => {
      setListeningState('listening');
    };

    recognition.onresult = (event) => {
      if (cancelledRef.current) return;
      let transcript = '';
      let isFinal = false;
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        transcript += result[0].transcript;
        if (result.isFinal) {
          isFinal = true;
        }
      }
      const cleaned = transcript.trim();
      if (cleaned) {
        onTranscriptRef.current(cleaned, isFinal);
      }
    };

    recognition.onerror = (event) => {
      if (cancelledRef.current) return;
      const friendly = mapSpeechErrorToMessage(event.error);
      if (friendly) {
        setVoiceError(friendly);
      }
    };

    recognition.onend = () => {
      destroyRecognition();
      setListeningState('idle');
    };

    try {
      recognition.start();
    } catch {
      destroyRecognition();
      setListeningState('idle');
      setVoiceError('Could not start the microphone. Please try again or type your question.');
    }
  }, [cancelListening, destroyRecognition, isOffline, locale, stopSpeaking]);

  const speak = useCallback(
    (id: string, text: string) => {
      if (!isSpeechSynthesisSupported()) {
        setVoiceError('Spoken answers are not supported in this browser.');
        return;
      }
      const trimmed = text.trim();
      if (!trimmed) return;

      // Clicking the active answer toggles playback off.
      if (speakingId === id) {
        stopSpeaking();
        return;
      }

      // Stop any ongoing speech to prevent overlap.
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(formatTextForSpeech(trimmed));
      utterance.lang = locale;
      utterance.onend = () => setSpeakingId((curr) => (curr === id ? null : curr));
      utterance.onerror = () => setSpeakingId((curr) => (curr === id ? null : curr));
      setSpeakingId(id);
      window.speechSynthesis.speak(utterance);
    },
    [locale, speakingId, stopSpeaking],
  );

  // Stop recognition and speech cleanly on unmount.
  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      const rec = recognitionRef.current;
      if (rec) {
        try {
          rec.abort();
        } catch {
          // Ignore unmount cleanup errors.
        }
        destroyRecognition();
      }
      if (isSpeechSynthesisSupported()) {
        window.speechSynthesis.cancel();
      }
    };
  }, [destroyRecognition]);

  return {
    isRecognitionSupported,
    isSynthesisSupported,
    listeningState,
    voiceError,
    speakingId,
    autoSpeak,
    setAutoSpeak,
    startListening,
    stopListening,
    cancelListening,
    speak,
    stopSpeaking,
    clearVoiceError: useCallback(() => setVoiceError(null), []),
  };
}
