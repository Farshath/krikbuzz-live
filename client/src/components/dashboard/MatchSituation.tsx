interface MatchSituationProps {
  text: string;
  isFreeHit: boolean;
  isCompleted: boolean;
  recoveryBatchCount: number;
}

export function MatchSituation({
  text,
  isFreeHit,
  isCompleted,
  recoveryBatchCount,
}: MatchSituationProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle/80 pt-3.5">
      <p
        className={`text-sm font-medium sm:text-base ${
          isCompleted ? 'text-emerald-300' : 'text-slate-100'
        }`}
      >
        {text}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {isFreeHit ? (
          <span className="rounded-md border border-outcome-extra/50 bg-outcome-extra/15 px-2 py-0.5 text-xs font-semibold tracking-wide text-amber-200 uppercase">
            Free Hit
          </span>
        ) : null}

        {recoveryBatchCount > 0 ? (
          <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-300">
            Caught up ({recoveryBatchCount} missed {recoveryBatchCount === 1 ? 'ball' : 'balls'})
          </span>
        ) : null}
      </div>
    </div>
  );
}
