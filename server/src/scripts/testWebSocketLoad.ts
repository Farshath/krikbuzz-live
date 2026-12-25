import WebSocket from 'ws';

const BASE_HTTP_URL = (process.env.WS_LOAD_HTTP_URL ?? 'http://localhost:5000').replace(/\/+$/, '');
const BASE_WS_URL = (
  process.env.WS_LOAD_URL ?? BASE_HTTP_URL.replace(/^http/, 'ws')
).replace(/\/+$/, '');
const MATCH_ID = process.env.WS_LOAD_MATCH_ID ?? 'demo';
const CLIENT_COUNT = Number(process.env.WS_LOAD_CLIENTS ?? 50);
const TARGET_LIVE_BALLS = Number(process.env.WS_LOAD_BALLS ?? 20);
const MAX_WAIT_MS = Number(process.env.WS_LOAD_TIMEOUT_MS ?? 120_000);
const LATENCY_THRESHOLD_MS = 1000;

interface BallMessage {
  type: 'ball';
  seq: number;
  publishedAtMs?: number;
  timestamp?: string;
}

interface ReplayCompleteMessage {
  type: 'replay_complete';
  boundarySeq?: number;
  replayedCount?: number;
}

interface ClientMetrics {
  index: number;
  ws: WebSocket;
  replayComplete: boolean;
  boundarySeq: number;
  replayedCount: number;
  receivedSeqs: number[];
  latenciesMs: number[];
  duplicates: number;
  outOfOrder: number;
  lastSeq: number;
  maxLatencyMs: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function fetchBaselineSeq(): Promise<number> {
  const res = await fetch(`${BASE_HTTP_URL}/api/matches/${encodeURIComponent(MATCH_ID)}/scoreboard`);
  if (!res.ok) {
    throw new Error(`Failed to fetch scoreboard baseline: HTTP ${res.status}`);
  }
  const json = (await res.json()) as { lastSequence: number };
  return json.lastSequence;
}

async function runLoadTest(): Promise<void> {
  const startedAt = Date.now();
  const isLocalTarget = /localhost|127\.0\.0\.1/.test(BASE_WS_URL);

  console.log(`[ws-load] Target: ${BASE_WS_URL}/ws?matchId=${MATCH_ID}`);
  console.log(`[ws-load] Clients: ${CLIENT_COUNT}, Target live deliveries: ${TARGET_LIVE_BALLS}`);
  if (!isLocalTarget) {
    console.log(
      '[ws-load] Remote target note: one-way latency assumes clock synchronization between server and client host.',
    );
  }

  const baselineSeq = await fetchBaselineSeq();
  console.log(`[ws-load] Baseline sequence: ${baselineSeq} (measuring live seqs > ${baselineSeq})`);

  const clients: ClientMetrics[] = [];
  const serverPublishTimes = new Map<number, number>();
  const uniqueLiveSeqs = new Set<number>();
  let liveMeasurementStarted = false;
  let liveBaselineSeq = baselineSeq;
  let resolveDone!: () => void;
  let rejectDone!: (err: Error) => void;

  const donePromise = new Promise<void>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });

  const timeoutHandle = setTimeout(() => {
    rejectDone(
      new Error(
        `Timed out after ${MAX_WAIT_MS}ms waiting for ${TARGET_LIVE_BALLS} live deliveries across ${CLIENT_COUNT} clients.`,
      ),
    );
  }, MAX_WAIT_MS);

  const openPromises: Promise<void>[] = [];
  const replayPromises: Promise<void>[] = [];

  for (let i = 0; i < CLIENT_COUNT; i++) {
    const url = `${BASE_WS_URL}/ws?matchId=${encodeURIComponent(MATCH_ID)}&since=${baselineSeq}`;
    const ws = new WebSocket(url);
    const metrics: ClientMetrics = {
      index: i + 1,
      ws,
      replayComplete: false,
      boundarySeq: baselineSeq,
      replayedCount: 0,
      receivedSeqs: [],
      latenciesMs: [],
      duplicates: 0,
      outOfOrder: 0,
      lastSeq: baselineSeq,
      maxLatencyMs: 0,
    };
    clients.push(metrics);

    openPromises.push(
      new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', (err) => reject(err));
      }),
    );

    let markReplayDone!: () => void;
    replayPromises.push(
      new Promise<void>((resolve) => {
        markReplayDone = resolve;
      }),
    );

    ws.on('message', (raw) => {
      const receivedAt = Date.now();
      let payload: BallMessage | ReplayCompleteMessage | { type?: string };
      try {
        payload = JSON.parse(raw.toString('utf8')) as BallMessage | ReplayCompleteMessage;
      } catch {
        return;
      }

      if (payload.type === 'replay_complete') {
        const doneMsg = payload as ReplayCompleteMessage;
        metrics.replayComplete = true;
        if (typeof doneMsg.boundarySeq === 'number') {
          metrics.boundarySeq = doneMsg.boundarySeq;
          metrics.lastSeq = Math.max(metrics.lastSeq, doneMsg.boundarySeq);
        }
        markReplayDone();
        return;
      }

      if (payload.type !== 'ball' || typeof (payload as BallMessage).seq !== 'number') {
        return;
      }

      const ball = payload as BallMessage;
      // Separate initial replay/sync deliveries strictly from steady-state live broadcasts.
      if (!metrics.replayComplete) {
        if (ball.seq > baselineSeq) {
          metrics.replayedCount += 1;
        }
        metrics.lastSeq = Math.max(metrics.lastSeq, ball.seq);
        return;
      }

      if (!liveMeasurementStarted || ball.seq <= liveBaselineSeq) {
        metrics.lastSeq = Math.max(metrics.lastSeq, ball.seq);
        return;
      }

      if (metrics.receivedSeqs.includes(ball.seq)) {
        metrics.duplicates += 1;
        return;
      }

      if (ball.seq < metrics.lastSeq) {
        metrics.outOfOrder += 1;
      }

      metrics.lastSeq = ball.seq;
      metrics.receivedSeqs.push(ball.seq);
      uniqueLiveSeqs.add(ball.seq);

      const referenceMs =
        typeof ball.publishedAtMs === 'number'
          ? ball.publishedAtMs
          : ball.timestamp
            ? new Date(ball.timestamp).getTime()
            : receivedAt;

      const latencyMs = Math.max(0, receivedAt - referenceMs);
      metrics.latenciesMs.push(latencyMs);
      metrics.maxLatencyMs = Math.max(metrics.maxLatencyMs, latencyMs);

      if (!serverPublishTimes.has(ball.seq)) {
        serverPublishTimes.set(ball.seq, referenceMs);
      }

      if (
        uniqueLiveSeqs.size >= TARGET_LIVE_BALLS &&
        clients.every((c) => c.receivedSeqs.length >= TARGET_LIVE_BALLS)
      ) {
        resolveDone();
      }
    });
  }

  try {
    await Promise.all(openPromises);
    await Promise.all(replayPromises);
    // Lock live baseline strictly after EVERY client has completed its initial replay.
    liveBaselineSeq = clients.reduce((max, c) => Math.max(max, c.boundarySeq, c.lastSeq), baselineSeq);
    const totalSyncReplayed = clients.reduce((sum, c) => sum + c.replayedCount, 0);
    liveMeasurementStarted = true;
    console.log(
      `[ws-load] All ${CLIENT_COUNT} clients synced (replay_complete). Sync-phase balls skipped: ${totalSyncReplayed}. Live baseline: ${liveBaselineSeq}. Measuring ${TARGET_LIVE_BALLS} new live balls...`,
    );
    await donePromise;
  } finally {
    clearTimeout(timeoutHandle);
    for (const client of clients) {
      if (client.ws.readyState === WebSocket.OPEN || client.ws.readyState === WebSocket.CONNECTING) {
        client.ws.close(1000, 'Load test complete');
      }
    }
  }

  const totalDurationMs = Date.now() - startedAt;
  const expectedSeqs = [...uniqueLiveSeqs].sort((a, b) => a - b).slice(0, TARGET_LIVE_BALLS);
  const expectedSet = new Set(expectedSeqs);

  let totalReceived = 0;
  let totalMissing = 0;
  let totalDuplicates = 0;
  let totalOutOfOrder = 0;
  const allLatencies: number[] = [];
  let slowestClient = clients[0];

  for (const client of clients) {
    const gotSet = new Set(client.receivedSeqs.filter((s) => expectedSet.has(s)));
    totalReceived += gotSet.size;
    totalMissing += expectedSeqs.length - gotSet.size;
    totalDuplicates += client.duplicates;
    totalOutOfOrder += client.outOfOrder;
    allLatencies.push(...client.latenciesMs.slice(0, TARGET_LIVE_BALLS));
    if (client.maxLatencyMs > slowestClient.maxLatencyMs) {
      slowestClient = client;
    }
  }

  allLatencies.sort((a, b) => a - b);
  const minLatency = allLatencies[0] ?? 0;
  const maxLatency = allLatencies[allLatencies.length - 1] ?? 0;
  const avgLatency =
    allLatencies.length > 0
      ? Math.round((allLatencies.reduce((s, v) => s + v, 0) / allLatencies.length) * 100) / 100
      : 0;
  const medianLatency = percentile(allLatencies, 50);
  const p95Latency = percentile(allLatencies, 95);
  const p99Latency = percentile(allLatencies, 99);
  const within1s = allLatencies.filter((ms) => ms <= LATENCY_THRESHOLD_MS).length;
  const within1sPct =
    allLatencies.length > 0 ? Math.round((within1s / allLatencies.length) * 10000) / 100 : 0;

  const intervals: number[] = [];
  for (let i = 1; i < expectedSeqs.length; i++) {
    const prev = serverPublishTimes.get(expectedSeqs[i - 1]);
    const curr = serverPublishTimes.get(expectedSeqs[i]);
    if (prev !== undefined && curr !== undefined) {
      intervals.push(curr - prev);
    }
  }
  const sortedIntervals = [...intervals].sort((a, b) => a - b);
  const minIntervalMs = sortedIntervals.length > 0 ? sortedIntervals[0] : 0;
  const maxIntervalMs = sortedIntervals.length > 0 ? sortedIntervals[sortedIntervals.length - 1] : 0;
  const avgIntervalMs =
    intervals.length > 0
      ? Math.round(intervals.reduce((a, b) => a + b, 0) / intervals.length)
      : 0;
  const medianIntervalMs = percentile(sortedIntervals, 50);
  const p95IntervalMs = percentile(sortedIntervals, 95);
  const over3sCount = intervals.filter((ms) => ms > 3000).length;
  const zeroIntervalCount = intervals.filter((ms) => ms === 0).length;

  console.log('\n=== 50-CLIENT WEBSOCKET LOAD TEST REPORT ===');
  console.log(`Connected clients:       ${CLIENT_COUNT}`);
  console.log(`Expected deliveries:     ${CLIENT_COUNT * expectedSeqs.length} (${expectedSeqs.length} balls x ${CLIENT_COUNT} clients)`);
  console.log(`Actual received:         ${totalReceived}`);
  console.log(`Missing deliveries:      ${totalMissing}`);
  console.log(`Duplicate deliveries:    ${totalDuplicates}`);
  console.log(`Out-of-order deliveries: ${totalOutOfOrder}`);
  console.log(`Latency min (ms):        ${minLatency}`);
  console.log(`Latency avg (ms):        ${avgLatency}`);
  console.log(`Latency median (ms):     ${medianLatency}`);
  console.log(`Latency P95 (ms):        ${p95Latency}`);
  console.log(`Latency P99 (ms):        ${p99Latency}`);
  console.log(`Latency max (ms):        ${maxLatency}`);
  console.log(`Within 1000ms:           ${within1sPct}% (${within1s}/${allLatencies.length})`);
  console.log(`Slowest client:          #${slowestClient.index} (max ${slowestClient.maxLatencyMs}ms)`);
  console.log(
    `Simulator intervals:     min=${minIntervalMs}ms, avg=${avgIntervalMs}ms, median=${medianIntervalMs}ms, p95=${p95IntervalMs}ms, max=${maxIntervalMs}ms, >3000ms=${over3sCount}, zero=${zeroIntervalCount}`,
  );
  console.log(`Total test duration:     ${totalDurationMs}ms`);

  const passed =
    totalMissing === 0 &&
    totalDuplicates === 0 &&
    totalOutOfOrder === 0 &&
    within1sPct === 100 &&
    maxLatency <= LATENCY_THRESHOLD_MS;

  console.log(`Result:                  ${passed ? 'PASSED' : 'FAILED'}`);
  if (!passed) {
    process.exitCode = 1;
  }
}

runLoadTest().catch((error: unknown) => {
  console.error('[ws-load] FAILED:', error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
});
