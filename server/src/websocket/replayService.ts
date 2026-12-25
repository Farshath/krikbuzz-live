import { getPrismaClient } from '../config/database';
import { sendOrderedBall, sendSystemNotice } from './connectionManager';
import { mapBallRowToEventDTO, serializeBallMessage } from './messageSerializer';
import {
  MAX_BUFFERED_BYTES,
  MAX_CONCURRENT_REPLAYS,
  REPLAY_PAGE_SIZE,
  type ClientConnection,
  type ReplayRepository,
} from './websocket.types';

/**
 * Default Prisma-backed replay repository using indexed range scans on @@unique([matchId, seq]).
 */
export function createPrismaReplayRepository(): ReplayRepository {
  return {
    async matchExists(matchId) {
      const prisma = getPrismaClient();
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      return Boolean(match);
    },

    async getLatestSequence(matchId) {
      const prisma = getPrismaClient();
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { lastSequence: true },
      });
      return match?.lastSequence ?? 0;
    },

    async getBallsInRange(matchId, afterSeq, upToSeq, limit) {
      const prisma = getPrismaClient();
      const rows = await prisma.ball.findMany({
        where: {
          matchId,
          seq: {
            gt: afterSeq,
            lte: upToSeq,
          },
        },
        orderBy: { seq: 'asc' },
        take: limit,
        select: {
          seq: true,
          matchId: true,
          overNumber: true,
          ballNumber: true,
          batterRuns: true,
          extraRuns: true,
          extraType: true,
          totalRuns: true,
          isLegal: true,
          isFreeHit: true,
          isWicket: true,
          wicketType: true,
          scoreRunsAfter: true,
          scoreWicketsAfter: true,
          scoreLegalBallsAfter: true,
          createdAt: true,
          innings: {
            select: {
              inningsNumber: true,
              matchCycle: { select: { cycleNumber: true } },
            },
          },
          striker: { select: { name: true } },
          nonStriker: { select: { name: true } },
          bowler: { select: { name: true } },
          dismissedPlayer: { select: { name: true } },
        },
      });

      return rows.map(mapBallRowToEventDTO);
    },
  };
}

/**
 * Simple async semaphore bounding simultaneous database replay queries
 * during reconnection storms.
 */
class ReplaySemaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {}

  async acquire(): Promise<void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiters.push(resolve);
    });
    this.active += 1;
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.waiters.shift();
    if (next) {
      next();
    }
  }
}

export interface ReplayServiceOptions {
  repository?: ReplayRepository;
  pageSize?: number;
  maxConcurrentReplays?: number;
  maxBufferedBytes?: number;
}

/**
 * Race-safe missed-ball replay and transition-to-live coordinator.
 *
 * Precondition: The connection MUST already be registered in MatchRoomManager
 * with mode='REPLAYING' BEFORE calling replayAndGoLive() so any live events
 * arriving during boundary capture or pagination are buffered in liveBuffer.
 */
export class ReplayService {
  private readonly repository: ReplayRepository;
  private readonly pageSize: number;
  private readonly semaphore: ReplaySemaphore;
  private readonly maxBufferedBytes: number;

  constructor(options: ReplayServiceOptions = {}) {
    this.repository = options.repository ?? createPrismaReplayRepository();
    this.pageSize = options.pageSize ?? REPLAY_PAGE_SIZE;
    this.semaphore = new ReplaySemaphore(options.maxConcurrentReplays ?? MAX_CONCURRENT_REPLAYS);
    this.maxBufferedBytes = options.maxBufferedBytes ?? MAX_BUFFERED_BYTES;
  }

  async replayRange(
    connection: ClientConnection,
    afterSeq: number,
    upToSeq: number,
  ): Promise<boolean> {
    let cursor = afterSeq;

    while (!connection.closed && cursor < upToSeq) {
      const page = await this.repository.getBallsInRange(
        connection.matchId,
        cursor,
        upToSeq,
        this.pageSize,
      );

      if (connection.closed) {
        return false;
      }

      if (page.length === 0) {
        break;
      }

      for (const ball of page) {
        if (connection.closed) {
          return false;
        }
        const result = sendOrderedBall(connection, ball, serializeBallMessage(ball), this.maxBufferedBytes);
        if (result.slowClosed) {
          return false;
        }
        cursor = Math.max(cursor, ball.seq);
      }

      if (page.length < this.pageSize) {
        break;
      }
    }

    return !connection.closed;
  }

