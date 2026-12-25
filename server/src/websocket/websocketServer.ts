import crypto from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { matchEventPublisher, type MatchDomainEvent, type MatchEventPublisher } from '../simulator/matchEvents';
import type { BallEventDTO } from '../types/cricket';
import { bufferLiveBall, sendOrderedBall, sendSystemNotice } from './connectionManager';
import { WebSocketHeartbeat } from './heartbeat';
import { MatchRoomManager } from './matchRoomManager';
import { serializeBallMessage, serializeSystemMessage } from './messageSerializer';
import { createPrismaReplayRepository, ReplayService } from './replayService';
import {
  HEARTBEAT_INTERVAL_MS,
  MAX_BUFFERED_BYTES,
  MAX_CONCURRENT_REPLAYS,
  MAX_INCOMING_PAYLOAD_BYTES,
  MAX_LIVE_BUFFER_SIZE,
  REPLAY_PAGE_SIZE,
  WEBSOCKET_PATH,
  WS_CLOSE_SHUTDOWN,
  type ClientConnection,
  type ReplayRepository,
} from './websocket.types';

export interface WebSocketServerOptions {
  eventPublisher?: MatchEventPublisher;
  repository?: ReplayRepository;
  heartbeatIntervalMs?: number;
  pageSize?: number;
  maxBufferedBytes?: number;
  maxLiveBufferSize?: number;
  maxConcurrentReplays?: number;
}

export interface AttachedWebSocketHub {
  wss: WebSocketServer;
  roomManager: MatchRoomManager;
  heartbeat: WebSocketHeartbeat;
  close: () => Promise<void>;
  getStats: () => {
    totalConnections: number;
    roomCount: number;
    heartbeatRunning: boolean;
  };
}

