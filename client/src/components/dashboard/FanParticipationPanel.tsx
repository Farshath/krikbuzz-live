import { CheckCircle2, Clock, Info, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { MyParticipationResponse, ParticipationActivity } from '../../types/match';

interface FanParticipationPanelProps {
  isAuthenticated: boolean;
  participation: MyParticipationResponse | null;
  isLoading: boolean;
  submittingKey: string | null;
  feedback: { tone: 'success' | 'error'; text: string } | null;
  onParticipate: (activity: ParticipationActivity) => void;
}

export function FanParticipationPanel({
  isAuthenticated,
  participation,
  isLoading,
  submittingKey,
  feedback,
  onParticipate,
}: FanParticipationPanelProps) {
  return (
    <div className="space-y-4">
      <section
        aria-label="Free fan participation"
        className="rounded-2xl border border-border-subtle bg-navy-900 p-4 sm:p-5"
      >
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-white">Fan Participation</h2>
        </div>

        <p className="mt-2 flex items-start gap-2 rounded-xl border border-border-subtle/70 bg-navy-950/50 px-3 py-2 text-xs text-slate-300">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
          <span>
            100% free activity — achievement points have no monetary or redeemable value.
          </span>
        </p>

        {!isAuthenticated ? (
          <div className="mt-4 rounded-xl border border-border-subtle/70 bg-navy-950/40 p-4 text-center">
            <p className="text-sm font-medium text-white">Join the match leaderboard</p>
            <p className="mt-1 text-xs text-slate-400">
              Sign in or create a free fan account to check in and track your participation points.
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
          <div className="mt-4 space-y-2.5" aria-busy="true">
            <div className="h-16 animate-pulse rounded-xl bg-navy-850" />
            <div className="h-12 animate-pulse rounded-xl bg-navy-850" />
          </div>
        ) : participation ? (
          <div className="mt-4 space-y-4">
            {/* Personal Rank Card */}
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-border-subtle/70 bg-navy-950/60 px-2 py-2.5">
                <dt className="text-[11px] text-slate-400">Your Rank</dt>
                <dd className="mt-0.5 text-base font-bold text-white tabular-nums">
                  {participation.rank !== null ? `#${participation.rank}` : '—'}
                </dd>
              </div>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-950/60 px-2 py-2.5">
                <dt className="text-[11px] text-slate-400">Points</dt>
                <dd className="mt-0.5 text-base font-bold text-emerald-300 tabular-nums">
                  {participation.totalPoints}
                </dd>
              </div>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-950/60 px-2 py-2.5">
                <dt className="text-[11px] text-slate-400">Activities</dt>
                <dd className="mt-0.5 text-base font-bold text-white tabular-nums">
                  {participation.participationCount}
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

            {/* Available Free Activities */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-300">
                Cycle {participation.cycleNumber} Activities
              </h3>
              {participation.availableActivities.map((activity) => {
                const key = `${activity.type}:${activity.inningsNumber ?? 'cycle'}`;
                const isSubmitting = submittingKey === key;
                const isDisabled = activity.completed || !activity.available || submittingKey !== null;

                return (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border-subtle/70 bg-navy-950/50 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-slate-100 sm:text-sm">
                        {activity.label}
                      </p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        +{activity.points} pts · Free
                      </p>
                    </div>

                    {activity.completed ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Claimed
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={isDisabled}
                        onClick={() => onParticipate(activity)}
                        className="inline-flex min-h-[34px] shrink-0 cursor-pointer items-center rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-navy-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-navy-800 disabled:text-slate-500 focus-visible:outline-2 focus-visible:outline-emerald-400"
                      >
                        {isSubmitting
                          ? 'Saving...'
                          : activity.available
                            ? 'Participate'
                            : 'Locked'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      {/* Personal Participation History */}
      {isAuthenticated && participation ? (
        <section
          aria-label="Your participation history"
          className="rounded-2xl border border-border-subtle bg-navy-900 p-4 sm:p-5"
        >
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-white">Your History</h2>
          </div>

          {participation.history.length === 0 ? (
            <p className="mt-3 text-xs text-slate-400">
              Your free match participation records will appear here.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-border-subtle/50">
              {participation.history.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-100">
                      {item.note ?? item.type.replace(/_/g, ' ')}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Cycle {item.cycleNumber} · {new Date(item.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <span className="shrink-0 font-semibold text-emerald-300 tabular-nums">
                    +{item.pointsAwarded} pts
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
