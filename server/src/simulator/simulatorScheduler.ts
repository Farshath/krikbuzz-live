import { performance } from 'node:perf_hooks';

export interface SchedulerTickMetrics {
  scheduledAtMs: number;
  startedAtMs: number;
  completedAtMs: number;
  tickDurationMs: number;
  commitToCommitIntervalMs: number | null;
  driftMs: number;
  nextDelayMs: number;
}

export interface SimulatorSchedulerOptions {
  matchId: string;
  intervalMs: number;
  tick: () => Promise<void>;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
  onError?: (error: unknown) => void;
  onTickMeasured?: (elapsedSinceLastCommitMs: number | null, metrics?: SchedulerTickMetrics) => void;
}

/**
 * Drift-aware, non-overlapping scheduler for the always-live demo match.
 * - Uses high-resolution monotonic timing (performance.now()) for accurate intervals.
 * - Accounts for tick processing duration when scheduling the next delivery.
 * - Never triggers uncontrolled 0ms catch-up bursts after a slow DB transaction.
 * - Prevents duplicate timers during hot reloads or repeated start() calls.
 */
export class SimulatorScheduler {
  private readonly options: SimulatorSchedulerOptions;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private tickInFlight = false;
  private lastCommitTimeMs: number | null = null;
  private scheduledAtMs: number | null = null;

  constructor(options: SimulatorSchedulerOptions) {
    this.options = options;
    this.now = options.now ?? (() => performance.now());
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));
  }

  isRunning(): boolean {
    return this.running;
  }

  start(initialDelayMs = 0): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.scheduledAtMs = this.now() + initialDelayMs;
    this.scheduleNext(initialDelayMs);
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    this.scheduledAtMs = null;
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running) {
      return;
    }
    if (this.timer !== null) {
      this.clearTimer(this.timer);
    }
    const safeDelay = Math.max(0, Math.round(delayMs));
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.runTick();
    }, safeDelay);
  }

  private async runTick(): Promise<void> {
    if (!this.running || this.tickInFlight) {
      return;
    }
    this.tickInFlight = true;
    let delayMs = this.options.intervalMs;

    const tickStartedAt = this.now();
    const scheduledAt = this.scheduledAtMs ?? tickStartedAt;

    try {
      await this.options.tick();
      const completedAt = this.now();
      const tickDurationMs = Math.max(0, completedAt - tickStartedAt);
      const elapsed = this.lastCommitTimeMs === null ? null : completedAt - this.lastCommitTimeMs;
      const driftMs = tickStartedAt - scheduledAt;

      // Subtract processing time from the target interval so steady cadence stays at ~intervalMs.
      // When a transaction exceeds intervalMs, use a small 250ms cooperative floor so we avoid
      // adding an artificial +1000ms penalty AND avoid hammering the DB with 0ms bursts.
      const minOverrunFloorMs = Math.min(this.options.intervalMs, 250);
      delayMs = Math.max(minOverrunFloorMs, this.options.intervalMs - tickDurationMs);

      this.lastCommitTimeMs = completedAt;
      this.scheduledAtMs = completedAt + delayMs;

      this.options.onTickMeasured?.(elapsed, {
        scheduledAtMs: scheduledAt,
        startedAtMs: tickStartedAt,
        completedAtMs: completedAt,
        tickDurationMs,
        commitToCommitIntervalMs: elapsed,
        driftMs,
        nextDelayMs: delayMs,
      });
    } catch (error) {
      this.options.onError?.(error);
      delayMs = Math.min(this.options.intervalMs * 2, 5000);
      this.scheduledAtMs = this.now() + delayMs;
    } finally {
      this.tickInFlight = false;
    }

    if (this.running) {
      this.scheduleNext(delayMs);
    }
  }
}
