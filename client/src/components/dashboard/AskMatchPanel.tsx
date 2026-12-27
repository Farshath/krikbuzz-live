import { AlertCircle, Loader2, Send, Sparkles, Trash2 } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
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
}

export function AskMatchPanel({
  matchId,
  currentCycle,
  currentSequence,
}: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [items, setItems] = useState<AskHistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submitQuestion(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || isLoading || trimmed.length > MAX_QUESTION_LENGTH) {
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const res = await askMatchQuestion(matchId, trimmed);
      setQuestion('');
      setItems((prev) => [
        {
          id: `${Date.now()}-${prev.length}`,
          question: trimmed,
          answer: res.answer,
          cycleNumber: res.cycleNumber,
          innings: res.innings,
          lastSequence: res.lastSequence,
          supported: res.supported,
        },
        ...prev,
      ].slice(0, MAX_HISTORY_ITEMS));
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

  return (
    <section
      aria-label="Ask the Match AI"
      className="overflow-hidden rounded-2xl border border-border-subtle bg-navy-900"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-subtle/80 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-white">Ask the Match</h2>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
            Grounded AI
          </span>
          {items.length > 0 ? (
            <button
              type="button"
              onClick={() => {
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

        {/* Input Form */}
        <div className="flex items-center gap-2">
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
            }}
            onKeyDown={handleKeyDown}
            disabled={isLoading}
            placeholder="Ask about score, batters, bowlers, or overs..."
            className="h-10 min-w-0 flex-1 rounded-xl border border-border-subtle bg-navy-950/70 px-3 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none sm:text-sm"
          />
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

        {error ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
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
              return (
                <article
                  key={item.id}
                  className="rounded-xl border border-border-subtle/70 bg-navy-950/60 px-3 py-2.5 text-xs"
                >
                  <p className="font-semibold text-white">{item.question}</p>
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
