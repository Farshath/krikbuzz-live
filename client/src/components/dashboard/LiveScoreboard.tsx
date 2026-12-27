import { MapPin } from 'lucide-react';
import type { ConnectionUiStatus, ScoreboardSnapshot } from '../../types/match';
import {
  buildMatchSituationText,
  formatRequiredRunRate,
} from '../../utils/cricketFormatters';
import { ConnectionBadge } from './ConnectionBadge';
import { MatchSituation } from './MatchSituation';
import { TeamCrest } from './TeamCrest';

interface LiveScoreboardProps {
  snapshot: ScoreboardSnapshot;
  connectionStatus: ConnectionUiStatus;
  scoreBumpKey: number;
  recoveryBatchCount: number;
}

export function LiveScoreboard({
  snapshot,
  connectionStatus,
  scoreBumpKey,
  recoveryBatchCount,
}: LiveScoreboardProps) {
  const ballsRemaining =
    snapshot.ballsRemaining ?? Math.max(0, snapshot.oversPerInnings * 6 - snapshot.legalBalls);
  const runsRequired =
    snapshot.runsRequired ??
    (snapshot.target !== null ? Math.max(0, snapshot.target - snapshot.totalRuns) : null);
  const rrr =
    snapshot.requiredRunRate ??
    formatRequiredRunRate(snapshot.target, snapshot.totalRuns, ballsRemaining);

  const situationText = buildMatchSituationText({
    status: snapshot.status,
    inningsNumber: snapshot.inningsNumber,
    battingTeamName: snapshot.battingTeam.name,
    totalRuns: snapshot.totalRuns,
    legalBalls: snapshot.legalBalls,
    oversPerInnings: snapshot.oversPerInnings,
    target: snapshot.target,
    result: snapshot.result,
  });

  const isCompleted = snapshot.status === 'COMPLETED';
  const isChasing = snapshot.inningsNumber === 2 && snapshot.target !== null && !isCompleted;

  return (
    <section
      aria-label="Live match scoreboard"
      className="relative overflow-hidden rounded-2xl border border-border-subtle bg-navy-900 p-4 sm:p-6"
    >
      {/* Subtle cricket pitch & boundary line motif */}
      <svg
        aria-hidden="true"
        viewBox="0 0 400 220"
        fill="none"
        className="pointer-events-none absolute -right-12 -bottom-16 h-64 w-96 text-emerald-500/[0.06]"
      >
        <ellipse cx="220" cy="140" rx="170" ry="110" stroke="currentColor" strokeWidth="1.5" />
        <ellipse
          cx="220"
          cy="140"
          rx="115"
          ry="74"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeDasharray="6 6"
        />
        <rect x="200" y="96" width="40" height="88" rx="4" stroke="currentColor" strokeWidth="1.5" />
      </svg>

      <div className="relative z-10 flex flex-col gap-4">
        {/* Meta row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="rounded border border-border-subtle bg-navy-850 px-2 py-0.5 font-semibold text-slate-200">
              {snapshot.format}
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              {snapshot.venue}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {snapshot.inningsNumber === 1 ? '1st Innings' : '2nd Innings'}
            </span>
            <span className="hidden rounded border border-border-subtle/80 bg-navy-950/60 px-1.5 py-0.5 text-[11px] text-slate-400 sm:inline">
              Simulated Demo Match
            </span>
          </div>

          <ConnectionBadge status={connectionStatus} />
        </div>

        {/* Teams & Hero Score */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-center">
          {/* Batting team + primary score */}
          <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap sm:gap-4 md:col-span-7 md:justify-start md:gap-5">
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
              <TeamCrest
                shortName={snapshot.battingTeam.shortName}
                teamName={snapshot.battingTeam.name}
                size="lg"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <span className="text-xs font-semibold tracking-wider text-emerald-400 uppercase">
                    {snapshot.battingTeam.shortName}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      isCompleted
                        ? 'bg-slate-700/60 text-slate-200'
                        : 'bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    {isCompleted ? 'Final' : 'Batting'}
                  </span>
                </div>
                <h1 className="truncate text-base leading-tight font-semibold tracking-tight text-white min-[360px]:text-lg sm:text-2xl">
                  {snapshot.battingTeam.name}
                </h1>
              </div>
            </div>

            <div className="shrink-0 text-right md:ml-auto md:text-left">
              <p
                key={scoreBumpKey}
                aria-live="polite"
                aria-atomic="true"
                className={`text-2xl font-bold tracking-tight text-white tabular-nums min-[360px]:text-3xl sm:text-5xl lg:text-6xl ${
                  scoreBumpKey > 0 ? 'kb-score-bump' : ''
                }`}
              >
                {snapshot.totalRuns}/{snapshot.wickets}
              </p>
              <p className="mt-0.5 text-xs font-medium text-slate-300 tabular-nums sm:text-sm">
                {snapshot.overs} <span className="text-slate-400">/ {snapshot.oversPerInnings} ov</span>
              </p>
            </div>
          </div>

          {/* Bowling / opposition summary */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle/80 bg-navy-950/60 px-3.5 py-3 md:col-span-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <TeamCrest
                shortName={snapshot.bowlingTeam.shortName}
                teamName={snapshot.bowlingTeam.name}
                size="sm"
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-100">
                  {snapshot.bowlingTeam.name}
                </p>
                <p className="text-xs text-slate-400">
                  {snapshot.bowlingTeam.shortName}
                  {isCompleted ? '' : ' · Bowling'}
                </p>
              </div>
            </div>

            <div className="shrink-0 text-right">
              {snapshot.previousInnings ? (
                <>
                  <p className="text-base font-semibold text-slate-100 tabular-nums">
                    {snapshot.previousInnings.totalRuns}/{snapshot.previousInnings.wickets}
                  </p>
                  <p className="text-xs text-slate-400 tabular-nums">
                    {snapshot.previousInnings.overs} ov
                  </p>
                </>
              ) : (
                <p className="text-xs font-medium text-slate-400">Yet to bat</p>
              )}
            </div>
          </div>
        </div>

        {/* Rates Strip */}
        <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-xl border border-border-subtle/70 bg-navy-850 px-3 py-2.5">
            <dt className="text-xs text-slate-400">CRR</dt>
            <dd className="mt-0.5 text-base font-semibold text-white tabular-nums">
              {snapshot.currentRunRate.toFixed(2)}
            </dd>
          </div>

          {isChasing ? (
            <>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-850 px-3 py-2.5">
                <dt className="text-xs text-slate-400">Target</dt>
                <dd className="mt-0.5 text-base font-semibold text-emerald-300 tabular-nums">
                  {snapshot.target}
                </dd>
              </div>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-850 px-3 py-2.5">
                <dt className="text-xs text-slate-400">RRR</dt>
                <dd className="mt-0.5 text-base font-semibold text-white tabular-nums">
                  {rrr !== null ? rrr.toFixed(2) : '—'}
                </dd>
              </div>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-850 px-3 py-2.5">
                <dt className="text-xs text-slate-400">Need</dt>
                <dd className="mt-0.5 text-base font-semibold text-white tabular-nums">
                  {runsRequired} <span className="text-xs font-normal text-slate-400">off {ballsRemaining}</span>
                </dd>
              </div>
            </>
          ) : isCompleted ? (
            <>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-850 px-3 py-2.5">
                <dt className="text-xs text-slate-400">Status</dt>
                <dd className="mt-0.5 text-base font-semibold text-emerald-300">Completed</dd>
              </div>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-850 px-3 py-2.5">
                <dt className="text-xs text-slate-400">Target</dt>
                <dd className="mt-0.5 text-base font-semibold text-white tabular-nums">
                  {snapshot.target ?? '—'}
                </dd>
              </div>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-850 px-3 py-2.5">
                <dt className="text-xs text-slate-400">Extras</dt>
                <dd className="mt-0.5 text-base font-semibold text-white tabular-nums">
                  {snapshot.extras?.total ?? 0}
                </dd>
              </div>
            </>
          ) : (
            <>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-850 px-3 py-2.5">
                <dt className="text-xs text-slate-400">Balls Left</dt>
                <dd className="mt-0.5 text-base font-semibold text-white tabular-nums">
                  {ballsRemaining}
                </dd>
              </div>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-850 px-3 py-2.5">
                <dt className="text-xs text-slate-400">Extras</dt>
                <dd className="mt-0.5 text-base font-semibold text-white tabular-nums">
                  {snapshot.extras?.total ?? 0}
                </dd>
              </div>
              <div className="rounded-xl border border-border-subtle/70 bg-navy-850 px-3 py-2.5">
                <dt className="text-xs text-slate-400">Projected</dt>
                <dd className="mt-0.5 text-base font-semibold text-slate-200 tabular-nums">
                  {snapshot.legalBalls > 0
                    ? Math.round(snapshot.currentRunRate * snapshot.oversPerInnings)
                    : '—'}
                </dd>
              </div>
            </>
          )}
        </dl>

        <MatchSituation
          text={situationText}
          isFreeHit={Boolean(snapshot.isFreeHit)}
          isCompleted={snapshot.status === 'COMPLETED'}
          recoveryBatchCount={recoveryBatchCount}
        />
      </div>
    </section>
  );
}
