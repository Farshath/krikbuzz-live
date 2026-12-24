import { getPrismaClient } from '../config/database';
import { AppError } from '../types/auth';
import type { BallEventDTO } from '../types/cricket';
import { mapBallRowToEventDTO } from '../websocket/messageSerializer';

export interface BallService {
  getBallsSince(matchId: string, since: number): Promise<{ balls: BallEventDTO[] }>;
}

export function createBallService(): BallService {
  return {
    async getBallsSince(matchId, since) {
      const prisma = getPrismaClient();

      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });

      if (!match) {
        throw new AppError(404, 'Match not found');
      }

      // Indexed range scan on @@unique([matchId, seq]). Never silently truncates results.
      const rows = await prisma.ball.findMany({
        where: {
          matchId,
          seq: { gt: since },
        },
        orderBy: { seq: 'asc' },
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
              matchCycle: {
                select: { cycleNumber: true },
              },
            },
          },
          striker: { select: { name: true } },
          nonStriker: { select: { name: true } },
          bowler: { select: { name: true } },
          dismissedPlayer: { select: { name: true } },
        },
      });

      const balls: BallEventDTO[] = rows.map(mapBallRowToEventDTO);

      return { balls };
    },
  };
}
