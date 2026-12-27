/**
 * Phase 12A.2 — Accurate Production WebSocket Latency Benchmark
 *
 * Reusable read-only benchmark script measuring server-publication-to-client-receipt
 * latency across concurrent WebSocket clients using bracketed /api/time clock calibration.
 *
 * Note: Measurements cover `publishedAtMs` (server post-commit broadcast time) to client
 * receipt only. They do NOT include unmeasured pre-publication DB/engine processing time.
 *
 * Usage:
 *   npm.cmd run bench:ws-latency --workspace=server -- --base-url=https://krikbuzz-live-700g.onrender.com
 */

import WebSocket from 'ws';
import {
  MonotonicEpochClock,
  calibrateClockOffset,
  computeDeliveryLatencyStats,
  computePercentiles,
  evaluateBenchmarkVerdict,
  type CalibrationPhase,
  type ClockSample,
} from './latencyCalibration';

interface CliOptions {
  baseUrl: string;
  matchId: string;
  clients: number;
  deliveries: number;
  replayClients: number;
  connectSpacingMs: number;
  maxDurationMs: number;
  calibrationSamplesPre: number;
  calibrationSamplesMid: number;
  calibrationSamplesPost: number;
}

interface BallPayload {
  type: 'ball';
  matchId: string;
  seq: number;
  publishedAtMs?: number;
}

interface ReplayCompletePayload {
  type: 'replay_complete';
  matchId: string;
  boundarySeq: number;
  replayedCount: number;
}

function parseArg(args: string[], name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const match = args.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length).trim() : fallback;
}

function parseOptions(argv: string[]): CliOptions {
  const baseUrl = parseArg(argv, 'base-url', 'http://localhost:5000').replace(/\/+$/, '');
  const matchId = parseArg(argv, 'match', 'demo');
  const clients = Number(parseArg(argv, 'clients', '50'));
  const deliveries = Number(parseArg(argv, 'deliveries', '30'));
  const replayClients = Number(parseArg(argv, 'replay-clients', '5'));
  const connectSpacingMs = Number(parseArg(argv, 'connect-spacing-ms', '40'));
  const maxDurationMs = Number(parseArg(argv, 'timeout-ms', '180000'));
  const calibrationSamplesPre = Number(parseArg(argv, 'cal-pre', '8'));
  const calibrationSamplesMid = Number(parseArg(argv, 'cal-mid', '4'));
  const calibrationSamplesPost = Number(parseArg(argv, 'cal-post', '8'));

  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error(`Invalid --base-url: ${baseUrl}`);
  }
  if (!Number.isInteger(clients) || clients < 1 || clients > 200) {
    throw new Error(`Invalid --clients: ${clients}`);
  }
  if (!Number.isInteger(deliveries) || deliveries < 1 || deliveries > 200) {
    throw new Error(`Invalid --deliveries: ${deliveries}`);
  }
  if (!Number.isInteger(replayClients) || replayClients < 1 || replayClients > clients) {
    throw new Error(`Invalid --replay-clients: ${replayClients}`);
  }

  return {
    baseUrl,
    matchId,
    clients,
    deliveries,
    replayClients,
    connectSpacingMs,
    maxDurationMs,
    calibrationSamplesPre,
    calibrationSamplesMid,
    calibrationSamplesPost,
  };
}

function toWsBaseUrl(httpBaseUrl: string): string {
  return httpBaseUrl.replace(/^http/i, 'ws');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson<T>(url: string, timeoutMs = 10_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function collectClockSamples(
  baseUrl: string,
  clock: MonotonicEpochClock,
  phase: CalibrationPhase,
  count: number,
): Promise<ClockSample[]> {
  const samples: ClockSample[] = [];
  for (let i = 0; i < count; i += 1) {
    const clientSendMs = clock.now();
    const data = await fetchJson<{ serverTimeMs: number }>(`${baseUrl}/api/time`, 5_000);
    const clientReceiveMs = clock.now();
    samples.push({
      phase,
      clientSendMs,
      clientReceiveMs,
      serverTimeMs: data.serverTimeMs,
    });
    if (i < count - 1) {
      await sleep(150);
    }
  }
  return samples;
}

function closeSockets(sockets: WebSocket[]): void {
  for (const ws of sockets) {
    try {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000, 'benchmark_complete');
      }
    } catch {
      // Ignore cleanup close errors
    }
  }
}

