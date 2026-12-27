import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';
import type { FullScorecard, InningsSummaryItem } from '../../types/match';
import { formatDismissalLabel } from '../../utils/cricketFormatters';
import { BattingCard } from './BattingCard';
import { BowlingCard } from './BowlingCard';
import { InningsSummaryCard } from './InningsSummaryCard';

interface ScorecardProps {
  scorecard: FullScorecard | null;
  inningsSummaries?: InningsSummaryItem[];
}

export function Scorecard({ scorecard, inningsSummaries = [] }: ScorecardProps) {
  const [expandedMap, setExpandedMap] = useState<Record<number, boolean>>({ 1: true, 2: true });

  if (!scorecard) {
    return (
      <div className="rounded-2xl border border-border-subtle bg-navy-900 p-8 text-center text-sm text-slate-400">
        Loading full scorecard...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {scorecard.innings.map((inn) => {
        const isOpen = expandedMap[inn.inningsNumber] ?? true;
        const matchingSummary = inningsSummaries.find(
          (s) => s.cycleNumber === scorecard.cycleNumber && s.inningsNumber === inn.inningsNumber,
        );

        return (
          <div
            key={inn.inningsNumber}
            className="overflow-hidden rounded-2xl border border-border-subtle bg-navy-900"
          >
            <button
              type="button"
              onClick={() =>
                setExpandedMap((prev) => ({
                  ...prev,
                  [inn.inningsNumber]: !isOpen,
                }))
              }
              aria-expanded={isOpen}
              className="flex w-full cursor-pointer items-center justify-between gap-3 bg-navy-850 px-4 py-3.5 text-left transition-colors hover:bg-navy-800 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-emerald-400 sm:px-5"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white sm:text-base">
                  {inn.battingTeam.name} Innings
                </p>
                <p className="text-xs text-slate-400">
                  {inn.status === 'NOT_STARTED'
                    ? 'Yet to bat'
                    : inn.status === 'LIVE'
                      ? 'In progress'
                      : 'Completed'}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-3">
                {inn.status !== 'NOT_STARTED' ? (
                  <div className="text-right">
                    <p className="text-base font-bold text-white tabular-nums sm:text-lg">
                      {inn.totalRuns}/{inn.wickets}
                    </p>
                    <p className="text-xs text-slate-400 tabular-nums">
                      {inn.overs} ov · RR {inn.runRate.toFixed(2)}
                    </p>
                  </div>
                ) : null}
                {isOpen ? (
                  <ChevronUp className="h-4 w-4 text-slate-400" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
                )}
              </div>
            </button>

            {isOpen ? (
              <div className="space-y-4 p-4 sm:p-5">
                {inn.status === 'NOT_STARTED' ? (
                  <p className="text-sm text-slate-400">
                    {inn.battingTeam.name} have not started batting in this innings yet.
                  </p>
                ) : (
                  <>
                    {matchingSummary ? <InningsSummaryCard summary={matchingSummary} /> : null}
                    <BattingCard
                      title="Batting"
                      batters={inn.batters}
                      showDismissals
                      isInningsLive={inn.status === 'LIVE'}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle/70 bg-navy-950/50 px-4 py-3 text-xs sm:text-sm">
                      <span className="text-slate-400">
                        Extras:{' '}
                        <span className="font-semibold text-slate-100 tabular-nums">
                          {inn.extras.total}
                        </span>{' '}
                        <span className="text-slate-500">
                          (WD {inn.extras.wides}, NB {inn.extras.noBalls}, B {inn.extras.byes}, LB{' '}
                          {inn.extras.legByes})
                        </span>
                      </span>
                      <span className="font-semibold text-white tabular-nums">
                        Total: {inn.totalRuns}/{inn.wickets} ({inn.overs} ov)
                      </span>
                    </div>

                    {inn.didNotBat.length > 0 ? (
                      <div className="rounded-xl border border-border-subtle/60 bg-navy-950/30 px-4 py-3 text-xs text-slate-300">
                        <span className="font-medium text-slate-400">
                          {inn.status === 'LIVE' ? 'Yet to bat: ' : 'Did not bat: '}
                        </span>
                        {inn.didNotBat.map((p) => p.name).join(', ')}
                      </div>
                    ) : null}

                    {inn.fallOfWickets.length > 0 ? (
                      <div className="rounded-xl border border-border-subtle/60 bg-navy-950/30 px-4 py-3">
                        <h3 className="text-xs font-semibold text-slate-300">Fall of Wickets</h3>
                        <ul className="mt-2 flex flex-wrap gap-2 text-xs">
                          {inn.fallOfWickets.map((fow) => (
                            <li
                              key={`${inn.inningsNumber}-${fow.wicketNumber}`}
                              className="rounded-md border border-border-subtle bg-navy-900 px-2 py-1 text-slate-200 tabular-nums"
                            >
                              <span className="font-semibold text-outcome-wicket">
                                {fow.wicketNumber}-{fow.score}
                              </span>{' '}
                              {fow.batterName} ({fow.overs} ov, {formatDismissalLabel(fow.wicketType)})
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    <BowlingCard title="Bowling" bowlers={inn.bowlers} isInningsLive={inn.status === 'LIVE'} />
                  </>
                )}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
