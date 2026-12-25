import type { FullScorecard } from '../../types/match';
import {
  computeBoundaryDistribution,
  computeRunsPerOver,
} from '../../utils/cricketFormatters';

interface MatchStatsProps {
  scorecard: FullScorecard | null;
}

export function MatchStats({ scorecard }: MatchStatsProps) {
  if (!scorecard) {
    return (
      <div className="rounded-2xl border border-border-subtle bg-navy-900 p-8 text-center text-sm text-slate-400">
        Loading match statistics...
      </div>
    );
  }

  const inn1 = scorecard.innings.find((i) => i.inningsNumber === 1);
  const inn2 = scorecard.innings.find((i) => i.inningsNumber === 2);
  const activeInn =
    scorecard.innings.find((i) => i.inningsNumber === scorecard.currentInnings) ?? inn1;

  const overSeries1 = computeRunsPerOver(inn1);
  const overSeries2 = computeRunsPerOver(inn2);
  const activeOverSeries = computeRunsPerOver(activeInn);
  const dist = computeBoundaryDistribution(activeInn);
  const totalDistBalls =
    dist.dots + dist.singlesTwosThrees + dist.fours + dist.sixes + dist.extras + dist.wickets;

  const maxOverRuns = Math.max(10, ...activeOverSeries.map((o) => o.runs));
  const currentOverIndex = Math.floor(Math.max(0, activeInn?.legalBalls ?? 0) / 6) + 1;
  const isCurrentOverIncomplete =
    activeInn !== undefined &&
    activeInn.status === 'LIVE' &&
    activeInn.legalBalls % 6 !== 0;
  const maxCumRuns = Math.max(
    20,
    ...overSeries1.map((o) => o.cumulativeRuns),
    ...overSeries2.map((o) => o.cumulativeRuns),
  );
  const maxOversCount = Math.max(
    1,
    scorecard.oversPerInnings,
    overSeries1.length,
    overSeries2.length,
  );

  if (!activeInn || activeInn.balls.length === 0) {
    return (
      <div className="rounded-2xl border border-border-subtle bg-navy-900 p-8 text-center text-sm text-slate-400">
        Statistics charts will appear as soon as the first delivery is bowled.
      </div>
    );
  }

  const toLinePath = (series: Array<{ over: number; cumulativeRuns: number }>) => {
    if (series.length === 0) return '';
    const w = 320;
    const h = 130;
    const padL = 32;
    const padR = 12;
    const padT = 12;
    const padB = 24;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const pts = [
      { over: 0, cumulativeRuns: 0 },
      ...series,
    ].map((pt) => {
      const x = padL + (pt.over / maxOversCount) * plotW;
      const y = padT + plotH - (pt.cumulativeRuns / maxCumRuns) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return `M ${pts.join(' L ')}`;
  };

  const distSegments = [
    { label: 'Dots', value: dist.dots, color: '#475569' },
    { label: '1s / 2s / 3s', value: dist.singlesTwosThrees, color: '#10B981' },
    { label: 'Fours', value: dist.fours, color: '#38BDF8' },
    { label: 'Sixes', value: dist.sixes, color: '#A78BFA' },
    { label: 'Extra balls', value: dist.extras, color: '#FBBF24' },
    { label: 'Wickets', value: dist.wickets, color: '#FB7185' },
  ];

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* Runs per Over Bar Chart */}
      <section
        aria-label="Runs per over chart"
        className="rounded-2xl border border-border-subtle bg-navy-900 p-4 sm:p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Runs per Over</h2>
          <span className="text-xs text-slate-400">{activeInn.battingTeam.shortName}</span>
        </div>

        <svg
          viewBox="0 0 340 165"
          role="img"
          aria-label={`Bar chart showing runs scored in each over by ${activeInn.battingTeam.name}`}
          className="mt-3 h-44 w-full"
        >
          <line x1="28" y1="128" x2="332" y2="128" stroke="#233248" strokeWidth="1" />
          <text x="23" y="30" textAnchor="end" fontSize="9" fill="#8494AC">
            {maxOverRuns}
          </text>
          <text x="23" y="130" textAnchor="end" fontSize="9" fill="#8494AC">
            0
          </text>
          {activeOverSeries.map((o, idx) => {
            const count = Math.max(activeOverSeries.length, 6);
            const slotW = 296 / count;
            const barW = Math.max(6, Math.min(20, slotW * 0.65));
            const x = 32 + idx * slotW + (slotW - barW) / 2;
            const barH = Math.max(2, (o.runs / maxOverRuns) * 102);
            const y = 128 - barH;
            const isIncomplete = isCurrentOverIncomplete && o.over === currentOverIndex;
            const tooltip = `Over ${o.over}${isIncomplete ? ' (in progress)' : ''}: ${o.runs} run${o.runs === 1 ? '' : 's'}, ${o.wickets} wicket${o.wickets === 1 ? '' : 's'}`;
            return (
              <g key={o.over}>
                <title>{tooltip}</title>
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={barH}
                  rx="2"
                  fill={o.wickets > 0 ? '#FB7185' : '#10B981'}
                  fillOpacity={isIncomplete ? '0.55' : '0.9'}
                  stroke={isIncomplete ? '#CBD5E1' : 'none'}
                  strokeDasharray={isIncomplete ? '2 2' : undefined}
                  strokeWidth={isIncomplete ? '1' : undefined}
                />
                <text
                  x={x + barW / 2}
                  y={y - 4}
                  textAnchor="middle"
                  fontSize="9"
                  fill="#CBD5E1"
                >
                  {o.runs}
                </text>
                <text
                  x={x + barW / 2}
                  y="142"
                  textAnchor="middle"
                  fontSize="9"
                  fill="#8494AC"
                >
                  {isIncomplete ? `${o.over}*` : o.over}
                </text>
              </g>
            );
          })}
          <text x="180" y="159" textAnchor="middle" fontSize="9" fill="#64748B">
            Over number (* denotes over in progress)
          </text>
        </svg>
        <p className="mt-1 text-xs text-slate-400">
          Rose bars indicate overs in which at least one wicket fell.
        </p>
      </section>

      {/* Cumulative Score Progression */}
      <section
        aria-label="Cumulative score progression chart"
        className="rounded-2xl border border-border-subtle bg-navy-900 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Cumulative Score</h2>
          <div className="flex items-center gap-3 text-xs text-slate-300">
            {inn1 && inn1.balls.length > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-cskx-gold" aria-hidden="true" />
                {inn1.battingTeam.shortName}
              </span>
            ) : null}
            {inn2 && inn2.balls.length > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-mtx-cyan" aria-hidden="true" />
                {inn2.battingTeam.shortName}
              </span>
            ) : null}
          </div>
        </div>

        <svg
          viewBox="0 0 320 130"
          role="img"
          aria-label="Line chart comparing cumulative runs by over"
          className="mt-3 h-44 w-full"
        >
          <line x1="32" y1="106" x2="308" y2="106" stroke="#233248" strokeWidth="1" />
          <line x1="32" y1="12" x2="32" y2="106" stroke="#233248" strokeWidth="1" />
          <text x="26" y="16" textAnchor="end" fontSize="9" fill="#8494AC">
            {maxCumRuns}
          </text>
          <text x="26" y="108" textAnchor="end" fontSize="9" fill="#8494AC">
            0
          </text>
          <text x="32" y="122" textAnchor="middle" fontSize="9" fill="#8494AC">
            0
          </text>
          <text x="308" y="122" textAnchor="end" fontSize="9" fill="#8494AC">
            {maxOversCount} ov
          </text>

          {overSeries1.length > 0 ? (
            <path d={toLinePath(overSeries1)} fill="none" stroke="#F5C542" strokeWidth="2.5" strokeLinecap="round" />
          ) : null}
          {overSeries2.length > 0 ? (
            <path d={toLinePath(overSeries2)} fill="none" stroke="#22D3EE" strokeWidth="2.5" strokeLinecap="round" />
          ) : null}
        </svg>
        <p className="mt-1 text-xs text-slate-400">
          Updated automatically after each completed delivery.
        </p>
      </section>

      {/* Boundary & Outcome Distribution */}
      <section
        aria-label="Ball outcome distribution"
        className="rounded-2xl border border-border-subtle bg-navy-900 p-4 sm:p-5"
      >
        <h2 className="text-sm font-semibold text-white">
          Outcome Distribution ({activeInn.battingTeam.shortName})
        </h2>

        <div className="mt-4 flex h-4 w-full overflow-hidden rounded-full bg-navy-950">
          {totalDistBalls > 0
            ? distSegments.map((seg) =>
                seg.value > 0 ? (
                  <div
                    key={seg.label}
                    style={{
                      width: `${(seg.value / totalDistBalls) * 100}%`,
                      backgroundColor: seg.color,
                    }}
                    title={`${seg.label}: ${seg.value}`}
                  />
                ) : null,
              )
            : null}
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3">
          {distSegments.map((seg) => (
            <div
              key={seg.label}
              className="flex items-center justify-between rounded-lg border border-border-subtle/60 bg-navy-950/50 px-2.5 py-2"
            >
              <dt className="flex items-center gap-1.5 text-slate-300">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-sm"
                  style={{ backgroundColor: seg.color }}
                  aria-hidden="true"
                />
                {seg.label}
              </dt>
              <dd className="font-semibold text-white tabular-nums">{seg.value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-slate-400 tabular-nums">
          Extra deliveries: <span className="font-medium text-slate-200">{dist.extras}</span> ·
          Extra runs: <span className="font-medium text-slate-200">{activeInn.extras.total}</span>{' '}
          <span className="text-slate-500">
            (WD {activeInn.extras.wides}, NB {activeInn.extras.noBalls}, B {activeInn.extras.byes},
            LB {activeInn.extras.legByes})
          </span>
        </p>
      </section>

      {/* Innings Comparison */}
      <section
        aria-label="Team innings comparison"
        className="rounded-2xl border border-border-subtle bg-navy-900 p-4 sm:p-5"
      >
        <h2 className="text-sm font-semibold text-white">Innings Comparison</h2>

        <div className="mt-4 space-y-3">
          {[inn1, inn2].map((inn, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-border-subtle/60 bg-navy-950/50 px-4 py-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-white">
                  {inn ? inn.battingTeam.name : `Innings ${idx + 1}`}
                </span>
                <span className="font-mono text-sm font-bold text-slate-100 tabular-nums">
                  {inn && inn.status !== 'NOT_STARTED'
                    ? `${inn.totalRuns}/${inn.wickets} (${inn.overs} ov)`
                    : 'Yet to bat'}
                </span>
              </div>
              {inn && inn.status !== 'NOT_STARTED' ? (
                <p className="mt-1 text-xs text-slate-400 tabular-nums">
                  Run rate {inn.runRate.toFixed(2)} · Extras {inn.extras.total}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
