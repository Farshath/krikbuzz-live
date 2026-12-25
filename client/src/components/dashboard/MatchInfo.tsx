import { Info } from 'lucide-react';
import type { FullScorecard } from '../../types/match';
import { formatRoleLabel } from '../../utils/cricketFormatters';
import { TeamCrest } from './TeamCrest';

interface MatchInfoProps {
  scorecard: FullScorecard | null;
}

export function MatchInfo({ scorecard }: MatchInfoProps) {
  if (!scorecard) {
    return (
      <div className="rounded-2xl border border-border-subtle bg-navy-900 p-8 text-center text-sm text-slate-400">
        Loading match information...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section
        aria-label="Match details"
        className="rounded-2xl border border-border-subtle bg-navy-900 p-4 sm:p-5"
      >
        <h2 className="text-sm font-semibold text-white">Match Details</h2>

        <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-xl border border-border-subtle/60 bg-navy-950/50 p-3.5">
            <dt className="text-xs text-slate-400">Format</dt>
            <dd className="mt-1 font-medium text-white">
              {scorecard.format} ({scorecard.oversPerInnings} overs per innings)
            </dd>
          </div>
          <div className="rounded-xl border border-border-subtle/60 bg-navy-950/50 p-3.5">
            <dt className="text-xs text-slate-400">Venue</dt>
            <dd className="mt-1 font-medium text-white">{scorecard.venue}</dd>
          </div>
          <div className="rounded-xl border border-border-subtle/60 bg-navy-950/50 p-3.5">
            <dt className="text-xs text-slate-400">Match Status</dt>
            <dd className="mt-1 font-medium text-emerald-300">
              {scorecard.status === 'LIVE'
                ? 'Live'
                : scorecard.status === 'SCHEDULED'
                  ? 'Scheduled'
                  : scorecard.status === 'INNINGS_BREAK'
                    ? 'Innings Break'
                    : 'Completed'}
            </dd>
          </div>
        </dl>

        {scorecard.result ? (
          <p className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm font-medium text-emerald-200">
            Result: {scorecard.result}
          </p>
        ) : null}

        <div className="mt-4 flex items-start gap-2 rounded-xl border border-border-subtle/70 bg-navy-950/40 px-3.5 py-2.5 text-xs text-slate-400">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>
            This match is a continuously running simulated demo fixture created with fictional
            teams and players.
          </span>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[scorecard.teams.teamA, scorecard.teams.teamB].map((team) => (
          <section
            key={team.id}
            aria-label={`${team.name} squad`}
            className="overflow-hidden rounded-2xl border border-border-subtle bg-navy-900"
          >
            <div className="flex items-center gap-2.5 border-b border-border-subtle/80 px-4 py-3 sm:px-5">
              <TeamCrest shortName={team.shortName} teamName={team.name} size="sm" />
              <div>
                <h2 className="text-sm font-semibold text-white">{team.name}</h2>
                <p className="text-xs text-slate-400">{team.squad.length} players</p>
              </div>
            </div>

            {team.squad.length === 0 ? (
              <p className="px-4 py-6 text-sm text-slate-400">No squad members available.</p>
            ) : (
              <ul className="divide-y divide-border-subtle/40">
                {team.squad.map((player) => (
                  <li
                    key={player.id}
                    className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm sm:px-5"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-100">{player.name}</p>
                      <p className="truncate text-xs text-slate-400">
                        {player.battingStyle}
                        {player.bowlingStyle && player.bowlingStyle !== 'None'
                          ? ` · ${player.bowlingStyle}`
                          : ''}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-md border border-border-subtle bg-navy-850 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                      {formatRoleLabel(player.role)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
