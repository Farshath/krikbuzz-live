import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../src/app';
import { MatchEventPublisher } from '../src/simulator/matchEvents';
import type { BallEventDTO } from '../src/types/cricket';
import {
  attachWebSocketServer,
  type AttachedWebSocketHub,
} from '../src/websocket/websocketServer';
import {
  WS_CLOSE_SLOW_CLIENT,
  type ReplayRepository,
} from '../src/websocket/websocket.types';

function makeBall(
  seq: number,
  matchId = 'demo',
  overrides: Partial<BallEventDTO> = {},
): BallEventDTO {
  return {
    type: 'ball',
    seq,
    matchId,
    cycleNumber: 1,
    innings: 1,
    over: Math.floor((seq - 1) / 6),
    ball: ((seq - 1) % 6) + 1,
    batter: 'Aravind Karthik',
    nonStriker: 'Suresh Menon',
    bowler: 'Varun Shetty',
    batterRuns: 1,
    extraRuns: 0,
    totalRuns: 1,
    extraType: 'NONE',
    isLegal: true,
    isFreeHit: false,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    scoreAfter: {
      runs: seq,
      wickets: 0,
      legalBalls: seq,
      overs: `${Math.floor(seq / 6)}.${seq % 6}`,
    },
    timestamp: new Date('2026-12-24T12:00:00.000Z').toISOString(),
    ...overrides,
  };
}

interface TestServerHarness {
  port: number;
  wsBase: string;
  eventPublisher: MatchEventPublisher;
  hub: AttachedWebSocketHub;
  store: Map<string, BallEventDTO[]>;
  commitBall: (ball: BallEventDTO) => void;
  close: () => Promise<void>;
}

async function createTestWsServer(options?: {
  matches?: string[];
  pageSize?: number;
  heartbeatIntervalMs?: number;
  maxBufferedBytes?: number;
  maxLiveBufferSize?: number;
  onBeforeBoundary?: () => Promise<void>;
  onBeforePage?: (afterSeq: number, upToSeq: number) => Promise<void>;
}): Promise<TestServerHarness> {
  const knownMatches = new Set(options?.matches ?? ['demo', 'other']);
  const store = new Map<string, BallEventDTO[]>();
  for (const id of knownMatches) {
    store.set(id, []);
  }

  const repository: ReplayRepository = {
    async matchExists(matchId) {
      return knownMatches.has(matchId);
    },
    async getLatestSequence(matchId) {
      if (options?.onBeforeBoundary) {
        await options.onBeforeBoundary();
      }
      const list = store.get(matchId) ?? [];
      return list.length > 0 ? list[list.length - 1].seq : 0;
    },
    async getBallsInRange(matchId, afterSeq, upToSeq, limit) {
      if (options?.onBeforePage) {
        await options.onBeforePage(afterSeq, upToSeq);
      }
      const list = store.get(matchId) ?? [];
      return list
        .filter((ball) => ball.seq > afterSeq && ball.seq <= upToSeq)
        .sort((a, b) => a.seq - b.seq)
        .slice(0, limit);
    },
  };

  const eventPublisher = new MatchEventPublisher();
  const app = createApp();
  const httpServer = http.createServer(app);
  const hub = attachWebSocketServer(httpServer, {
    eventPublisher,
    repository,
    pageSize: options?.pageSize ?? 5,
    heartbeatIntervalMs: options?.heartbeatIntervalMs ?? 60_000,
    maxBufferedBytes: options?.maxBufferedBytes,
    maxLiveBufferSize: options?.maxLiveBufferSize,
  });

  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });

  const { port } = httpServer.address() as AddressInfo;

  return {
    port,
    wsBase: `ws://127.0.0.1:${port}`,
    eventPublisher,
    hub,
    store,
    commitBall(ball) {
      const list = store.get(ball.matchId) ?? [];
      list.push(ball);
      store.set(ball.matchId, list);
      eventPublisher.publish(ball);
    },
    async close() {
      await hub.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

function openSocketWithMessages(url: string): Promise<{
  ws: WebSocket;
  msgs: Array<Record<string, unknown>>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const msgs: Array<Record<string, unknown>> = [];
    // Attach message listener BEFORE 'open' so fast replay frames are never dropped.
    ws.on('message', (raw) => {
      msgs.push(JSON.parse(raw.toString('utf8')) as Record<string, unknown>);
    });
    ws.once('open', () => resolve({ ws, msgs }));
    ws.once('error', (err) => reject(err));
  });
}