  async replayAndGoLive(connection: ClientConnection): Promise<void> {
    await this.semaphore.acquire();
    try {
      if (connection.closed) {
        return;
      }

      const boundarySeq = await this.repository.getLatestSequence(connection.matchId);
      if (connection.closed) {
        return;
      }

      const startSeq = connection.requestedSince;

      // Recoverable handling if client requests a sequence beyond stored history.
      if (connection.requestedSince > boundarySeq) {
        sendSystemNotice(connection, {
          type: 'sync_notice',
          matchId: connection.matchId,
          requestedSince: connection.requestedSince,
          latestSeq: boundarySeq,
          message: 'Requested sequence is ahead of latest persisted sequence; synced to latest.',
        });
        connection.lastSentSeq = boundarySeq;
      } else if (connection.requestedSince < boundarySeq) {
        const ok = await this.replayRange(connection, connection.requestedSince, boundarySeq);
        if (!ok || connection.closed) {
          return;
        }
        connection.lastSentSeq = Math.max(connection.lastSentSeq, boundarySeq);
      } else {
        connection.lastSentSeq = boundarySeq;
      }

      // Drain buffered live events in strictly ascending seq order.
      // Any asynchronous gap recovery loops until liveBuffer is empty with zero await
      // between checking length === 0 and flipping mode = 'LIVE'.
      while (!connection.closed) {
        if (connection.liveBuffer.length === 0) {
          connection.mode = 'LIVE';
          // Explicit boundary so clients can stop counting recovered deliveries deterministically.
          sendSystemNotice(connection, {
            type: 'replay_complete',
            matchId: connection.matchId,
            boundarySeq: connection.lastSentSeq,
            replayedCount: Math.max(0, connection.lastSentSeq - startSeq),
          });
          return;
        }

        const batch = connection.liveBuffer.splice(0, connection.liveBuffer.length);
        batch.sort((a, b) => a.seq - b.seq);

        for (const ball of batch) {
          if (connection.closed) {
            return;
          }
          if (ball.seq <= connection.lastSentSeq) {
            continue;
          }
          if (connection.lastSentSeq > 0 && ball.seq > connection.lastSentSeq + 1) {
            const recovered = await this.replayRange(
              connection,
              connection.lastSentSeq,
              ball.seq - 1,
            );
            if (!recovered || connection.closed) {
              return;
            }
          }
          const result = sendOrderedBall(
            connection,
            ball,
            serializeBallMessage(ball),
            this.maxBufferedBytes,
          );
          if (result.slowClosed) {
            return;
          }
        }
      }
    } finally {
      this.semaphore.release();
    }
  }

  async recoverGapAndSend(
    connection: ClientConnection,
    missingUpToSeq: number,
  ): Promise<void> {
    if (connection.closed || connection.gapRecoveryInFlight) {
      return;
    }
    connection.gapRecoveryInFlight = true;
    connection.mode = 'REPLAYING';

    try {
      await this.semaphore.acquire();
      try {
        const ok = await this.replayRange(connection, connection.lastSentSeq, missingUpToSeq);
        if (!ok || connection.closed) {
          return;
        }
      } finally {
        this.semaphore.release();
      }

      while (!connection.closed) {
        if (connection.liveBuffer.length === 0) {
          connection.mode = 'LIVE';
          return;
        }
        const batch = connection.liveBuffer.splice(0, connection.liveBuffer.length);
        batch.sort((a, b) => a.seq - b.seq);
        for (const ball of batch) {
          if (connection.closed || ball.seq <= connection.lastSentSeq) {
            continue;
          }
          if (connection.lastSentSeq > 0 && ball.seq > connection.lastSentSeq + 1) {
            const ok = await this.replayRange(connection, connection.lastSentSeq, ball.seq - 1);
            if (!ok || connection.closed) return;
          }
          const result = sendOrderedBall(
            connection,
            ball,
            serializeBallMessage(ball),
            this.maxBufferedBytes,
          );
          if (result.slowClosed) return;
        }
      }
    } finally {
      connection.gapRecoveryInFlight = false;
    }
  }
}