function rejectUpgrade(socket: Duplex, statusCode: number, message: string): void {
  const statusText = statusCode === 400 ? 'Bad Request' : statusCode === 404 ? 'Not Found' : 'Error';
  const body = JSON.stringify({ error: message });
  socket.write(
    `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
      `Content-Type: application/json\r\n` +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      `Connection: close\r\n\r\n` +
      body,
  );
  socket.destroy();
}

function parseUpgradeParams(req: IncomingMessage):
  | { ok: true; matchId: string; since: number }
  | { ok: false; statusCode: number; error: string } {
  const rawUrl = req.url ?? '';
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, 'http://localhost');
  } catch {
    return { ok: false, statusCode: 400, error: 'Malformed WebSocket URL' };
  }

  if (parsed.pathname !== WEBSOCKET_PATH) {
    return { ok: false, statusCode: 404, error: 'WebSocket endpoint not found' };
  }

  const matchId = parsed.searchParams.get('matchId')?.trim() ?? '';
  if (!matchId) {
    return { ok: false, statusCode: 400, error: 'matchId query parameter is required' };
  }

  const sinceRaw = parsed.searchParams.get('since');
  if (sinceRaw === null || sinceRaw.trim() === '') {
    return { ok: false, statusCode: 400, error: 'since query parameter is required' };
  }

  const trimmedSince = sinceRaw.trim();
  if (!/^\d+$/.test(trimmedSince)) {
    return { ok: false, statusCode: 400, error: 'since must be a non-negative safe integer' };
  }

  const since = Number(trimmedSince);
  if (!Number.isSafeInteger(since) || since < 0) {
    return { ok: false, statusCode: 400, error: 'since must be a non-negative safe integer' };
  }

  return { ok: true, matchId, since };
}

/**
 * Attaches a standards-compatible native `ws` server onto the existing Node HTTP server.
 * Serves REST + WebSocket on the same port at `/ws?matchId=<id>&since=<seq>`.
 */
export function attachWebSocketServer(
  httpServer: HttpServer,
  options: WebSocketServerOptions = {},
): AttachedWebSocketHub {
  const eventPublisher = options.eventPublisher ?? matchEventPublisher;
  const repository = options.repository ?? createPrismaReplayRepository();
  const maxBufferedBytes = options.maxBufferedBytes ?? MAX_BUFFERED_BYTES;
  const maxLiveBufferSize = options.maxLiveBufferSize ?? MAX_LIVE_BUFFER_SIZE;

  const roomManager = new MatchRoomManager();
  const replayService = new ReplayService({
    repository,
    pageSize: options.pageSize ?? REPLAY_PAGE_SIZE,
    maxConcurrentReplays: options.maxConcurrentReplays ?? MAX_CONCURRENT_REPLAYS,
    maxBufferedBytes,
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_INCOMING_PAYLOAD_BYTES,
  });

  // Short-lived in-memory caches prevent a 50-client connection burst from saturating
  // the Neon pg.Pool (which would starve both replay and the simulator's transactions).
  const verifiedMatchCache = new Map<string, number>(); // matchId -> expiresAtMs
  const inFlightMatchChecks = new Map<string, Promise<boolean>>();
  const MATCH_CACHE_TTL_MS = 60_000;
  const knownLatestSeq = new Map<string, number>();
  // Bounded ring buffer of recently COMMITTED deliveries (never uncommitted) paired
  // with their ORIGINAL post-commit publication timestamp so short-lag reconnects
  // never reset timestamps and never contend with simulator DB pool.
  const RECENT_RING_CAPACITY = 200;
  interface RingEntry {
    ball: BallEventDTO;
    publishedAtMs: number;
  }
  const recentCommittedByMatch = new Map<string, RingEntry[]>();

  const heartbeat = new WebSocketHeartbeat(
    roomManager,
    options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS,
  );
  heartbeat.start();

  // ONE shared listener on the post-commit matchEvents publisher (never per-connection!).
  const unsubscribeEvents = eventPublisher.subscribe((event: MatchDomainEvent) => {
    let livePublishedAtMs = 0;
    if (event.type === 'ball') {
      livePublishedAtMs = Date.now();
      const prev = knownLatestSeq.get(event.matchId) ?? 0;
      if (event.seq > prev) {
        knownLatestSeq.set(event.matchId, event.seq);
      }
      let ring = recentCommittedByMatch.get(event.matchId);
      if (!ring) {
        ring = [];
        recentCommittedByMatch.set(event.matchId, ring);
      }
      // Guarantee the ring buffer holds ONLY strictly contiguous committed deliveries.
      // If a gap appears (e.g. another process committed between ticks), reset the ring
      // to start fresh at event.seq so clients requesting older seqs fall back to PostgreSQL.
      if (ring.length === 0 || event.seq === ring[ring.length - 1].ball.seq + 1) {
        ring.push({ ball: event, publishedAtMs: livePublishedAtMs });
        if (ring.length > RECENT_RING_CAPACITY) {
          ring.shift();
        }
      } else if (event.seq > ring[ring.length - 1].ball.seq + 1) {
        ring.length = 0;
        ring.push({ ball: event, publishedAtMs: livePublishedAtMs });
      }
    }

    const room = roomManager.getRoom(event.matchId);
    if (!room || room.size === 0) {
      return;
    }

    if (event.type === 'ball') {
      // Serialize ONCE for all connected fans in this room. Zero DB queries per fan!
      const serialized = serializeBallMessage(event, livePublishedAtMs);
      const clients = [...room];

      for (const connection of clients) {
        if (connection.closed) {
          roomManager.remove(connection);
          continue;
        }

        if (connection.mode === 'REPLAYING') {
          const buffered = bufferLiveBall(connection, event, maxLiveBufferSize);
          if (!buffered) {
            roomManager.remove(connection);
          }
          continue;
        }

        const result = sendOrderedBall(connection, event, serialized, maxBufferedBytes);
        if (result.slowClosed) {
          roomManager.remove(connection);
        } else if (result.gapDetected) {
          bufferLiveBall(connection, event, maxLiveBufferSize);
          void replayService.recoverGapAndSend(connection, event.seq - 1).catch(() => {
            if (!connection.closed) {
              connection.closed = true;
              connection.mode = 'CLOSED';
              roomManager.remove(connection);
              connection.ws.close(1011, 'Failed to recover missed deliveries');
            }
          });
        }
      }
      return;
    }

    // Lifecycle events (match_start, innings_end, match_end) broadcast cleanly to live clients.
    const serializedLifecycle = serializeSystemMessage(event as unknown as Record<string, unknown>);
    for (const connection of [...room]) {
      if (!connection.closed && connection.mode === 'LIVE' && connection.ws.readyState === connection.ws.OPEN) {
        if (connection.ws.bufferedAmount <= maxBufferedBytes) {
          connection.ws.send(serializedLifecycle);
        }
      }
    }
  });

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const params = parseUpgradeParams(req);
    if (!params.ok) {
      rejectUpgrade(socket, params.statusCode, params.error);
      return;
    }

    void (async () => {
      const cachedExpiry = verifiedMatchCache.get(params.matchId);
      let exists = cachedExpiry !== undefined && cachedExpiry > Date.now();

      if (!exists) {
        try {
          let pending = inFlightMatchChecks.get(params.matchId);
          if (!pending) {
            pending = repository.matchExists(params.matchId).finally(() => {
              inFlightMatchChecks.delete(params.matchId);
            });
            inFlightMatchChecks.set(params.matchId, pending);
          }
          exists = await pending;
          if (exists) {
            verifiedMatchCache.set(params.matchId, Date.now() + MATCH_CACHE_TTL_MS);
          }
        } catch {
          rejectUpgrade(socket, 500, 'Unable to verify match');
          return;
        }
      }

      if (!exists) {
        rejectUpgrade(socket, 404, 'Match not found');
        return;
      }

      if (socket.destroyed) {
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
        wss.emit('connection', ws, params);
      });
    })();
  };

  wss.on(
    'connection',
    (ws: WebSocket, params: { matchId: string; since: number }) => {
      const connection: ClientConnection = {
        id: crypto.randomUUID(),
        matchId: params.matchId,
        ws,
        requestedSince: params.since,
        lastSentSeq: params.since,
        mode: 'REPLAYING',
        liveBuffer: [],
        isAlive: true,
        closed: false,
        gapRecoveryInFlight: false,
      };

      // Register in REPLAYING mode BEFORE capturing boundary or querying DB so zero live events are lost!
      roomManager.add(connection);

      // Fast path 1: client is exactly caught up with in-memory committed sequence.
      const cachedSeq = knownLatestSeq.get(params.matchId);
      const goLiveFastPath = cachedSeq !== undefined && params.since === cachedSeq;

      // Fast path 2: client lagged by a small number of balls that are all present
      // consecutively in the committed ring buffer (0 DB round-trips, zero pool contention).
      const ring = recentCommittedByMatch.get(params.matchId);
      const canServeFromRing =
        !goLiveFastPath &&
        cachedSeq !== undefined &&
        params.since < cachedSeq &&
        ring !== undefined &&
        ring.length > 0 &&
        params.since >= ring[0].ball.seq - 1 &&
        ring[ring.length - 1].ball.seq === cachedSeq;

      const cleanup = (): void => {
        if (connection.closed) {
          return;
        }
        connection.closed = true;
        connection.mode = 'CLOSED';
        connection.liveBuffer = [];
        roomManager.remove(connection);
      };

      ws.on('pong', () => {
        connection.isAlive = true;
      });

      ws.on('message', () => {
        // Prevent clients from injecting fake balls or unsupported commands.
        sendSystemNotice(connection, {
          type: 'error',
          error: 'Client-to-server publishing is not supported',
        });
      });

      ws.on('close', cleanup);
      ws.on('error', cleanup);

      if (goLiveFastPath) {
        connection.lastSentSeq = cachedSeq;
        connection.mode = 'LIVE';
        sendSystemNotice(connection, {
          type: 'replay_complete',
          matchId: params.matchId,
          boundarySeq: cachedSeq,
          replayedCount: 0,
        });
        return;
      }

      if (canServeFromRing && ring) {
        let ringFailed = false;
        let sentCount = 0;
        for (const entry of ring) {
          if (entry.ball.seq > params.since) {
            const result = sendOrderedBall(
              connection,
              entry.ball,
              serializeBallMessage(entry.ball, entry.publishedAtMs),
              maxBufferedBytes,
            );
            if (result.slowClosed || connection.closed) {
              roomManager.remove(connection);
              return;
            }
            if (result.gapDetected) {
              ringFailed = true;
              break;
            }
            if (result.sent) {
              sentCount += 1;
            }
          }
        }
        if (!ringFailed) {
          connection.lastSentSeq = cachedSeq;
          connection.mode = 'LIVE';
          sendSystemNotice(connection, {
            type: 'replay_complete',
            matchId: params.matchId,
            boundarySeq: cachedSeq,
            replayedCount: sentCount,
          });
          return;
        }
      }

      void replayService.replayAndGoLive(connection).catch(() => {
        if (!connection.closed) {
          sendSystemNotice(connection, {
            type: 'error',
            error: 'Replay failed; please reconnect with your last processed sequence',
          });
          cleanup();
          ws.close(1011, 'Replay failed');
        }
      });
    },
  );

  httpServer.on('upgrade', handleUpgrade);

  async function close(): Promise<void> {
    httpServer.off('upgrade', handleUpgrade);
    heartbeat.stop();
    unsubscribeEvents();

    const connections = roomManager.getAllConnections();
    for (const connection of connections) {
      connection.closed = true;
      connection.mode = 'CLOSED';
      connection.liveBuffer = [];
      if (connection.ws.readyState === connection.ws.OPEN || connection.ws.readyState === connection.ws.CONNECTING) {
        connection.ws.close(WS_CLOSE_SHUTDOWN, 'Server shutting down');
      }
    }
    roomManager.clear();

    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
  }

  return {
    wss,
    roomManager,
    heartbeat,
    close,
    getStats: () => ({
      totalConnections: roomManager.getTotalConnections(),
      roomCount: roomManager.getRoomCount(),
      heartbeatRunning: heartbeat.isRunning(),
    }),
  };
}
