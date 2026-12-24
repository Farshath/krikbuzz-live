export interface SimulatorSchedulerOptions {
  matchId: string;
  intervalMs: number;
  tick: () => Promise<void>;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
  onError?: (error: unknown) => void;
  onTickMeasured?: (elapsedSinceLastCommitMs: number | null) => void;
}

/**
 * Drift-aware, non-overlapping scheduler for the always-live demo match.
 * - Never overlaps async ticks.
 * - Measures actual committed delivery intervals against target cadence.
 * - Backs off briefly on transient DB errors instead of crashing the server.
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
  private nextTargetMs: number | null = null;

  constructor(options: SimulatorSchedulerOptions) {
    this.options = options;
    this.now = options.now ?? (() => Date.now());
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
    this.nextTargetMs = this.now() + initialDelayMs;
    this.scheduleNext(initialDelayMs);
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    this.nextTargetMs = null;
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

    try {
      await this.options.tick();
      const committedAt = this.now();
      const elapsed = this.lastCommitTimeMs === null ? null : committedAt - this.lastCommitTimeMs;
      this.lastCommitTimeMs = committedAt;
      this.options.onTickMeasured?.(elapsed);

      // Drift-aware next target so slow DB round-trips don't stretch intervals unnecessarily.
      const baseTarget = (this.nextTargetMs ?? committedAt) + this.options.intervalMs;
      this.nextTargetMs = baseTarget < committedAt ? committedAt : baseTarget;
      delayMs = Math.max(100, this.nextTargetMs - committedAt);
    } catch (error) {
      this.options.onError?.(error);
      // Brief backoff on transient DB errors; reschedule cleanly without crashing.
      delayMs = Math.min(this.options.intervalMs * 2, 5000);
      this.nextTargetMs = this.now() + delayMs;
    } finally {
      this.tickInFlight = false;
    }

    if (this.running) {
      this.scheduleNext(delayMs);
    }
  }
}
