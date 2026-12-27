import type { BallEvent } from '../../types/match';
import { extractCurrentOverBalls, getBallChip } from '../../utils/cricketFormatters';
import { shouldShowOfflineOverUnavailable } from '../../utils/voiceSpeech';

interface CurrentOverProps {
  balls: BallEvent[];
  currentLegalBalls: number;
  currentInnings: number;
  currentCycle: number;
  isOffline?: boolean;
}

export function CurrentOver({
  balls,
  currentLegalBalls,
  currentInnings,
  currentCycle,
  isOffline = false,
}: CurrentOverProps) {
  const overInfo = extractCurrentOverBalls(balls, currentLegalBalls, currentInnings, currentCycle);
  const remainingLegalSlots = Math.max(0, 6 - overInfo.legalCount);
  const showOfflineUnavailable = shouldShowOfflineOverUnavailable(
    isOffline,
    overInfo.balls.length,
    currentLegalBalls,
  );

  return (
    <section
      aria-label="Current over deliveries"
      className="rounded-2xl border border-border-subtle bg-navy-900 px-4 py-3.5 sm:px-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-white">This Over</h2>
          <span className="rounded bg-navy-850 px-2 py-0.5 text-xs font-medium text-slate-300 tabular-nums">
            Over {overInfo.overNumber + 1}
          </span>
        </div>
        {showOfflineUnavailable ? (
          <p className="text-xs font-medium text-slate-400">Offline</p>
        ) : (
          <p className="text-xs font-medium text-slate-300 tabular-nums">
            {overInfo.overRuns} {overInfo.overRuns === 1 ? 'run' : 'runs'}
            <span className="text-slate-500"> · {overInfo.legalCount}/6 legal</span>
          </p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2" role="list" aria-label="Deliveries in current over">
        {showOfflineUnavailable ? (
          <span className="text-xs text-slate-400">
            Current-over deliveries unavailable offline. Reconnect to view live ball-by-ball updates.
          </span>
        ) : overInfo.balls.length === 0 ? (
          <span className="text-xs text-slate-400">Waiting for the first delivery of this over...</span>
        ) : (
          overInfo.balls.map((ball) => {
            const chip = getBallChip(ball);
            return (
              <span
                key={ball.seq}
                role="listitem"
                aria-label={chip.ariaLabel}
                title={chip.ariaLabel}
                className={`kb-delivery-in inline-flex h-9 min-w-[2.25rem] items-center justify-center rounded-full border px-2 text-xs font-bold tabular-nums ${chip.toneClass}`}
              >
                {chip.label}
              </span>
            );
          })
        )}

        {overInfo.balls.length > 0 && remainingLegalSlots > 0
          ? Array.from({ length: remainingLegalSlots }).map((_, idx) => (
              <span
                key={`empty-${idx}`}
                aria-hidden="true"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-dashed border-border-subtle/80 bg-navy-950/50 text-xs text-slate-600"
              >
                ·
              </span>
            ))
          : null}
      </div>
    </section>
  );
}
