export type CalibrationPhase = 'pre' | 'mid' | 'post';

export interface ClockSample {
  phase: CalibrationPhase;
  clientSendMs: number;
  clientReceiveMs: number;
  serverTimeMs: number;
}

export interface ValidatedClockSample extends ClockSample {
  rttMs: number;
  offsetLowerMs: number;
  offsetUpperMs: number;
}

export interface CalibrationOptions {
  /** Timestamp resolution padding in ms (Date.now() truncates to 1ms integers). */
  resolutionMs?: number;
  /** Maximum acceptable sample RTT before discarding a noisy outlier sample. */
  maxSampleRttMs?: number;
  /** Maximum acceptable final offset uncertainty width (offsetUpper - offsetLower) in ms. */
  maxUncertaintyMs?: number;
  /** Maximum acceptable shift between pre/mid/post phase offset midpoints in ms. */
  maxDriftMs?: number;
}

export interface CalibrationResult {
  valid: boolean;
  reason?: string;
  acceptedSamples: ValidatedClockSample[];
  rejectedSamples: Array<{ sample: ClockSample; reason: string }>;
  offsetLowerMs: number;
  offsetUpperMs: number;
  offsetMidMs: number;
  uncertaintyMs: number;
  minRttMs: number;
  driftMs: number;
}

export interface Percentiles {
  min: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export interface DeliveryLatencyStats {
  count: number;
  estimatedMid: Percentiles;
  lowerBound: Percentiles;
  upperBound: Percentiles;
  exceedingThresholdLowerCount: number;
  exceedingThresholdUpperCount: number;
  thresholdMs: number;
}

export type BenchmarkVerdict = 'PASS' | 'FAIL' | 'INCONCLUSIVE';

export interface VerdictInput {
  calibration: CalibrationResult;
  expectedMessages: number;
  receivedMessages: number;
  missingMessages: number;
  duplicateMessages: number;
  outOfOrderMessages: number;
  replayPassed: boolean;
  latencyStats: DeliveryLatencyStats | null;
  thresholdMs?: number;
}

export interface VerdictOutput {
  verdict: BenchmarkVerdict;
  reasons: string[];
}

/**
 * Anchors a monotonic clock (performance.now()) to an initial epoch millisecond reading
 * so client send/receive measurements cannot jump backward or forward if OS NTP adjusts wall time.
 */
export class MonotonicEpochClock {
  private readonly epochAnchorMs: number;
  private readonly perfAnchorMs: number;

  constructor(epochAnchorMs: number = Date.now(), perfAnchorMs: number = performance.now()) {
    this.epochAnchorMs = epochAnchorMs;
    this.perfAnchorMs = perfAnchorMs;
  }

