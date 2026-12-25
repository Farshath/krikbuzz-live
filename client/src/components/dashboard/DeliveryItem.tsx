import type { BallEvent } from '../../types/match';
import { buildFactualDeliveryText, getBallChip } from '../../utils/cricketFormatters';

interface DeliveryItemProps {
  ball: BallEvent;
  isLatest: boolean;
}

export function DeliveryItem({ ball, isLatest }: DeliveryItemProps) {
  const chip = getBallChip(ball);
  const description = buildFactualDeliveryText(ball);

  const highlightBorder = ball.isWicket
    ? 'border-l-2 border-l-outcome-wicket bg-outcome-wicket/[0.04]'
    : ball.batterRuns === 6
      ? 'border-l-2 border-l-outcome-six bg-outcome-six/[0.04]'
      : ball.batterRuns === 4
        ? 'border-l-2 border-l-outcome-four bg-outcome-four/[0.04]'
        : 'border-l-2 border-l-transparent';

  return (
    <article
      className={`flex items-start gap-3 px-4 py-3 sm:px-5 ${highlightBorder} ${
        isLatest ? 'kb-delivery-in' : ''
      }`}
    >
      <div className="flex w-10 shrink-0 flex-col items-center gap-1 pt-0.5">
        <span className="font-mono text-xs font-medium text-slate-400 tabular-nums">
          {ball.over}.{ball.ball}
        </span>
        <span
          aria-label={chip.ariaLabel}
          className={`inline-flex h-7 min-w-[2rem] items-center justify-center rounded-full border px-1.5 text-[11px] font-bold tabular-nums ${chip.toneClass}`}
        >
          {chip.label}
        </span>
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm leading-5 text-slate-100">{description}</p>
          {ball.isFreeHit ? (
            <span className="rounded border border-outcome-extra/40 bg-outcome-extra/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 uppercase">
              Free Hit
            </span>
          ) : null}
        </div>

        <p className="mt-1 text-xs text-slate-400 tabular-nums">
          Score: <span className="font-medium text-slate-200">{ball.scoreAfter.runs}/{ball.scoreAfter.wickets}</span>{' '}
          ({ball.scoreAfter.overs} ov)
        </p>
      </div>
    </article>
  );
}
