import WebSocket from 'ws';

const BASE_HTTP_URL = (process.env.WS_REPLAY_HTTP_URL ?? 'http://localhost:5000').replace(/\/+$/, '');
const BASE_WS_URL = (
  process.env.WS_REPLAY_URL ?? BASE_HTTP_URL.replace(/^http/, 'ws')
).replace(/\/+$/, '');
const MATCH_ID = process.env.WS_REPLAY_MATCH_ID ?? 'demo';

interface BallPayload {
  type: 'ball';
  seq: number;
}

function connectClient(since: number): {
  ws: WebSocket;
  waitForBallCount: (count: number, timeoutMs: number) => Promise<number[]>;
  getReceived: () => number[];
  getDuplicates: () => number;
  getOutOfOrder: () => number;
  close: () => void;
} {
  const ws = new WebSocket(`${BASE_WS_URL}/ws?matchId=${encodeURIComponent(MATCH_ID)}&since=${since}`);
  const received: number[] = [];
  let duplicates = 0;
  let outOfOrder = 0;
  let last = since;
  let targetCount = Infinity;
  let onTarget: ((seqs: number[]) => void) | null = null;
  let onFailure: ((err: Error) => void) | null = null;
  let activeTimer: ReturnType<typeof setTimeout> | null = null;

  const clearActiveWait = () => {
    if (activeTimer !== null) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    onTarget = null;
    onFailure = null;
  };

  ws.on('error', (err) => {
    const fail = onFailure;
    clearActiveWait();
    if (fail) {
      fail(new Error(`WebSocket error: ${err.message}`));
    }
  });

  ws.on('message', (raw) => {
    let parsed: BallPayload | { type?: string };
    try {
      parsed = JSON.parse(raw.toString('utf8')) as BallPayload;
    } catch {
      return;
    }
    if (parsed.type !== 'ball' || typeof (parsed as BallPayload).seq !== 'number') {
      return;
    }
    const seq = (parsed as BallPayload).seq;
    if (received.includes(seq)) {
      duplicates += 1;
      return;
    }
    if (seq < last) {
      outOfOrder += 1;
    }
    last = seq;
    received.push(seq);

    if (received.length >= targetCount && onTarget) {
      const cb = onTarget;
      clearActiveWait();
      cb([...received]);
    }
  });

  return {
    ws,
    waitForBallCount(count, timeoutMs) {
      if (received.length >= count) {
        return Promise.resolve([...received]);
      }
      targetCount = count;
      return new Promise<number[]>((resolve, reject) => {
        activeTimer = setTimeout(() => {
          clearActiveWait();
          reject(new Error(`Timed out waiting for ${count} deliveries (got ${received.length})`));
        }, timeoutMs);
        onTarget = (seqs) => {
          resolve(seqs);
        };
        onFailure = (err) => {
          reject(err);
        };
      });
    },
    getReceived: () => [...received],
    getDuplicates: () => duplicates,
    getOutOfOrder: () => outOfOrder,
    close: () => {
      clearActiveWait();
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1000, 'Replay test complete');
      } else if (ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    },
  };
}

async function fetchLatestSeq(): Promise<number> {
  const res = await fetch(`${BASE_HTTP_URL}/api/matches/${encodeURIComponent(MATCH_ID)}/scoreboard`);
  if (!res.ok) throw new Error(`Scoreboard fetch failed: HTTP ${res.status}`);
  const data = (await res.json()) as { lastSequence: number };
  return data.lastSequence;
}

async function fetchRestBalls(since: number): Promise<number[]> {
  const res = await fetch(
    `${BASE_HTTP_URL}/api/matches/${encodeURIComponent(MATCH_ID)}/balls?since=${since}`,
  );
  if (!res.ok) throw new Error(`REST balls fetch failed: HTTP ${res.status}`);
  const data = (await res.json()) as { balls: Array<{ seq: number }> };
  return data.balls.map((b) => b.seq);
}

async function runReplayTest(): Promise<void> {
  let client1: ReturnType<typeof connectClient> | null = null;
  let client2: ReturnType<typeof connectClient> | null = null;

  try {
    const startSeq = await fetchLatestSeq();
    console.log(`[ws-replay] Initial scoreboard lastSequence: ${startSeq}`);

    // 1. Connect and receive 3 live deliveries.
    client1 = connectClient(startSeq);
    const initialBalls = await client1.waitForBallCount(3, 30_000);
    const lastProcessedSeq = initialBalls[initialBalls.length - 1];
    client1.close();
    client1 = null;
    console.log(`[ws-replay] Phase 1 received: [${initialBalls.join(', ')}]. Disconnected at seq=${lastProcessedSeq}.`);

    // 2. Wait until at least 5 new deliveries commit while disconnected.
    const waitStart = Date.now();
    let currentSeq = lastProcessedSeq;
    while (Date.now() - waitStart < 45_000) {
      currentSeq = await fetchLatestSeq();
      if (currentSeq >= lastProcessedSeq + 5) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    if (currentSeq < lastProcessedSeq + 5) {
      throw new Error(
        `Only ${currentSeq - lastProcessedSeq} balls committed while disconnected (expected >= 5).`,
      );
    }
    const missedExpected = currentSeq - lastProcessedSeq;
    console.log(`[ws-replay] While disconnected, committed up to seq=${currentSeq} (${missedExpected} missed).`);

    // 3. Reconnect with saved lastProcessedSeq, receive all missed + 2 live deliveries.
    client2 = connectClient(lastProcessedSeq);
    const targetCount = missedExpected + 2;
    const recoveredPlusLive = await client2.waitForBallCount(targetCount, 30_000);
    const duplicates = client2.getDuplicates();
    const outOfOrder = client2.getOutOfOrder();
    client2.close();
    client2 = null;

    // 4. Compare recovered prefix against REST history endpoint.
    const restSeqs = await fetchRestBalls(lastProcessedSeq);
    const restPrefix = restSeqs.slice(0, missedExpected);
    const wsPrefix = recoveredPlusLive.slice(0, missedExpected);

    const exactMatch =
      wsPrefix.length === restPrefix.length &&
      wsPrefix.every((seq, idx) => seq === restPrefix[idx]);
    const strictlyAscending = recoveredPlusLive.every(
      (seq, idx) => idx === 0 || seq === recoveredPlusLive[idx - 1] + 1,
    );

    console.log('\n=== WEBSOCKET RECONNECTION & REPLAY REPORT ===');
    console.log(`Disconnected at seq:     ${lastProcessedSeq}`);
    console.log(`Missed count:            ${missedExpected}`);
    console.log(`WS recovered + live:     [${recoveredPlusLive.join(', ')}]`);
    console.log(`REST prefix comparison:  [${restPrefix.join(', ')}]`);
    console.log(`Matches REST history:    ${exactMatch}`);
    console.log(`Strictly ascending:      ${strictlyAscending}`);
    console.log(`Duplicates:              ${duplicates}`);
    console.log(`Out-of-order:            ${outOfOrder}`);
    console.log(`Live continued:          ${recoveredPlusLive.length >= missedExpected + 2}`);

    const passed = exactMatch && strictlyAscending && duplicates === 0 && outOfOrder === 0;
    console.log(`Result:                  ${passed ? 'PASSED' : 'FAILED'}`);
    if (!passed) {
      process.exitCode = 1;
    }
  } finally {
    client1?.close();
    client2?.close();
  }
}

runReplayTest().catch((error: unknown) => {
  console.error('[ws-replay] FAILED:', error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
});