function expectUpgradeRejected(url: string, expectedStatus: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let settled = false;

    ws.once('unexpected-response', (_req, res) => {
      settled = true;
      res.resume();
      if (res.statusCode === expectedStatus) {
        resolve();
      } else {
        reject(new Error(`Expected HTTP ${expectedStatus}, got ${res.statusCode}`));
      }
    });

    ws.once('open', () => {
      if (!settled) {
        ws.close();
        reject(new Error(`Expected upgrade rejection ${expectedStatus}, but socket opened`));
      }
    });

    ws.once('error', (err) => {
      if (!settled) {
        reject(err);
      }
    });
  });
}

function openSocket(url: string): Promise<WebSocket> {
  return openSocketWithMessages(url).then(({ ws }) => ws);
}

function collectMessages(ws: WebSocket): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [];
  ws.on('message', (raw) => {
    messages.push(JSON.parse(raw.toString('utf8')) as Record<string, unknown>);
  });
  return messages;
}

async function waitFor(condition: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

describe('Real-Time WebSocket Engine & Replay Integration', () => {
  const harnesses: TestServerHarness[] = [];

  async function setup(options?: Parameters<typeof createTestWsServer>[0]) {
    const harness = await createTestWsServer(options);
    harnesses.push(harness);
    return harness;
  }

  afterEach(async () => {
    while (harnesses.length > 0) {
      const h = harnesses.pop()!;
      await h.close();
    }
  });

  it('validates upgrade route, matchId, and since parameters strictly', async () => {
    const h = await setup();

    await expectUpgradeRejected(`${h.wsBase}/wrong?matchId=demo&since=0`, 404);
    await expectUpgradeRejected(`${h.wsBase}/ws?since=0`, 400);
    await expectUpgradeRejected(`${h.wsBase}/ws?matchId=demo`, 400);
    await expectUpgradeRejected(`${h.wsBase}/ws?matchId=demo&since=-1`, 400);
    await expectUpgradeRejected(`${h.wsBase}/ws?matchId=demo&since=abc`, 400);
    await expectUpgradeRejected(`${h.wsBase}/ws?matchId=demo&since=1.5`, 400);
    await expectUpgradeRejected(`${h.wsBase}/ws?matchId=unknown&since=0`, 404);
  });

  it('accepts public /ws connection, enforces exact { type: "ball", seq } contract, and rejects client publishing', async () => {
    const h = await setup();
    const ws = await openSocket(`${h.wsBase}/ws?matchId=demo&since=0`);
    const msgs = collectMessages(ws);

    await waitFor(() => h.hub.getStats().totalConnections === 1);

    h.commitBall(makeBall(1));
    await waitFor(() => msgs.length === 1);

    expect(msgs[0].type).toBe('ball');
    expect(msgs[0].seq).toBe(1);
    expect(Number.isInteger(msgs[0].seq)).toBe(true);
    expect(msgs[0].matchId).toBe('demo');

    // Attempt to publish a fake ball from client -> rejected cleanly.
    ws.send(JSON.stringify({ type: 'ball', seq: 999 }));
    await waitFor(() => msgs.length === 2);
    expect(msgs[1].type).toBe('error');

    ws.close();
    await waitFor(() => h.hub.getStats().totalConnections === 0);
    expect(h.hub.getStats().roomCount).toBe(0);
  });

  it('broadcasts to multiple fans in the same match room and isolates unrelated matches', async () => {
    const h = await setup();
    const fan1 = await openSocket(`${h.wsBase}/ws?matchId=demo&since=0`);
    const fan2 = await openSocket(`${h.wsBase}/ws?matchId=demo&since=0`);
    const otherFan = await openSocket(`${h.wsBase}/ws?matchId=other&since=0`);

    const msgs1 = collectMessages(fan1);
    const msgs2 = collectMessages(fan2);
    const msgsOther = collectMessages(otherFan);

    await waitFor(() => h.hub.getStats().totalConnections === 3);

    h.commitBall(makeBall(1, 'demo'));
    h.commitBall(makeBall(1, 'other'));

    await waitFor(() => msgs1.length === 1 && msgs2.length === 1 && msgsOther.length === 1);

    expect(msgs1[0].matchId).toBe('demo');
    expect(msgs2[0].matchId).toBe('demo');
    expect(msgsOther[0].matchId).toBe('other');

    fan1.close();
    fan2.close();
    otherFan.close();
  });

  it('replays historical deliveries across pagination, multiple innings, and match cycles with zero duplicates', async () => {
    const h = await setup({ pageSize: 2 });
    h.store.set('demo', [
      makeBall(1, 'demo', { cycleNumber: 1, innings: 1 }),
      makeBall(2, 'demo', { cycleNumber: 1, innings: 1 }),
      makeBall(3, 'demo', { cycleNumber: 1, innings: 2 }),
      makeBall(4, 'demo', { cycleNumber: 1, innings: 2 }),
      makeBall(5, 'demo', { cycleNumber: 2, innings: 1 }),
      makeBall(6, 'demo', { cycleNumber: 2, innings: 1 }),
    ]);

    const { ws, msgs } = await openSocketWithMessages(`${h.wsBase}/ws?matchId=demo&since=0`);
    await waitFor(() => msgs.filter((m) => m.type === 'ball').length === 6);

    const ballMsgs = msgs.filter((m) => m.type === 'ball');
    expect(ballMsgs.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ballMsgs.map((m) => `${m.cycleNumber}:${m.innings}`)).toEqual([
      '1:1',
      '1:1',
      '1:2',
      '1:2',
      '2:1',
      '2:1',
    ]);

    // Replay from intermediate sequence.
    const { ws: wsMid, msgs: midMsgs } = await openSocketWithMessages(
      `${h.wsBase}/ws?matchId=demo&since=3`,
    );
    await waitFor(() => midMsgs.filter((m) => m.type === 'ball').length === 3);
    expect(midMsgs.filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual([4, 5, 6]);

    // Duplicate publish is skipped.
    h.eventPublisher.publish(makeBall(6, 'demo'));
    h.commitBall(makeBall(7, 'demo', { cycleNumber: 2, innings: 1 }));
    await waitFor(() => midMsgs.filter((m) => m.type === 'ball').length === 4);
    expect(midMsgs.filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual([4, 5, 6, 7]);

    ws.close();
    wsMid.close();
  });

  it('prevents race conditions when live deliveries arrive DURING boundary capture and replay', async () => {
    let injectedDuringBoundary = false;
    let injectedDuringPage = false;
    const harnessBox: { current: TestServerHarness | null } = { current: null };

    const h = await setup({
      pageSize: 2,
      async onBeforeBoundary() {
        if (!injectedDuringBoundary && harnessBox.current) {
          injectedDuringBoundary = true;
          // Commits seq 4 BEFORE boundary query returns!
          harnessBox.current.commitBall(makeBall(4));
        }
      },
      async onBeforePage() {
        if (!injectedDuringPage && harnessBox.current) {
          injectedDuringPage = true;
          // Commits seq 5 and seq 6 WHILE historical replay is fetching!
          harnessBox.current.commitBall(makeBall(5));
          harnessBox.current.commitBall(makeBall(6));
        }
      },
    });
    harnessBox.current = h;

    h.store.set('demo', [makeBall(1), makeBall(2), makeBall(3)]);

    const { ws, msgs } = await openSocketWithMessages(`${h.wsBase}/ws?matchId=demo&since=1`);

    await waitFor(() => msgs.filter((m) => m.type === 'ball').length === 5);

    // Must deliver 2, 3, 4, 5, 6 with zero gaps, zero duplicates, strictly ascending!
    expect(msgs.filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual([2, 3, 4, 5, 6]);

    // Continue seamlessly with live delivery 7.
    h.commitBall(makeBall(7));
    await waitFor(() => msgs.filter((m) => m.type === 'ball').length === 6);
    expect(msgs.filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual([2, 3, 4, 5, 6, 7]);

    ws.close();
  });

  it('handles sync_notice cleanly when client requests since > latest sequence', async () => {
    const h = await setup();
    h.store.set('demo', [makeBall(1), makeBall(2)]);

    const { ws, msgs } = await openSocketWithMessages(`${h.wsBase}/ws?matchId=demo&since=99`);

    await waitFor(() => msgs.length >= 2);
    expect(msgs[0].type).toBe('sync_notice');
    expect(msgs[0].latestSeq).toBe(2);
    expect(msgs[1].type).toBe('replay_complete');

    h.commitBall(makeBall(3));
    await waitFor(() => msgs.some((m) => m.type === 'ball' && m.seq === 3));
    expect(msgs.filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual([3]);

    ws.close();
  });

  it('handles simultaneous reconnecting clients cleanly and supports graceful shutdown', async () => {
    const h = await setup({ pageSize: 2 });
    h.store.set('demo', [makeBall(1), makeBall(2), makeBall(3), makeBall(4), makeBall(5)]);

    const opened = await Promise.all(
      Array.from({ length: 15 }, () => openSocketWithMessages(`${h.wsBase}/ws?matchId=demo&since=0`)),
    );
    const allMsgs = opened.map((entry) => entry.msgs);

    await waitFor(() => allMsgs.every((list) => list.filter((m) => m.type === 'ball').length === 5));
    for (const list of allMsgs) {
      expect(list.filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual([1, 2, 3, 4, 5]);
    }

    await h.close();
    expect(h.hub.getStats().totalConnections).toBe(0);
    expect(h.hub.getStats().heartbeatRunning).toBe(false);
    // Prevent double-close warning in afterEach.
    harnesses.pop();
  });

  it('closes slow clients cleanly with WS_CLOSE_SLOW_CLIENT without blocking other fans', async () => {
    const h = await setup({ maxBufferedBytes: 1 });
    const fast = await openSocket(`${h.wsBase}/ws?matchId=demo&since=0`);
    const fastMsgs = collectMessages(fast);

    const slowWs = await openSocket(`${h.wsBase}/ws?matchId=demo&since=0`);
    let slowClosedCode: number | null = null;
    slowWs.once('close', (code) => {
      slowClosedCode = code;
    });

    await waitFor(() => {
      const room = h.hub.roomManager.getRoom('demo');
      return Boolean(room && room.size === 2 && [...room].every((c) => c.mode === 'LIVE'));
    });

    const room = h.hub.roomManager.getRoom('demo')!;
    // Pick the second connection (index 1) and simulate bufferedAmount overflow deterministically.
    const slowConn = [...room][1];
    Object.defineProperty(slowConn.ws, 'bufferedAmount', { value: 9999, configurable: true });

    h.commitBall(makeBall(1));
    await waitFor(() => slowClosedCode === WS_CLOSE_SLOW_CLIENT);
    expect(slowClosedCode).toBe(WS_CLOSE_SLOW_CLIENT);
    const fastBalls = fastMsgs.filter((m) => m.type === 'ball');
    expect(fastBalls).toHaveLength(1);
    expect(fastBalls[0].seq).toBe(1);

    fast.close();
  });

  it('keeps existing REST health endpoint working on the exact same HTTP server port', async () => {
    const h = await setup();
    const res = await fetch(`http://127.0.0.1:${h.port}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toStrictEqual({ status: 'ok' });
  });

  it('handles ring buffer exact boundaries (199, 200, 201) and falls back to DB for older seqs', async () => {
    const h = await setup({ pageSize: 50 });

    // Commit 199 balls (fits completely inside 200-delivery ring buffer).
    for (let seq = 1; seq <= 199; seq++) {
      h.commitBall(makeBall(seq));
    }
    const { ws: ws199, msgs: msgs199 } = await openSocketWithMessages(
      `${h.wsBase}/ws?matchId=demo&since=195`,
    );
    await waitFor(() => msgs199.filter((m) => m.type === 'ball').length === 4);
    expect(msgs199.filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual([196, 197, 198, 199]);
    const complete199 = msgs199.find((m) => m.type === 'replay_complete');
    expect(complete199?.replayedCount).toBe(4);
    ws199.close();

    // Commit ball 200 (exact capacity boundary).
    h.commitBall(makeBall(200));
    const { ws: ws200, msgs: msgs200 } = await openSocketWithMessages(
      `${h.wsBase}/ws?matchId=demo&since=0`,
    );
    await waitFor(() => msgs200.filter((m) => m.type === 'ball').length === 200);
    const balls200 = msgs200.filter((m) => m.type === 'ball');
    expect(balls200[0].seq).toBe(1);
    expect(balls200[199].seq).toBe(200);
    ws200.close();

    // Commit ball 201 (evicts seq 1 from ring buffer -> since=0 MUST fall back to DB!).
    h.commitBall(makeBall(201));
    const { ws: ws201, msgs: msgs201 } = await openSocketWithMessages(
      `${h.wsBase}/ws?matchId=demo&since=0`,
    );
    await waitFor(() => msgs201.filter((m) => m.type === 'ball').length === 201);
    const balls201 = msgs201.filter((m) => m.type === 'ball');
    expect(balls201[0].seq).toBe(1);
    expect(balls201[200].seq).toBe(201);
    ws201.close();
  });

  it('resets ring buffer when a non-contiguous external seq appears and falls back to DB safely', async () => {
    const h = await setup({ pageSize: 10 });
    // Store has 1..5, but only 1, 2, 4, 5 are published locally (simulating another writer committing seq 3).
    h.store.set('demo', [makeBall(1), makeBall(2), makeBall(3), makeBall(4), makeBall(5)]);
    h.eventPublisher.publish(makeBall(1));
    h.eventPublisher.publish(makeBall(2));
    // Jump over seq 3!
    h.eventPublisher.publish(makeBall(4));
    h.eventPublisher.publish(makeBall(5));

    const { ws, msgs } = await openSocketWithMessages(`${h.wsBase}/ws?matchId=demo&since=0`);
    await waitFor(() => msgs.filter((m) => m.type === 'ball').length === 5);

    // Client MUST receive 1, 2, 3, 4, 5 in strict order (zero silent skip of seq 3!).
    expect(msgs.filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual([1, 2, 3, 4, 5]);
    ws.close();
  });

  it('preserves original publishedAtMs when serving short-lag reconnects from ring buffer', async () => {
    const h = await setup({ pageSize: 10 });
    const beforePublish = Date.now();
    h.commitBall(makeBall(1));
    h.commitBall(makeBall(2));
    const afterPublish = Date.now();

    // Wait briefly so any freshly generated Date.now() would clearly exceed afterPublish.
    await new Promise((resolve) => setTimeout(resolve, 40));

    const { ws, msgs } = await openSocketWithMessages(`${h.wsBase}/ws?matchId=demo&since=0`);
    await waitFor(() => msgs.filter((m) => m.type === 'ball').length === 2);

    const balls = msgs.filter((m) => m.type === 'ball') as Array<{ seq: number; publishedAtMs?: number }>;
    expect(balls.map((b) => b.seq)).toEqual([1, 2]);
    for (const ball of balls) {
      expect(typeof ball.publishedAtMs).toBe('number');
      expect(ball.publishedAtMs).toBeGreaterThanOrEqual(beforePublish);
      expect(ball.publishedAtMs).toBeLessThanOrEqual(afterPublish);
    }
    ws.close();
  });
});
