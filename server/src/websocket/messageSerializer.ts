import type { ExtraType, WicketType } from '../generated/prisma/client';
import type { BallEventDTO } from '../types/cricket';
import { formatOversFromLegalBalls } from '../utils/cricket';

export interface PersistedBallRow {
  seq: number;
  matchId: string;
  overNumber: number;
  ballNumber: number;
  batterRuns: number;
  extraRuns: number;
  extraType: ExtraType;
  totalRuns: number;
  isLegal: boolean;
  isFreeHit: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  scoreRunsAfter: number;
  scoreWicketsAfter: number;
  scoreLegalBallsAfter: number;
  createdAt: Date;
  innings: {
    inningsNumber: number;
    matchCycle: {
      cycleNumber: number;
    };
  };
  striker: { name: string };
  nonStriker: { name: string };
  bowler: { name: string };
  dismissedPlayer: { name: string } | null;
}

/**
 * Shared delivery serializer used by BOTH REST history (ball.service.ts)
 * and WebSocket replay/broadcast so payloads never drift.
 */
export function mapBallRowToEventDTO(row: PersistedBallRow): BallEventDTO {
  return {
    type: 'ball',
    seq: row.seq,
    matchId: row.matchId,
    cycleNumber: row.innings.matchCycle.cycleNumber,
    innings: row.innings.inningsNumber,
    over: row.overNumber,
    ball: row.ballNumber,
    batter: row.striker.name,
    nonStriker: row.nonStriker.name,
    bowler: row.bowler.name,
    batterRuns: row.batterRuns,
    extraRuns: row.extraRuns,
    totalRuns: row.totalRuns,
    extraType: row.extraType,
    isLegal: row.isLegal,
    isFreeHit: row.isFreeHit,
    isWicket: row.isWicket,
    wicketType: row.wicketType,
    dismissedPlayer: row.dismissedPlayer?.name ?? null,
    scoreAfter: {
      runs: row.scoreRunsAfter,
      wickets: row.scoreWicketsAfter,
      legalBalls: row.scoreLegalBallsAfter,
      overs: formatOversFromLegalBalls(row.scoreLegalBallsAfter),
    },
    timestamp: row.createdAt.toISOString(),
  };
}

/**
 * Serializes a committed ball event ONCE for fan-out to all clients in a match room.
 * Preserves mandatory top-level fields `type: "ball"` and integer `seq`.
 * Optionally attaches `publishedAtMs` for accurate same-machine latency telemetry.
 */
export function serializeBallMessage(ball: BallEventDTO, publishedAtMs?: number): string {
  if (publishedAtMs !== undefined) {
    return JSON.stringify({
      ...ball,
      type: 'ball',
      seq: ball.seq,
      publishedAtMs,
    });
  }
  return JSON.stringify({
    ...ball,
    type: 'ball',
    seq: ball.seq,
  });
}

export function serializeSystemMessage(payload: Record<string, unknown>): string {
  return JSON.stringify(payload);
}
