import { CheckCircle2, Clock, Info, Lock, Target } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { MyPredictionsResponse, PredictionBucketLabel } from '../../types/match';

interface PredictionPanelProps {
  isAuthenticated: boolean;
  data: MyPredictionsResponse | null;
  isLoading: boolean;
  isSubmitting: boolean;
  feedback: { tone: 'success' | 'error'; text: string } | null;
  onSubmit: (payload: { innings: 1 | 2; over: number; bucket: PredictionBucketLabel }) => void;
}

const BUCKET_OPTIONS: Array<{ value: PredictionBucketLabel; label: string; caption: string }> = [
  { value: '0-5', label: '0–5 runs', caption: 'Tight over' },
  { value: '6-10', label: '6–10 runs', caption: 'Balanced over' },
  { value: '11+', label: '11+ runs', caption: 'Big over' },
];

export function PredictionPanel({
  isAuthenticated,
  data,
  isLoading,
  isSubmitting,
  feedback,
  onSubmit,
}: PredictionPanelProps) {
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucketLabel>('6-10');

  const nextOver = data?.nextOpenOver ?? null;
  const existing = data?.nextOpenPrediction ?? null;

  return (
    <div className="space-y-4">
      <section
        aria-label="Next over run prediction"
        className="rounded-2xl border border-border-subtle bg-navy-900 p-4 sm:p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-white">Predict Next Over</h2>
          </div>
          {nextOver ? (
            <span className="rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-300 tabular-nums">
              Inn {nextOver.innings} · Over {nextOver.over}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-navy-850 px-2 py-0.5 text-[11px] text-slate-300">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Closed
            </span>
          )}
        </div>

        <p className="mt-2 flex items-start gap-2 rounded-xl border border-border-subtle/70 bg-navy-950/50 px-3 py-2 text-xs text-slate-300">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
          <span>
            Free cricket prediction game (no cash or redeemable prizes). Exact range:
            <strong className="text-emerald-300"> +10 pts</strong> · Adjacent:
            <strong className="text-slate-100"> +3 pts</strong> · Other: 0 pts.
          </span>
        </p>

        {!isAuthenticated ? (
          <div className="mt-4 rounded-xl border border-border-subtle/70 bg-navy-950/40 p-4 text-center">
            <p className="text-sm font-medium text-white">Sign in to predict the next over</p>
            <p className="mt-1 text-xs text-slate-400">
              Pick the run range before the over starts and climb the live prediction leaderboard.
            </p>
            <div className="mt-3.5 flex items-center justify-center gap-2">
              <Link
                to="/login"
                className="inline-flex min-h-[38px] items-center rounded-lg border border-border-subtle bg-navy-850 px-3.5 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:border-slate-500 focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                Log in
              </Link>
              <Link
                to="/signup"
                className="inline-flex min-h-[38px] items-center rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-navy-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                Sign up
              </Link>
            </div>
          </div>
        ) : isLoading ? (
          <div className="mt-4 space-y-2.5" aria-busy="true" aria-label="Loading prediction game">
            <div className="h-16 animate-pulse rounded-xl bg-navy-850" />
            <div className="h-12 animate-pulse rounded-xl bg-navy-850" />
          </div>
        ) : data ? (
          <div className="mt-4 space-y-4">
            {/* Personal Official M4 Rank Card */}
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-border-subtle/70 bg-navy-950/60 px-2 py-2.5">
                <dt className="text-[11px] text-slate-400">Rank</dt>
                <dd className="mt-0.5 text-base font-bold text-white tabular-nums">
                  {data.rank !== null ? `#${data.rank}` : '—'}
                </dd>
              </div>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-950/60 px-2 py-2.5">
                <dt className="text-[11px] text-slate-400">Points</dt>
                <dd className="mt-0.5 text-base font-bold text-emerald-300 tabular-nums">
                  {data.totalPoints}
                </dd>
              </div>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-950/60 px-2 py-2.5">
                <dt className="text-[11px] text-slate-400">Scored</dt>
                <dd className="mt-0.5 text-base font-bold text-white tabular-nums">
                  {data.predictionCount}
                </dd>
              </div>
            </dl>

            {feedback ? (
              <div
                role={feedback.tone === 'error' ? 'alert' : 'status'}
                aria-live="polite"
                className={`rounded-lg border px-3 py-2 text-xs ${
                  feedback.tone === 'success'
                    ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-200'
                    : 'border-rose-500/35 bg-rose-500/12 text-rose-200'
                }`}
              >
                {feedback.text}
              </div>
            ) : null}

            {!nextOver ? (
              <div className="rounded-xl border border-border-subtle/70 bg-navy-950/40 px-3.5 py-3 text-xs text-slate-300">
                <p className="flex items-center gap-1.5 font-medium text-white">
                  <Lock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  Predictions are locked for this innings
                </p>
                <p className="mt-1 text-slate-400">
                  The next prediction window will open automatically when the next innings or match
                  cycle starts.
                </p>
              </div>
            ) : existing ? (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-3 text-xs">
                <p className="flex items-center gap-1.5 font-semibold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Prediction locked in for Inn {existing.innings}, Over {existing.over}
                </p>
                <p className="mt-1 text-slate-200">
                  Your pick: <strong className="text-white">{existing.bucket} runs</strong>. Points
                  are awarded automatically when the over finishes.
                </p>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!isSubmitting) {
                    onSubmit({
                      innings: nextOver.innings,
                      over: nextOver.over,
                      bucket: selectedBucket,
                    });
                  }
                }}
                className="space-y-3"
              >
                <p className="text-xs text-slate-400">
                  {data.currentOver !== null ? (
                    <>
                      Over {data.currentOver} is in progress (locked). Predict runs for{' '}
                      <strong className="text-slate-100">
                        Innings {nextOver.innings}, Over {nextOver.over}
                      </strong>
                      :
                    </>
                  ) : (
                    <>
                      Predict runs for{' '}
                      <strong className="text-slate-100">
                        Innings {nextOver.innings}, Over {nextOver.over}
                      </strong>
                      :
                    </>
                  )}
                </p>

                <fieldset>
                  <legend className="sr-only">Select run range for the next over</legend>
                  <div className="grid grid-cols-3 gap-2">
                    {BUCKET_OPTIONS.map((option) => {
                      const isSelected = selectedBucket === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setSelectedBucket(option.value)}
                          className={`flex min-h-[56px] cursor-pointer flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                            isSelected
                              ? 'border-emerald-500/60 bg-emerald-500/18 text-emerald-200'
                              : 'border-border-subtle bg-navy-950/60 text-slate-300 hover:border-slate-500 hover:text-white'
                          }`}
                        >
                          <span className="text-xs font-bold tabular-nums sm:text-sm">
                            {option.label}
                          </span>
                          <span className="mt-0.5 text-[10px] text-slate-400">
                            {option.caption}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-navy-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-navy-800 disabled:text-slate-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                >
                  {isSubmitting
                    ? 'Submitting prediction...'
                    : `Submit ${selectedBucket} for Over ${nextOver.over}`}
                </button>
              </form>
            )}
          </div>
        ) : null}
      </section>

      {/* Personal Prediction History */}
      {isAuthenticated && data ? (
        <section
          aria-label="Your prediction history"
          className="rounded-2xl border border-border-subtle bg-navy-900 p-4 sm:p-5"
        >
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-white">Prediction History</h2>
          </div>

          {data.history.length === 0 ? (
            <p className="mt-3 text-xs text-slate-400">
              Your over predictions and scored results will appear here.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-border-subtle/50">
              {data.history.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-100 tabular-nums">
                      C{item.cycleNumber} · Inn {item.innings}, Ov {item.over} · Pick:{' '}
                      <span className="text-white">{item.bucket}</span>
                    </p>
                    <p className="text-[11px] text-slate-400 tabular-nums">
                      {item.status === 'PENDING'
                        ? 'Awaiting over completion'
                        : item.status === 'VOID'
                          ? 'Void (over not played)'
                          : `Actual: ${item.actualRuns} runs (${item.actualBucket})`}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                      item.status === 'PENDING'
                        ? 'border-amber-500/35 bg-amber-500/12 text-amber-200'
                        : item.status === 'VOID'
                          ? 'border-border-subtle bg-navy-850 text-slate-400'
                          : item.pointsAwarded === 10
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                            : item.pointsAwarded === 3
                              ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                              : 'border-border-subtle bg-navy-850 text-slate-300'
                    }`}
                  >
                    {item.status === 'PENDING'
                      ? 'Pending'
                      : item.status === 'VOID'
                        ? 'Void'
                        : `+${item.pointsAwarded} pts`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