async function run(): Promise<void> {
  const opts = parseOptions(process.argv.slice(2));
  const clock = new MonotonicEpochClock();
  const wsBase = toWsBaseUrl(opts.baseUrl);
  const sockets: WebSocket[] = [];
  const allSamples: ClockSample[] = [];

  const deadline = setTimeout(() => {
    closeSockets(sockets);
    console.error(`ERROR: Benchmark exceeded timeout (${opts.maxDurationMs}ms)`);
    process.exit(1);
  }, opts.maxDurationMs);

  try {
    console.log(`[bench] target=${opts.baseUrl} match=${opts.matchId} clients=${opts.clients} deliveries=${opts.deliveries}`);
    const healthBefore = await fetchJson<{ status: string }>(`${opts.baseUrl}/api/health`);
    const readyBefore = await fetchJson<{ status: string }>(`${opts.baseUrl}/api/ready`);
    const scoreboard = await fetchJson<{ lastSequence: number }>(
      `${opts.baseUrl}/api/matches/${encodeURIComponent(opts.matchId)}/scoreboard`,
    );
    console.log(
      `[bench] pre-check health=${healthBefore.status} ready=${readyBefore.status} lastSeq=${scoreboard.lastSequence}`,
    );

    allSamples.push(...(await collectClockSamples(opts.baseUrl, clock, 'pre', opts.calibrationSamplesPre)));

    const startSeq = scoreboard.lastSequence;
    const measurements: Array<{ seq: number; publishedAtMs: number; clientReceiveMs: number }> = [];
    const seenByClient = new Map<number, Set<number>>();
    const lastSeqByClient = new Map<number, number>();
    const publishedAtBySeq = new Map<number, number>();
    const syncedClients = new Set<number>();

    let duplicateMessages = 0;
    let outOfOrderMessages = 0;
    let missingPublishedAtMs = 0;
    let targetFirstSeq: number | null = null;
    let midCalibrationStarted = false;

    const livePromise = new Promise<void>((resolve, reject) => {
      let connected = 0;
      let settled = false;

      const checkDone = (): void => {
        if (settled || targetFirstSeq === null) return;
        const targetLastSeq = targetFirstSeq + opts.deliveries - 1;
        const capturedUniqueSeqs = new Set(
          measurements.filter((m) => m.seq >= targetFirstSeq! && m.seq <= targetLastSeq).map((m) => m.seq),
        );
        if (
          !midCalibrationStarted &&
          capturedUniqueSeqs.size >= Math.floor(opts.deliveries / 2)
        ) {
          midCalibrationStarted = true;
          void collectClockSamples(opts.baseUrl, clock, 'mid', opts.calibrationSamplesMid)
            .then((midSamples) => allSamples.push(...midSamples))
            .catch(() => {
              // Calibration report will flag missing/failed samples
            });
        }

        const expectedForWindow = opts.clients * opts.deliveries;
        const inWindowCount = measurements.filter(
          (m) => m.seq >= targetFirstSeq! && m.seq <= targetLastSeq,
        ).length;
        if (inWindowCount >= expectedForWindow) {
          settled = true;
          resolve();
        }
      };

      const connectAll = async (): Promise<void> => {
        for (let i = 0; i < opts.clients; i += 1) {
          const clientId = i;
          seenByClient.set(clientId, new Set());
          const wsUrl = `${wsBase}/ws?matchId=${encodeURIComponent(opts.matchId)}&since=${startSeq}`;
          const ws = new WebSocket(wsUrl);
          sockets.push(ws);

          ws.on('open', () => {
            connected += 1;
          });

          ws.on('error', (err) => {
            if (!settled) {
              settled = true;
              reject(new Error(`WebSocket client ${clientId} error: ${err.message}`));
            }
          });

          ws.on('message', (raw) => {
            const clientReceiveMs = clock.now();
            let parsed: BallPayload | ReplayCompletePayload | { type: string };
            try {
              parsed = JSON.parse(raw.toString()) as BallPayload | ReplayCompletePayload | { type: string };
            } catch {
              return;
            }

            if (parsed.type === 'replay_complete') {
              syncedClients.add(clientId);
              return;
            }
            if (parsed.type !== 'ball') {
              return;
            }
            const ball = parsed as BallPayload;
            if (!syncedClients.has(clientId)) {
              return;
            }

            if (targetFirstSeq === null && connected === opts.clients) {
              targetFirstSeq = ball.seq;
            }
            if (targetFirstSeq === null || ball.seq < targetFirstSeq) {
              return;
            }
            const targetLastSeq = targetFirstSeq + opts.deliveries - 1;
            if (ball.seq > targetLastSeq) {
              return;
            }

            const seen = seenByClient.get(clientId)!;
            if (seen.has(ball.seq)) {
              duplicateMessages += 1;
              return;
            }
            seen.add(ball.seq);

            const prevSeq = lastSeqByClient.get(clientId);
            if (prevSeq !== undefined && ball.seq < prevSeq) {
              outOfOrderMessages += 1;
            }
            lastSeqByClient.set(clientId, ball.seq);

            if (typeof ball.publishedAtMs !== 'number' || !Number.isFinite(ball.publishedAtMs)) {
              missingPublishedAtMs += 1;
              return;
            }

            if (!publishedAtBySeq.has(ball.seq)) {
              publishedAtBySeq.set(ball.seq, ball.publishedAtMs);
            }
            measurements.push({
              seq: ball.seq,
              publishedAtMs: ball.publishedAtMs,
              clientReceiveMs,
            });
            checkDone();
          });

          await sleep(opts.connectSpacingMs);
        }
      };

      void connectAll().catch((err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
    });

    await livePromise;

    // 5-client reconnection and missed-ball replay verification
    const replayLastSeq =
      targetFirstSeq !== null ? targetFirstSeq + opts.deliveries - 1 : scoreboard.lastSequence;
    const replayTargets = sockets.slice(0, opts.replayClients);
    for (const ws of replayTargets) {
      ws.close(1000, 'replay_test');
    }
    // Wait long enough for ~4-5 deliveries to commit on a 2000ms cadence
    await sleep(10_500);

    let replayPassed = true;
    await Promise.all(
      Array.from({ length: opts.replayClients }, (_, idx) => {
        return new Promise<void>((resolve) => {
          const wsUrl = `${wsBase}/ws?matchId=${encodeURIComponent(opts.matchId)}&since=${replayLastSeq}`;
          const ws = new WebSocket(wsUrl);
          sockets.push(ws);
          const replayed: number[] = [];
          let sawReplayComplete = false;
          const timer = setTimeout(() => {
            replayPassed = false;
            ws.close();
            resolve();
          }, 15_000);

          ws.on('message', (raw) => {
            let parsed: BallPayload | ReplayCompletePayload | { type: string };
            try {
              parsed = JSON.parse(raw.toString()) as BallPayload | ReplayCompletePayload | { type: string };
            } catch {
              return;
            }
            if (parsed.type === 'ball') {
              const seq = (parsed as BallPayload).seq;
              if (!sawReplayComplete) {
                replayed.push(seq);
              } else {
                const ordered = replayed.every((s, i) => i === 0 || s === replayed[i - 1]! + 1);
                if (replayed.length === 0 || !ordered || replayed[0] !== replayLastSeq + 1) {
                  replayPassed = false;
                }
                clearTimeout(timer);
                ws.close();
                resolve();
              }
            } else if (parsed.type === 'replay_complete') {
              sawReplayComplete = true;
            }
          });
          ws.on('error', () => {
            replayPassed = false;
            clearTimeout(timer);
            resolve();
          });
          void idx;
        });
      }),
    );

    closeSockets(sockets);

    allSamples.push(...(await collectClockSamples(opts.baseUrl, clock, 'post', opts.calibrationSamplesPost)));
    const healthAfter = await fetchJson<{ status: string }>(`${opts.baseUrl}/api/health`);
    const readyAfter = await fetchJson<{ status: string }>(`${opts.baseUrl}/api/ready`);

    const calibration = calibrateClockOffset(allSamples);
    const expectedMessages = opts.clients * opts.deliveries;
    const receivedMessages = measurements.length;
    const missingMessages = Math.max(0, expectedMessages - receivedMessages);

    const latencyStats = calibration.valid
      ? computeDeliveryLatencyStats(measurements, calibration, 1000)
      : null;

    const sortedSeqs = [...publishedAtBySeq.keys()].sort((a, b) => a - b);
    const simIntervals: number[] = [];
    for (let i = 1; i < sortedSeqs.length; i += 1) {
      const prev = publishedAtBySeq.get(sortedSeqs[i - 1]!)!;
      const curr = publishedAtBySeq.get(sortedSeqs[i]!)!;
      simIntervals.push(curr - prev);
    }

    const verdict = evaluateBenchmarkVerdict({
      calibration,
      expectedMessages,
      receivedMessages,
      missingMessages: missingMessages + missingPublishedAtMs,
      duplicateMessages,
      outOfOrderMessages,
      replayPassed,
      latencyStats,
      thresholdMs: 1000,
    });

    console.log('\n=== PHASE 12A.2 BENCHMARK REPORT ===');
    console.log(`Target: ${opts.baseUrl} (match=${opts.matchId})`);
    console.log(`Health/Ready before: ${healthBefore.status}/${readyBefore.status}`);
    console.log(`Health/Ready after:  ${healthAfter.status}/${readyAfter.status}`);
    console.log(`Clients: ${opts.clients} | Expected: ${expectedMessages} | Received: ${receivedMessages}`);
    console.log(`Missing: ${missingMessages} | Missing publishedAtMs: ${missingPublishedAtMs} | Dupes: ${duplicateMessages} | OOO: ${outOfOrderMessages}`);
    console.log(`Replay (${opts.replayClients} clients): ${replayPassed ? 'PASS' : 'FAIL'}`);
    console.log(`Clock calibration valid: ${calibration.valid} (accepted=${calibration.acceptedSamples.length}, rejected=${calibration.rejectedSamples.length})`);
    if (calibration.valid) {
      console.log(`Offset bounds (server - client): [${calibration.offsetLowerMs.toFixed(2)}ms, ${calibration.offsetUpperMs.toFixed(2)}ms] (uncertainty=${calibration.uncertaintyMs.toFixed(2)}ms, drift=${calibration.driftMs.toFixed(2)}ms, minRTT=${calibration.minRttMs.toFixed(2)}ms)`);
    } else {
      console.log(`Calibration issue: ${calibration.reason}`);
    }
    if (latencyStats) {
      console.log(`Estimated latency mid (ms): min=${latencyStats.estimatedMid.min.toFixed(1)} p50=${latencyStats.estimatedMid.p50.toFixed(1)} p95=${latencyStats.estimatedMid.p95.toFixed(1)} p99=${latencyStats.estimatedMid.p99.toFixed(1)} max=${latencyStats.estimatedMid.max.toFixed(1)}`);
      console.log(`Lower bound (ms):           min=${latencyStats.lowerBound.min.toFixed(1)} p50=${latencyStats.lowerBound.p50.toFixed(1)} p95=${latencyStats.lowerBound.p95.toFixed(1)} p99=${latencyStats.lowerBound.p99.toFixed(1)} max=${latencyStats.lowerBound.max.toFixed(1)}`);
      console.log(`Conservative upper (ms):    min=${latencyStats.upperBound.min.toFixed(1)} p50=${latencyStats.upperBound.p50.toFixed(1)} p95=${latencyStats.upperBound.p95.toFixed(1)} p99=${latencyStats.upperBound.p99.toFixed(1)} max=${latencyStats.upperBound.max.toFixed(1)}`);
      console.log(`Exceeding 1000ms (lower / upper): ${latencyStats.exceedingThresholdLowerCount} / ${latencyStats.exceedingThresholdUpperCount}`);
    }
    const intervalStats = computePercentiles(simIntervals);
    console.log(`Simulator intervals (${simIntervals.length}): min=${intervalStats.min}ms p50=${intervalStats.p50}ms p95=${intervalStats.p95}ms max=${intervalStats.max}ms`);
    console.log(`Scope note: latency measures server publishedAtMs -> client receipt only (excludes pre-publication processing).`);
    console.log(`VERDICT: ${verdict.verdict} — ${verdict.reasons.join('; ')}`);

    if (verdict.verdict === 'FAIL') {
      process.exitCode = 1;
    }
  } finally {
    clearTimeout(deadline);
    closeSockets(sockets);
  }
}

void run().catch((err: unknown) => {
  console.error('[bench] fatal:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
