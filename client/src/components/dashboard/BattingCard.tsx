import type { BatterStat } from '../../types/match';
import { formatDismissalLabel } from '../../utils/cricketFormatters';

interface BattingCardProps {
  title?: string;
  batters: BatterStat[];
  showDismissals?: boolean;
  isInningsLive?: boolean;
}

export function BattingCard({
  title = 'Batting',
  batters,
  showDismissals = false,
  isInningsLive = true,
}: BattingCardProps) {
  return (
    <section
      aria-label={title}
      className="overflow-hidden rounded-2xl border border-border-subtle bg-navy-900"
    >
      <div className="border-b border-border-subtle/80 px-4 py-3 sm:px-5">
        <h2 className="text-sm font-semibold text-white">{title}</h2>
      </div>

      {batters.length === 0 ? (
        <p className="px-4 py-6 text-sm text-slate-400 sm:px-5">
          Batting figures will appear once play begins.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[340px] text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-border-subtle/60 bg-navy-950/40 text-xs font-medium text-slate-400">
                <th scope="col" className="py-2.5 pr-2 pl-4 sm:pl-5">
                  Batter
                </th>
                <th scope="col" className="w-10 px-2 py-2.5 text-right">
                  R
                </th>
                <th scope="col" className="w-10 px-2 py-2.5 text-right">
                  B
                </th>
                <th scope="col" className="w-9 px-2 py-2.5 text-right">
                  4s
                </th>
                <th scope="col" className="w-9 px-2 py-2.5 text-right">
                  6s
                </th>
                <th scope="col" className="w-14 py-2.5 pr-4 pl-2 text-right sm:pr-5">
                  SR
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle/50">
              {batters.map((batter) => (
                <tr
                  key={batter.playerId}
                  className={isInningsLive && batter.isOnStrike ? 'bg-emerald-500/[0.06]' : 'bg-transparent'}
                >
                  <td className="py-2.5 pr-2 pl-4 sm:pl-5">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`truncate font-medium ${
                          batter.isOut ? 'text-slate-300' : 'text-white'
                        }`}
                      >
                        {batter.name}
                      </span>
                      {isInningsLive && batter.isOnStrike ? (
                        <span
                          aria-label="On strike"
                          title="On strike"
                          className="font-bold text-emerald-400"
                        >
                          *
                        </span>
                      ) : isInningsLive && batter.isNonStriker && !batter.isOut ? (
                        <span
                          aria-label="Active non-striker"
                          title="At non-striker's end"
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400/70"
                        />
                      ) : null}
                    </div>
                    {showDismissals ? (
                      <p className="mt-0.5 text-xs text-slate-400">
                        {batter.isOut ? formatDismissalLabel(batter.dismissalType) : 'Not out'}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-2 py-2.5 text-right font-semibold text-white tabular-nums">
                    {batter.runs}
                  </td>
                  <td className="px-2 py-2.5 text-right text-slate-300 tabular-nums">
                    {batter.ballsFaced}
                  </td>
                  <td className="px-2 py-2.5 text-right text-slate-300 tabular-nums">
                    {batter.fours}
                  </td>
                  <td className="px-2 py-2.5 text-right text-slate-300 tabular-nums">
                    {batter.sixes}
                  </td>
                  <td className="py-2.5 pr-4 pl-2 text-right text-slate-300 tabular-nums sm:pr-5">
                    {batter.strikeRate.toFixed(1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
