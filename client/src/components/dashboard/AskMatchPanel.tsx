import {
  AlertCircle,
  Loader2,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { useCallback, useState, type KeyboardEvent } from 'react';
import { useVoiceAsk } from '../../hooks/useVoiceAsk';
import { extractApiErrorMessage } from '../../services/auth.service';
import { askMatchQuestion } from '../../services/match.service';

const MAX_QUESTION_LENGTH = 250;
const MAX_HISTORY_ITEMS = 20;

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'Who took the most wickets?',
  'What happened in the last over?',
  'What is the current score?',
];

interface AskHistoryItem {
  id: string;
  question: string;
  answer: string;
  cycleNumber: number;
  innings: number;
  lastSequence: number;
  supported: boolean;
}

interface AskMatchPanelProps {
  matchId: string;
  currentCycle: number;
  currentSequence: number;
  isOffline?: boolean;
}

export function AskMatchPanel({
  matchId,
  currentCycle,
  currentSequence,
  isOffline = false,
}: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [items, setItems] = useState<AskHistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleTranscript = useCallback((transcript: string) => {
    setQuestion(transcript.slice(0, MAX_QUESTION_LENGTH));
    setError(null);
  }, []);

  const voice = useVoiceAsk({
    onTranscript: handleTranscript,
    locale: 'en-IN',
    isOffline,
  });

  async function submitQuestion(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || isLoading || trimmed.length > MAX_QUESTION_LENGTH) {
      return;
    }

    if (voice.listeningState !== 'idle') {
      voice.cancelListening();
    }

    setIsLoading(true);
    setError(null);
    voice.clearVoiceError();
    try {
      const res = await askMatchQuestion(matchId, trimmed);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setQuestion('');
      setItems((prev) =>
        [
          {
            id,
            question: trimmed,
            answer: res.answer,
            cycleNumber: res.cycleNumber,
            innings: res.innings,
            lastSequence: res.lastSequence,
            supported: res.supported,
          },
          ...prev,
        ].slice(0, MAX_HISTORY_ITEMS),
      );

      if (voice.autoSpeak && voice.isSynthesisSupported) {
        voice.speak(id, res.answer);
      }
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Unable to answer right now. Please try again.'));
    } finally {
      setIsLoading(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void submitQuestion(question);
    }
  }

  const activeError = error ?? voice.voiceError;
  const isListening = voice.listeningState === 'listening';
  const isProcessingVoice = voice.listeningState === 'processing';

  return (
    <section
      aria-label="Ask the Match AI"
      className="overflow-hidden rounded-2xl border border-border-subtle bg-navy-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle/80 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-white">Ask the Match</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {voice.isSynthesisSupported ? (
            <button
              type="button"
              onClick={() => voice.setAutoSpeak((prev) => !prev)}
              aria-pressed={voice.autoSpeak}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                voice.autoSpeak
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-border-subtle bg-navy-850 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Volume2 className="h-3 w-3" aria-hidden="true" />
              Auto-speak {voice.autoSpeak ? 'on' : 'off'}
            </button>
          ) : null}
          <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
            Grounded AI
          </span>
          {items.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                voice.stopSpeaking();
                setItems([]);
                setError(null);
              }}
              aria-label="Clear conversation"
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border-subtle bg-navy-850 px-2 py-1 text-[10px] font-medium text-slate-300 hover:text-white focus-visible:outline-2 focus-visible:outline-emerald-400"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              Clear
            </button>
          ) : null}
        </div>
      </div>

      <div className="space-y-3 p-4 sm:p-5">
        {/* Suggested Question Chips */}
        <div className="flex flex-wrap gap-1.5" aria-label="Suggested questions">
          {SUGGESTED_QUESTIONS.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={isLoading}
              onClick={() => void submitQuestion(chip)}
              className="cursor-pointer rounded-full border border-border-subtle bg-navy-850 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-emerald-500/40 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-emerald-400"
            >
              {chip}
            </button>
          ))}
        </div>

        {/* Input Form + Voice Input */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <label htmlFor="ask-match-input" className="sr-only">
            Ask a question about this match
          </label>
          <input
            id="ask-match-input"
            type="text"
            value={question}
            maxLength={MAX_QUESTION_LENGTH}
            onChange={(e) => {
              setQuestion(e.target.value);
              if (error) setError(null);
              if (voice.voiceError) voice.clearVoiceError();
            }}
            onKeyDown={handleKeyDown}
            disabled={isLoading}
            placeholder={
              isListening
                ? 'Listening (en-IN)... speak now'
                : 'Ask about score, batters, bowlers, or overs...'
            }
            className="h-10 min-w-0 flex-1 rounded-xl border border-border-subtle bg-navy-950/70 px-3 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none sm:text-sm"
          />

          {isListening || isProcessingVoice ? (
            <>
              <button
                type="button"
                aria-label="Stop listening"
                onClick={voice.stopListening}
                className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-emerald-500/50 bg-emerald-500/20 text-emerald-300 transition-colors hover:bg-emerald-500/30 focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Cancel voice input"
                onClick={voice.cancelListening}
                className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border-subtle bg-navy-850 text-slate-300 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          ) : (
            <button
              type="button"
              aria-label={
                voice.isRecognitionSupported
                  ? 'Start voice question'
                  : 'Voice input not supported in this browser'
              }
              title={
                isOffline
                  ? 'Voice input unavailable offline'
                  : voice.isRecognitionSupported
                    ? 'Speak your question (English - India)'
                    : 'Voice input not supported in this browser'
              }
              disabled={isLoading || isOffline || !voice.isRecognitionSupported}
              onClick={voice.startListening}
              className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border-subtle bg-navy-850 text-slate-200 transition-colors hover:border-emerald-500/40 hover:text-emerald-300 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-emerald-400"
            >
              {voice.isRecognitionSupported ? (
                <Mic className="h-4 w-4" aria-hidden="true" />
              ) : (
                <MicOff className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          )}

          <button
            type="button"
            aria-label="Ask question"
            disabled={isLoading || question.trim().length === 0}
            onClick={() => void submitQuestion(question)}
            className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-emerald-500 text-navy-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-navy-800 disabled:text-slate-500 focus-visible:outline-2 focus-visible:outline-emerald-400"
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Live Voice Status & Privacy Note */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
          <span aria-live="polite">
            {isListening ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
                Listening (en-IN) — edit transcript or tap Send
              </span>
            ) : isProcessingVoice ? (
              <span className="font-medium text-emerald-300">Processing speech...</span>
            ) : isOffline ? (
              'Offline — voice input and Ask require connectivity.'
            ) : voice.isRecognitionSupported ? (
              'Voice uses your browser speech service (no audio stored or uploaded to Krikbuzz Live).'
            ) : (
              'Voice input is unsupported in this browser — typed questions work normally.'
            )}
          </span>
        </div>

        {activeError ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{activeError}</span>
          </div>
        ) : null}

        {/* Answers List (browser session only) */}
        <div aria-live="polite" className="max-h-60 space-y-2.5 overflow-y-auto">
          {items.length === 0 && !isLoading ? (
            <p className="rounded-xl border border-dashed border-border-subtle/80 bg-navy-950/40 px-3 py-4 text-center text-xs text-slate-400">
              Ask any question about the current simulated match. Answers are strictly grounded in live stored stats.
            </p>
          ) : (
            items.map((item) => {
              const isOlderCycle = item.cycleNumber !== currentCycle;
              const isEarlierBall = !isOlderCycle && currentSequence > item.lastSequence;
              const isSpeaking = voice.speakingId === item.id;
              return (
                <article
                  key={item.id}
                  className="rounded-xl border border-border-subtle/70 bg-navy-950/60 px-3 py-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 flex-1 font-semibold text-white">{item.question}</p>
                    {voice.isSynthesisSupported ? (
                      <button
                        type="button"
                        aria-label={isSpeaking ? 'Stop speaking answer' : 'Read answer aloud'}
                        aria-pressed={isSpeaking}
                        onClick={() => voice.speak(item.id, item.answer)}
                        className={`inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                          isSpeaking
                            ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                            : 'border-border-subtle bg-navy-850 text-slate-300 hover:text-white'
                        }`}
                      >
                        {isSpeaking ? (
                          <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    ) : null}
                  </div>
                  <p
                    className={`mt-1 leading-relaxed ${
                      item.supported ? 'text-slate-200' : 'text-amber-200'
                    }`}
                  >
                    {item.answer}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-500 tabular-nums">
                    <span>
                      Inns {item.innings} · Seq #{item.lastSequence}
                    </span>
                    {isOlderCycle ? (
                      <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-amber-200">
                        Previous match cycle ({item.cycleNumber})
                      </span>
                    ) : isEarlierBall ? (
                      <span className="rounded border border-border-subtle bg-navy-850 px-1.5 py-0.5 text-slate-400">
                        Earlier snapshot
                      </span>
                    ) : null}
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}
