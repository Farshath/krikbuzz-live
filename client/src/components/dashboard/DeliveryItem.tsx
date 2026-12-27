import { Sparkles } from 'lucide-react';
import type { BallEvent, CommentaryItem } from '../../types/match';
import { buildFactualDeliveryText, getBallChip } from '../../utils/cricketFormatters';

interface DeliveryItemProps {
  ball: BallEvent;
  isLatest: boolean;
  commentary?: CommentaryItem | null;
}

export function DeliveryItem({ ball, isLatest, commentary }: DeliveryItemProps) {
  const chip = getBallChip(ball);
  const factualFallback = buildFactualDeliveryText(ball);
  const displayText = commentary?.content ?? factualFallback;
  const source =
    commentary?.source ??
    (commentary
      ? commentary.isAiGenerated
        ? 'ai_fresh'
        : commentary.provider.startsWith('llm-template:')
          ? 'ai_template'
          : 'fallback'
      : null);
  const isFreshAi = source === 'ai_fresh';
  const isAiTemplate = source === 'ai_template';
  const isDeterministicFallback = source === 'fallback';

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
          <p className="text-sm leading-5 text-slate-100">{displayText}</p>
          {ball.isFreeHit ? (
            <span className="rounded border border-outcome-extra/40 bg-outcome-extra/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 uppercase">
              Free Hit
            </span>
          ) : null}
        </div>

        <div className="mt-1 flex min-h-[18px] flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400 tabular-nums">
          <span>
            Score:{' '}
            <span className="font-medium text-slate-200">
              {ball.scoreAfter.runs}/{ball.scoreAfter.wickets}
            </span>{' '}
            ({ball.scoreAfter.overs} ov)
          </span>

          {isFreshAi ? (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300"
              title="Fresh LLM-generated commentary for this delivery"
            >
              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
              AI
            </span>
          ) : isAiTemplate ? (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300"
              title="LLM-authored commentary template bound to authoritative match facts"
            >
              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
              AI Template
            </span>
          ) : isDeterministicFallback ? (
            <span
              className="rounded-full border border-border-subtle bg-navy-850 px-1.5 py-0.5 text-[10px] font-medium text-slate-400"
              title="Deterministic factual summary (AI commentary unavailable)"
            >
              Factual
            </span>
          ) : isLatest ? (
            <span className="text-[10px] text-slate-500" aria-live="polite">
              Generating AI commentary...
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );
}