  now(): number {
    return this.epochAnchorMs + (performance.now() - this.perfAnchorMs);
  }
}

export function validateClockSample(
  sample: ClockSample,
  options: { resolutionMs: number; maxSampleRttMs: number },
): { ok: true; value: ValidatedClockSample } | { ok: false; reason: string } {
  if (!Number.isFinite(sample.clientSendMs) || !Number.isFinite(sample.clientReceiveMs)) {
    return { ok: false, reason: 'non-finite client timestamp' };
  }
  if (!Number.isSafeInteger(sample.serverTimeMs) || sample.serverTimeMs <= 0) {
    return { ok: false, reason: 'invalid serverTimeMs (must be positive safe integer)' };
  }
  const rttMs = sample.clientReceiveMs - sample.clientSendMs;
  if (rttMs < 0) {
    return { ok: false, reason: `negative RTT (${rttMs.toFixed(2)}ms) indicates client clock jump` };
  }
  if (rttMs > options.maxSampleRttMs) {
    return { ok: false, reason: `RTT ${rttMs.toFixed(2)}ms exceeds maxSampleRttMs ${options.maxSampleRttMs}ms` };
  }

  // Because serverTimeMs occurred between clientSendMs and clientReceiveMs (with no symmetry assumption):
  //   clientSendMs + offset - resolution <= serverTimeMs <= clientReceiveMs + offset + resolution
  // Rearranging for offset = (serverTime - clientTime):
  //   offsetLower = serverTimeMs - clientReceiveMs - resolution
  //   offsetUpper = serverTimeMs - clientSendMs + resolution
  const offsetLowerMs = sample.serverTimeMs - sample.clientReceiveMs - options.resolutionMs;
  const offsetUpperMs = sample.serverTimeMs - sample.clientSendMs + options.resolutionMs;

  return {
    ok: true,
    value: {
      ...sample,
      rttMs,
      offsetLowerMs,
      offsetUpperMs,
    },
  };
}

function phaseMidpoint(samples: ValidatedClockSample[], phase: CalibrationPhase): number | null {
  const subset = samples.filter((s) => s.phase === phase);
  if (subset.length === 0) return null;
  const best = subset.reduce((min, cur) => (cur.rttMs < min.rttMs ? cur : min));
  return (best.offsetLowerMs + best.offsetUpperMs) / 2;
}

/**
 * Intersects validated /api/time probe intervals conservatively without assuming symmetric RTT.
 * Detects empty intersections (clock jumps / inconsistent servers), phase drift, and wide uncertainty.
 */
export function calibrateClockOffset(
  samples: ClockSample[],
  options: CalibrationOptions = {},
): CalibrationResult {
  const resolutionMs = options.resolutionMs ?? 1;
  const maxSampleRttMs = options.maxSampleRttMs ?? 1500;
  const maxUncertaintyMs = options.maxUncertaintyMs ?? 500;
  const maxDriftMs = options.maxDriftMs ?? 200;

  const acceptedSamples: ValidatedClockSample[] = [];
  const rejectedSamples: Array<{ sample: ClockSample; reason: string }> = [];

  for (const sample of samples) {
    const result = validateClockSample(sample, { resolutionMs, maxSampleRttMs });
    if (result.ok) {
      acceptedSamples.push(result.value);
    } else {
      rejectedSamples.push({ sample, reason: result.reason });
    }
  }

  if (acceptedSamples.length === 0) {
    return {
      valid: false,
      reason: 'no valid calibration samples collected',
      acceptedSamples,
      rejectedSamples,
      offsetLowerMs: Number.NaN,
      offsetUpperMs: Number.NaN,
      offsetMidMs: Number.NaN,
      uncertaintyMs: Number.POSITIVE_INFINITY,
      minRttMs: Number.POSITIVE_INFINITY,
      driftMs: Number.POSITIVE_INFINITY,
    };
  }

  const offsetLowerMs = Math.max(...acceptedSamples.map((s) => s.offsetLowerMs));
  const offsetUpperMs = Math.min(...acceptedSamples.map((s) => s.offsetUpperMs));
  const minRttMs = Math.min(...acceptedSamples.map((s) => s.rttMs));

  const midpoints = (['pre', 'mid', 'post'] as CalibrationPhase[])
    .map((phase) => phaseMidpoint(acceptedSamples, phase))
    .filter((v): v is number => v !== null);
  const driftMs = midpoints.length >= 2 ? Math.max(...midpoints) - Math.min(...midpoints) : 0;

  if (offsetLowerMs > offsetUpperMs) {
    return {
      valid: false,
      reason: `inconsistent calibration intersection (lower ${offsetLowerMs.toFixed(2)}ms > upper ${offsetUpperMs.toFixed(2)}ms); likely clock jump or drift`,
      acceptedSamples,
      rejectedSamples,
      offsetLowerMs,
      offsetUpperMs,
      offsetMidMs: (offsetLowerMs + offsetUpperMs) / 2,
      uncertaintyMs: Number.POSITIVE_INFINITY,
      minRttMs,
      driftMs,
    };
  }

  const uncertaintyMs = offsetUpperMs - offsetLowerMs;
  const offsetMidMs = (offsetLowerMs + offsetUpperMs) / 2;

  if (driftMs > maxDriftMs) {
    return {
      valid: false,
      reason: `clock drift across benchmark phases (${driftMs.toFixed(2)}ms) exceeds limit (${maxDriftMs}ms)`,
      acceptedSamples,
      rejectedSamples,
      offsetLowerMs,
      offsetUpperMs,
      offsetMidMs,
      uncertaintyMs,
      minRttMs,
      driftMs,
    };
  }

  if (uncertaintyMs > maxUncertaintyMs) {
    return {
      valid: false,
      reason: `calibration uncertainty (${uncertaintyMs.toFixed(2)}ms) exceeds maxUncertaintyMs (${maxUncertaintyMs}ms)`,
      acceptedSamples,
      rejectedSamples,
      offsetLowerMs,
      offsetUpperMs,
      offsetMidMs,
      uncertaintyMs,
      minRttMs,
      driftMs,
    };
  }

  return {
    valid: true,
    acceptedSamples,
    rejectedSamples,
    offsetLowerMs,
    offsetUpperMs,
    offsetMidMs,
    uncertaintyMs,
    minRttMs,
    driftMs,
  };
}

export function computePercentiles(values: number[]): Percentiles {
  if (values.length === 0) {
    return { min: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (p: number): number => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[idx]!;
  };
  return {
    min: sorted[0]!,
    p50: pick(50),
    p95: pick(95),
    p99: pick(99),
    max: sorted[sorted.length - 1]!,
  };
}

export function computeDeliveryLatencyStats(
  measurements: Array<{ publishedAtMs: number; clientReceiveMs: number }>,
  calibration: Pick<CalibrationResult, 'offsetLowerMs' | 'offsetUpperMs' | 'offsetMidMs'>,
  thresholdMs = 1000,
): DeliveryLatencyStats {
  const lowerValues: number[] = [];
  const midValues: number[] = [];
  const upperValues: number[] = [];
  let exceedingThresholdLowerCount = 0;
  let exceedingThresholdUpperCount = 0;

  for (const m of measurements) {
    const lower = m.clientReceiveMs + calibration.offsetLowerMs - m.publishedAtMs;
    const mid = m.clientReceiveMs + calibration.offsetMidMs - m.publishedAtMs;
    const upper = m.clientReceiveMs + calibration.offsetUpperMs - m.publishedAtMs;
    lowerValues.push(lower);
    midValues.push(mid);
    upperValues.push(upper);
    if (lower > thresholdMs) exceedingThresholdLowerCount += 1;
    if (upper > thresholdMs) exceedingThresholdUpperCount += 1;
  }

  return {
    count: measurements.length,
    estimatedMid: computePercentiles(midValues),
    lowerBound: computePercentiles(lowerValues),
    upperBound: computePercentiles(upperValues),
    exceedingThresholdLowerCount,
    exceedingThresholdUpperCount,
    thresholdMs,
  };
}

export function evaluateBenchmarkVerdict(input: VerdictInput): VerdictOutput {
  const thresholdMs = input.thresholdMs ?? 1000;
  const reasons: string[] = [];

  // Demonstrable reliability failures are always FAIL regardless of clock calibration.
  if (input.missingMessages > 0) {
    reasons.push(`missing ${input.missingMessages} of ${input.expectedMessages} expected messages`);
  }
  if (input.duplicateMessages > 0) {
    reasons.push(`detected ${input.duplicateMessages} duplicate messages`);
  }
  if (input.outOfOrderMessages > 0) {
    reasons.push(`detected ${input.outOfOrderMessages} out-of-order messages`);
  }
  if (!input.replayPassed) {
    reasons.push('missed-ball reconnection replay verification failed');
  }
  if (reasons.length > 0) {
    return { verdict: 'FAIL', reasons };
  }

  if (!input.calibration.valid || !input.latencyStats || input.latencyStats.count === 0) {
    return {
      verdict: 'INCONCLUSIVE',
      reasons: [input.calibration.reason ?? 'insufficient calibration or delivery latency data'],
    };
  }

  // Even the optimistic lower bound exceeded the threshold -> demonstrable latency FAIL.
  if (input.latencyStats.exceedingThresholdLowerCount > 0) {
    return {
      verdict: 'FAIL',
      reasons: [
        `${input.latencyStats.exceedingThresholdLowerCount} deliveries demonstrably exceeded ${thresholdMs}ms (even at optimistic lower bound)`,
      ],
    };
  }

  // All conservative upper bounds are strictly below threshold -> defensible PASS.
  if (input.latencyStats.exceedingThresholdUpperCount === 0) {
    return {
      verdict: 'PASS',
      reasons: [
        `all ${input.receivedMessages}/${input.expectedMessages} messages received reliably and max conservative upper bound (${input.latencyStats.upperBound.max.toFixed(1)}ms) is <= ${thresholdMs}ms`,
      ],
    };
  }

  // Some upper bounds exceed threshold while all lower bounds are <= threshold -> INCONCLUSIVE.
  return {
    verdict: 'INCONCLUSIVE',
    reasons: [
      `${input.latencyStats.exceedingThresholdUpperCount} deliveries have conservative upper bound > ${thresholdMs}ms (max upper ${input.latencyStats.upperBound.max.toFixed(1)}ms, max lower ${input.latencyStats.lowerBound.max.toFixed(1)}ms); clock uncertainty prevents a definitive verdict`,
    ],
  };
}
