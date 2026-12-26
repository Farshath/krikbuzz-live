import { AlertCircle, Medal, RefreshCw, Trophy, Users } from 'lucide-react';
import type { LeaderboardCategory, LeaderboardResponse } from '../../types/match';

interface LeaderboardCardProps {
  leaderboard: LeaderboardResponse | null;
  currentUserId: string | null;
  category: LeaderboardCategory;
  onCategoryChange: (category: LeaderboardCategory) => void;
  scope: 'current' | 'all';
  onScopeChange: (scope: 'current' | 'all') => void;
  isLoading: boolean;
  errorMessage: string | null;
  onRetry: () => void;
  isLiveConnected: boolean;
}

function getRankBadgeClass(rank: number): string {
  if (rank === 1) {
    return 'border-amber-400/50 bg-amber-400/15 text-amber-300';
  }
  if (rank === 2) {
    return 'border-slate-300/40 bg-slate-300/12 text-slate-200';
  }
  if (rank === 3) {
    return 'border-orange-400/45 bg-orange-400/12 text-orange-300';
  }
  return 'border-border-subtle bg-navy-850 text-slate-300';
}

export function LeaderboardCard({
  leaderboard,
  currentUserId,
  category,
  onCategoryChange,
  scope,
  onScopeChange,
  isLoading,
  errorMessage,
  onRetry,
  isLiveConnected,
}: LeaderboardCardProps) {
  return (
    <section
      aria-label="Live fan leaderboard"
      className="overflow-hidden rounded-2xl border border-border-subtle bg-navy-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle/80 px-4 py-3.5 sm:px-5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/35 bg-emerald-500/12 text-emerald-400">
            <Trophy className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-white sm:text-base">
                {category === 'predictions' ? 'Prediction Leaderboard' : 'Achievement Leaderboard'}
              </h2>
              {isLiveConnected ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                  Live
                </span>
              ) : null}
            </div>
            <p className="text-xs text-slate-400">
              {leaderboard
                ? scope === 'current'
                  ? `Cycle ${leaderboard.cycleNumber} · ${leaderboard.totalParticipants} ${leaderboard.totalParticipants === 1 ? 'fan' : 'fans'}`
                  : `All cycles · ${leaderboard.totalParticipants} ${leaderboard.totalParticipants === 1 ? 'fan' : 'fans'}`
                : category === 'predictions'
                  ? 'Official over prediction rankings'
                  : 'Optional free activity rankings'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Leaderboard category"
            className="inline-flex rounded-lg border border-border-subtle bg-navy-950/70 p-0.5"
          >
            <button
              type="button"
              onClick={() => onCategoryChange('predictions')}
              aria-pressed={category === 'predictions'}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                category === 'predictions'
                  ? 'bg-emerald-500/18 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Predictions
            </button>
            <button
              type="button"
              onClick={() => onCategoryChange('achievements')}
              aria-pressed={category === 'achievements'}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                category === 'achievements'
                  ? 'bg-emerald-500/18 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Achievements
            </button>
          </div>

          <div
            role="group"
            aria-label="Leaderboard scope"
            className="inline-flex rounded-lg border border-border-subtle bg-navy-950/70 p-0.5"
          >
            <button
              type="button"
              onClick={() => onScopeChange('current')}
              aria-pressed={scope === 'current'}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                scope === 'current'
                  ? 'bg-emerald-500/18 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Current Cycle
            </button>
            <button
              type="button"
              onClick={() => onScopeChange('all')}
              aria-pressed={scope === 'all'}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                scope === 'all'
                  ? 'bg-emerald-500/18 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              All Cycles
            </button>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-2.5 p-4 sm:p-5" aria-busy="true" aria-label="Loading leaderboard">
          {[1, 2, 3, 4].map((row) => (
            <div
              key={row}
              className="h-12 animate-pulse rounded-xl border border-border-subtle/50 bg-navy-850"
            />
          ))}
        </div>
      ) : errorMessage ? (
        <div role="alert" className="p-6 text-center">
          <AlertCircle className="mx-auto h-7 w-7 text-rose-400" aria-hidden="true" />
          <p className="mt-2 text-sm text-slate-300">{errorMessage}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-navy-850 px-3.5 py-2 text-xs font-medium text-slate-100 transition-colors hover:border-slate-500 focus-visible:outline-2 focus-visible:outline-emerald-400"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Try again
          </button>
        </div>
      ) : !leaderboard || leaderboard.entries.length === 0 ? (
        <div className="px-5 py-10 text-center">
          <Users className="mx-auto h-8 w-8 text-slate-500" aria-hidden="true" />
          <h3 className="mt-3 text-sm font-semibold text-white">No entries yet</h3>
          <p className="mx-auto mt-1 max-w-sm text-xs text-slate-400">
            {category === 'predictions'
              ? 'Predict the next over run range before it starts to appear on the official leaderboard.'
              : 'Be the first fan to check in for this match cycle and earn free achievement points.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[300px] text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-border-subtle/60 bg-navy-950/40 text-xs font-medium text-slate-400">
                <th scope="col" className="w-16 py-2.5 pr-2 pl-4 sm:pl-5">
                  Rank
                </th>
                <th scope="col" className="px-2 py-2.5">
                  Fan
                </th>
                <th scope="col" className="w-20 px-2 py-2.5 text-right">
                  Activities
                </th>
                <th scope="col" className="w-20 py-2.5 pr-4 pl-2 text-right sm:pr-5">
                  Points
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle/50">
              {leaderboard.entries.map((entry) => {
                const isCurrentUser = currentUserId !== null && entry.userId === currentUserId;
                return (
                  <tr
                    key={entry.userId}
                    className={
                      isCurrentUser
                        ? 'bg-emerald-500/[0.08]'
                        : entry.rank <= 3
                          ? 'bg-navy-850/35'
                          : 'bg-transparent'
                    }
                  >
                    <td className="py-2.5 pr-2 pl-4 sm:pl-5">
                      <span
                        className={`inline-flex h-7 min-w-[1.75rem] items-center justify-center gap-1 rounded-full border px-2 text-xs font-bold tabular-nums ${getRankBadgeClass(entry.rank)}`}
                      >
                        {entry.rank <= 3 ? (
                          <Medal className="h-3 w-3 shrink-0" aria-hidden="true" />
                        ) : null}
                        {entry.rank}
                      </span>
                    </td>
                    <td className="max-w-[160px] px-2 py-2.5 sm:max-w-[260px]">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium text-white">
                          {entry.displayName}
                        </span>
                        {isCurrentUser ? (
                          <span className="shrink-0 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 uppercase">
                            You
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right text-slate-300 tabular-nums">
                      {entry.participationCount}
                    </td>
                    <td className="py-2.5 pr-4 pl-2 text-right font-semibold text-emerald-300 tabular-nums sm:pr-5">
                      {entry.totalPoints}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
