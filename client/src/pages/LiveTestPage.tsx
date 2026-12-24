import { Activity, AlertCircle, Loader2, PlugZap, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useMatchSocket } from '../hooks/useMatchSocket';
import type { MatchSocketStatus } from '../types/match';

const STATUS_STYLE: Record<MatchSocketStatus, { label: string; className: string; dot: string }> = {
  CONNECTING: {
    label: 'Connecting',
    className: 'border-slate-700 bg-slate-800/80 text-slate-200',
    dot: 'bg-slate-400',
  },
  CONNECTED: {
    label: 'Live Connected',
    className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
    dot: 'bg-emerald-400',
  },
  RECONNECTING: {
    label: 'Reconnecting',
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
    dot: 'bg-amber-400',
  },
  OFFLINE: {
    label: 'Offline',
    className: 'border-slate-700 bg-slate-900 text-slate-300',
    dot: 'bg-slate-500',
  },
  ERROR: {
    label: 'Error',
    className: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
    dot: 'bg-rose-400',
  },
};

export function LiveTestPage() {
  const {
    status,
    snapshot,
    liveBalls,
    lastSequence,
    lastEventAt,
    recoveredCount,
    sessionConnections,
    errorMessage,
    isLoading,
    disconnectManually,
    reconnectManually,
    simulateDrop,
  } = useMatchSocket('demo');

  const statusMeta = STATUS_STYLE[status];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-medium tracking-wider text-emerald-400 uppercase">
            Phase 5 Verification View
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">
            Live WebSocket Stream Check
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Displays real database-backed match snapshots and live native WebSocket updates for{' '}
            <code className="rounded bg-slate-900 px-1.5 py-0.5 text-slate-200">demo</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium ${statusMeta.className}`}
          >
            <span className={`h-2 w-2 rounded-full ${statusMeta.dot}`} aria-hidden="true" />
            {statusMeta.label}
          </span>
          <Link
            to="/"
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-white"
          >
            Back to Home
          </Link>
        </div>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {isLoading ? (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-slate-800 bg-navy-900 p-12 text-sm text-slate-300">
          <Loader2 className="h-5 w-5 animate-spin text-emerald-400" aria-hidden="true" />
          <span>Loading live match snapshot...</span>
        </div>
      ) : !snapshot ? (
        <div className="rounded-2xl border border-slate-800 bg-navy-900 p-8 text-center text-sm text-slate-400">
          No match snapshot available. Confirm the backend server is running.
        </div>
      ) : (
        <>
          <section
            aria-label="Live score summary"
            className="rounded-2xl border border-slate-800 bg-navy-900 p-5 sm:p-6"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-xs font-medium text-slate-400">
                  Match ID: <span className="font-mono text-slate-200">{snapshot.matchId}</span> ·
                  Cycle {snapshot.cycleNumber} · Innings {snapshot.inningsNumber}
                </p>
                <p className="mt-2 text-lg font-semibold text-white">
                  {snapshot.battingTeam.name}{' '}
                  <span className="text-sm font-normal text-slate-400">
                    vs {snapshot.bowlingTeam.name}
                  </span>
                </p>
              </div>

              <div className="text-left sm:text-right">
                <p className="text-3xl font-bold tracking-tight text-white tabular-nums">
                  {snapshot.totalRuns}/{snapshot.wickets}
                </p>
                <p className="mt-0.5 text-sm text-emerald-400 tabular-nums">
                  {snapshot.overs} overs · CRR {snapshot.currentRunRate.toFixed(2)}
                </p>
              </div>
            </div>

            <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-800 pt-4 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-800 bg-navy-950/60 p-3">
                <dt className="text-xs text-slate-400">Last Sequence</dt>
                <dd className="mt-1 font-mono text-base font-semibold text-white tabular-nums">
                  {lastSequence}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-800 bg-navy-950/60 p-3">
                <dt className="text-xs text-slate-400">Recovered Deliveries</dt>
                <dd className="mt-1 font-mono text-base font-semibold text-emerald-400 tabular-nums">
                  {recoveredCount}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-800 bg-navy-950/60 p-3">
                <dt className="text-xs text-slate-400">Session Connections</dt>
                <dd className="mt-1 font-mono text-base font-semibold text-white tabular-nums">
                  {sessionConnections}
                </dd>
              </div>
              <div className="rounded-xl border border-slate-800 bg-navy-950/60 p-3">
                <dt className="text-xs text-slate-400">Last Event Time</dt>
                <dd className="mt-1 font-mono text-xs text-slate-200">
                  {lastEventAt ? lastEventAt.toLocaleTimeString() : 'Waiting...'}
                </dd>
              </div>
            </dl>
          </section>

          {import.meta.env.DEV ? (
            <section
              aria-label="Development verification controls"
              className="rounded-2xl border border-slate-800 bg-navy-900 p-5"
            >
              <p className="text-xs font-medium tracking-wider text-slate-400 uppercase">
                Development Controls (Current Browser Socket Only)
              </p>
              <div className="mt-3 flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={disconnectManually}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-navy-850 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-white"
                >
                  <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                  Disconnect socket
                </button>
                <button
                  type="button"
                  onClick={reconnectManually}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-navy-950 transition-colors hover:bg-emerald-400"
                >
                  <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                  Reconnect socket
                </button>
                <button
                  type="button"
                  onClick={simulateDrop}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-500/20"
                >
                  <PlugZap className="h-3.5 w-3.5" aria-hidden="true" />
                  Simulate temporary disconnect
                </button>
              </div>
            </section>
          ) : null}

          <section
            aria-label="Recent deliveries"
            className="rounded-2xl border border-slate-800 bg-navy-900 p-5 sm:p-6"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                <Activity className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                Recent Deliveries
              </h2>
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Ordered by seq
              </span>
            </div>

            {liveBalls.length === 0 ? (
              <p className="mt-4 text-sm text-slate-400">Waiting for deliveries...</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[540px] text-left text-xs">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Seq</th>
                      <th className="py-2 pr-3 font-medium">Over</th>
                      <th className="py-2 pr-3 font-medium">Batter / Bowler</th>
                      <th className="py-2 pr-3 font-medium">Outcome</th>
                      <th className="py-2 text-right font-medium">Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {[...liveBalls].reverse().map((ball) => (
                      <tr key={ball.seq} className="text-slate-200">
                        <td className="py-2.5 pr-3 font-mono text-emerald-400 tabular-nums">
                          #{ball.seq}
                        </td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums">
                          {ball.over}.{ball.ball}
                        </td>
                        <td className="py-2.5 pr-3">
                          {ball.batter}{' '}
                          <span className="text-slate-500">vs {ball.bowler}</span>
                        </td>
                        <td className="py-2.5 pr-3">
                          {ball.isWicket ? (
                            <span className="rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 font-semibold text-rose-200">
                              W ({ball.wicketType})
                            </span>
                          ) : ball.extraType !== 'NONE' ? (
                            <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-amber-200">
                              +{ball.totalRuns} ({ball.extraType})
                            </span>
                          ) : (
                            <span>{ball.totalRuns} run{ball.totalRuns === 1 ? '' : 's'}</span>
                          )}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums">
                          {ball.scoreAfter.runs}/{ball.scoreAfter.wickets} ({ball.scoreAfter.overs})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
