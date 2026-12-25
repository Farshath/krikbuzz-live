import type { BowlerStat } from '../../types/match';

interface BowlingCardProps {
  title?: string;
  bowlers: BowlerStat[];
  isInningsLive?: boolean;
}

export function BowlingCard({ title = 'Bowling', bowlers, isInningsLive = true }: BowlingCardProps) {
  return (
    <section
      aria-label={title}
      className="overflow-hidden rounded-2xl border border-border-subtle bg-navy-900"
    >
      <div className="border-b border-border-subtle/80 px-4 py-3 sm:px-5">
        <h2 className="text-sm font-semibold text-white">{title}</h2>
      </div>

      {bowlers.length === 0 ? (
        <p className="px-4 py-6 text-sm text-slate-400 sm:px-5">
          Bowling figures will appear once play begins.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[340px] text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-border-subtle/60 bg-navy-950/40 text-xs font-medium text-slate-400">
                <th scope="col" className="py-2.5 pr-2 pl-4 sm:pl-5">
                  Bowler
                </th>
                <th scope="col" className="w-11 px-2 py-2.5 text-right">
                  O
                </th>
                <th scope="col" className="w-8 px-1.5 py-2.5 text-right">
                  M
                </th>
                <th scope="col" className="w-10 px-2 py-2.5 text-right">
                  R
                </th>
                <th scope="col" className="w-9 px-2 py-2.5 text-right">
                  W
                </th>
                <th scope="col" className="w-14 py-2.5 pr-4 pl-2 text-right sm:pr-5">
                  ECO
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle/50">
              {bowlers.map((bowler) => (
                <tr
                  key={bowler.playerId}
                  className={isInningsLive && bowler.isCurrent ? 'bg-emerald-500/[0.06]' : 'bg-transparent'}
                >
                  <td className="py-2.5 pr-2 pl-4 sm:pl-5">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-medium text-white">{bowler.name}</span>
                      {isInningsLive && bowler.isCurrent ? (
                        <span
                          aria-label="Current bowler"
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
                        />
                      ) : null}
                    </div>
                  </td>
                  <td className="px-2 py-2.5 text-right text-slate-300 tabular-nums">
                    {bowler.overs}
                  </td>
                  <td className="px-1.5 py-2.5 text-right text-slate-300 tabular-nums">
                    {typeof bowler.maidens === 'number' ? (
                      bowler.maidens
                    ) : (
                      <span className="text-slate-500" aria-label="Maidens loading">
                        —
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2.5 text-right text-slate-300 tabular-nums">
                    {bowler.runsConceded}
                  </td>
                  <td className="px-2 py-2.5 text-right font-semibold text-white tabular-nums">
                    {bowler.wickets}
                  </td>
                  <td className="py-2.5 pr-4 pl-2 text-right text-slate-300 tabular-nums sm:pr-5">
                    {bowler.economy.toFixed(2)}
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
