import { performance } from 'node:perf_hooks';
import { disconnectDatabase } from '../config/database';
import { createSimulatorService, type DeliveryTimingTelemetry } from '../services/simulator.service';
import { SimulatorScheduler } from '../simulator/simulatorScheduler';

const WARMUP_BALLS = 5;
const MEASURED_BALLS = 50;
const INTERVAL_MS = Number(process.env.SIMULATOR_INTERVAL_MS ?? 2000);

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function summarize(values: number[]): {
  min: number;
  avg: number;
  median: number;
  p95: number;
  p99: number;
  max: number;
} {
  const sorted = [...values].sort((a, b) => a - b);
  const avg =
    values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : 0;
  return {
    min: Math.round((sorted[0] ?? 0) * 100) / 100,
    avg: Math.round(avg * 100) / 100,
    median: Math.round(percentile(sorted, 50) * 100) / 100,
    p95: Math.round(percentile(sorted, 95) * 100) / 100,
    p99: Math.round(percentile(sorted, 99) * 100) / 100,
    max: Math.round((sorted[sorted.length - 1] ?? 0) * 100) / 100,
  };
}

async function runBenchmark(): Promise<void> {
  const simulatorService = createSimulatorService();
  const seenSeqs = new Set<number>();
  let duplicates = 0;
  let outOfOrder = 0;
  let prevSeq = 0;

  const commitTimesPerf: number[] = [];
  const genDurations: number[] = [];
  const txDurations: number[] = [];
  const drifts: number[] = [];
  let cacheHits = 0;
  let transitions = 0;
  let totalTicks = 0;

  let lastTelemetry: DeliveryTimingTelemetry | null = null;
  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const scheduler = new SimulatorScheduler({
    matchId: 'demo',
    intervalMs: INTERVAL_MS,
    tick: async () => {
      const ball = await simulatorService.simulateOneDelivery('demo', {
        onTelemetry: (t) => {
          lastTelemetry = t;
        },
      });
      totalTicks += 1;

      if (totalTicks <= WARMUP_BALLS) {
        return;
      }

      if (seenSeqs.has(ball.seq)) {
        duplicates += 1;
      } else {
        seenSeqs.add(ball.seq);
      }
      if (prevSeq > 0 && ball.seq < prevSeq) {
        outOfOrder += 1;
      }
      prevSeq = ball.seq;

      commitTimesPerf.push(performance.now());
      if (lastTelemetry) {
        genDurations.push(lastTelemetry.generationDurationMs);
        txDurations.push(lastTelemetry.txStartToEndMs);
        if (lastTelemetry.usedHistoryCache) cacheHits += 1;
        if (lastTelemetry.wasTransition) transitions += 1;
      }

      if (seenSeqs.size >= MEASURED_BALLS) {
        resolveDone();
      }
    },
    onTickMeasured: (_elapsed, metrics) => {
      if (totalTicks > WARMUP_BALLS && metrics) {
        drifts.push(metrics.driftMs);
      }
    },
    onError: (err) => {
      console.error('[timing-bench] tick error:', err instanceof Error ? err.message : 'Unknown');
    },
  });

  console.log(
    `[timing-bench] Running ${WARMUP_BALLS} warmup + ${MEASURED_BALLS} measured deliveries (target ${INTERVAL_MS}ms)...`,
  );
  scheduler.start(0);
  await done;
  scheduler.stop();
  await disconnectDatabase();

  const intervals: number[] = [];
  for (let i = 1; i < commitTimesPerf.length; i++) {
    intervals.push(commitTimesPerf[i] - commitTimesPerf[i - 1]);
  }

  const intervalStats = summarize(intervals);
  const genStats = summarize(genDurations);
  const txStats = summarize(txDurations);
  const driftStats = summarize(drifts);
  const over3s = intervals.filter((ms) => ms > 3000).length;
  const zeroIntervals = intervals.filter((ms) => ms <= 0).length;

  console.log('\n=== 50-DELIVERY STEADY-STATE SIMULATOR TIMING REPORT ===');
  console.log(`Target cadence (ms):     ${INTERVAL_MS}`);
  console.log(`Warm-up deliveries:      ${WARMUP_BALLS}`);
  console.log(`Measured unique balls:   ${seenSeqs.size}`);
  console.log(`Duplicate seq count:     ${duplicates}`);
  console.log(`Out-of-order seq count:  ${outOfOrder}`);
  console.log(`History cache hits:      ${cacheHits}/${seenSeqs.size}`);
  console.log(`Transitions in window:   ${transitions}`);
  console.log(`Generation (ms):         min=${genStats.min}, avg=${genStats.avg}, max=${genStats.max}`);
  console.log(`DB TX duration (ms):     min=${txStats.min}, avg=${txStats.avg}, p95=${txStats.p95}, max=${txStats.max}`);
  console.log(
    `Commit intervals (ms):   min=${intervalStats.min}, avg=${intervalStats.avg}, median=${intervalStats.median}, p95=${intervalStats.p95}, p99=${intervalStats.p99}, max=${intervalStats.max}`,
  );
  console.log(`Intervals > 3000ms:      ${over3s}/${intervals.length}`);
  console.log(`Zero-duration intervals: ${zeroIntervals}`);
  console.log(`Scheduler drift (ms):    min=${driftStats.min}, avg=${driftStats.avg}, max=${driftStats.max}`);
}

void runBenchmark();
