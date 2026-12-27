import fs from 'node:fs';
import path from 'node:path';

export interface DailyNeuronRates {
  inputPerMillion: number;
  outputPerMillion: number;
}

const KNOWN_CLOUDFLARE_RATES: Record<string, DailyNeuronRates> = {
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': {
    inputPerMillion: 26_668,
    outputPerMillion: 204_805,
  },
  '@cf/qwen/qwen3-30b-a3b-fp8': {
    inputPerMillion: 4_625,
    outputPerMillion: 30_475,
  },
  '@cf/meta/llama-4-scout-17b-16e-instruct': {
    inputPerMillion: 24_545,
    outputPerMillion: 77_273,
  },
  '@cf/google/gemma-3-12b-it': {
    inputPerMillion: 31_371,
    outputPerMillion: 50_560,
  },
};

export function estimateCloudflareNeurons(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const rates =
    KNOWN_CLOUDFLARE_RATES[model] ?? KNOWN_CLOUDFLARE_RATES['@cf/meta/llama-3.3-70b-instruct-fp8-fast'];
  return (
    (Math.max(0, inputTokens) * rates.inputPerMillion +
      Math.max(0, outputTokens) * rates.outputPerMillion) /
    1_000_000
  );
}

export function getUtcDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

interface PersistedBudgetState {
  utcDate: string;
  usedNeurons: number;
  backoffUntilMs: number;
}

export interface DailyBudgetReservation {
  allowed: boolean;
  reason?: 'budget_exhausted' | 'backoff_active' | 'state_unavailable';
  reservedNeurons: number;
  reconcile: (actualNeurons: number) => void;
  release: () => void;
}

/**
 * Conservative UTC daily neuron budget tracker for cloud AI commentary.
 *
 * Limitations (honest disclosure):
 * - Tracks application-level estimates per backend instance; it cannot observe
 *   external usage against the same Cloudflare account outside this process.
 * - Persists state to a local JSON file so ordinary restarts preserve consumption
 *   within the same container/filesystem. If state persistence fails, fails closed
 *   (disables fresh commentary and continues template commentary safely).
 */
export class DailyCommentaryBudget {
  private readonly dailyLimit: number;
  private readonly statePath: string | null;
  private readonly nowFn: () => Date;
  private state: PersistedBudgetState;
  private stateHealthy = true;

  constructor(options: {
    dailyLimit: number;
    statePath?: string | null;
    nowFn?: () => Date;
  }) {
    this.dailyLimit = Math.max(0, options.dailyLimit);
    this.statePath = options.statePath === undefined ? null : options.statePath;
    this.nowFn = options.nowFn ?? (() => new Date());
    this.state = {
      utcDate: getUtcDateKey(this.nowFn()),
      usedNeurons: 0,
      backoffUntilMs: 0,
    };
    this.loadState();
  }

  private loadState(): void {
    if (!this.statePath) return;
    try {
      if (!fs.existsSync(this.statePath)) {
        this.saveState();
        return;
      }
      const raw = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as Partial<PersistedBudgetState>;
      const today = getUtcDateKey(this.nowFn());
      if (
        typeof raw.utcDate === 'string' &&
        typeof raw.usedNeurons === 'number' &&
        Number.isFinite(raw.usedNeurons) &&
        raw.usedNeurons >= 0
      ) {
        this.state =
          raw.utcDate === today
            ? {
                utcDate: raw.utcDate,
                usedNeurons: raw.usedNeurons,
                backoffUntilMs: typeof raw.backoffUntilMs === 'number' ? raw.backoffUntilMs : 0,
              }
            : { utcDate: today, usedNeurons: 0, backoffUntilMs: 0 };
      }
    } catch {
      this.stateHealthy = false;
    }
  }

  private saveState(): void {
    if (!this.statePath || !this.stateHealthy) return;
    try {
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
      fs.writeFileSync(this.statePath, JSON.stringify(this.state), 'utf8');
    } catch {
      this.stateHealthy = false;
    }
  }

  private rolloverIfNeeded(): void {
    const today = getUtcDateKey(this.nowFn());
    if (this.state.utcDate !== today) {
      this.state = {
        utcDate: today,
        usedNeurons: 0,
        backoffUntilMs: 0,
      };
      this.saveState();
    }
  }

  getUsedNeurons(): number {
    this.rolloverIfNeeded();
    return Math.round(this.state.usedNeurons * 100) / 100;
  }

  getRemainingNeurons(): number {
    this.rolloverIfNeeded();
    return Math.max(0, Math.round((this.dailyLimit - this.state.usedNeurons) * 100) / 100);
  }

  recordRateLimitBackoff(durationMs = 5 * 60_000): void {
    this.rolloverIfNeeded();
    this.state.backoffUntilMs = this.nowFn().getTime() + durationMs;
    this.saveState();
  }

  tryReserve(estimatedNeurons: number): DailyBudgetReservation {
    const noop = (): void => undefined;
    if (!this.stateHealthy) {
      return { allowed: false, reason: 'state_unavailable', reservedNeurons: 0, reconcile: noop, release: noop };
    }

    this.rolloverIfNeeded();
    const nowMs = this.nowFn().getTime();
    if (this.state.backoffUntilMs > nowMs) {
      return { allowed: false, reason: 'backoff_active', reservedNeurons: 0, reconcile: noop, release: noop };
    }

    const reserve = Math.max(0, estimatedNeurons);
    if (this.state.usedNeurons + reserve > this.dailyLimit) {
      return { allowed: false, reason: 'budget_exhausted', reservedNeurons: 0, reconcile: noop, release: noop };
    }

    this.state.usedNeurons += reserve;
    this.saveState();
    let settled = false;

    return {
      allowed: true,
      reservedNeurons: reserve,
      reconcile: (actualNeurons: number) => {
        if (settled) return;
        settled = true;
        const delta = Math.max(0, actualNeurons) - reserve;
        this.state.usedNeurons = Math.max(0, this.state.usedNeurons + delta);
        this.saveState();
      },
      release: () => {
        if (settled) return;
        settled = true;
        this.state.usedNeurons = Math.max(0, this.state.usedNeurons - reserve);
        this.saveState();
      },
    };
  }
}
