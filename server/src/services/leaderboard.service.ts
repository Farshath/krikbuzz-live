import { getPrismaClient } from '../config/database';
import {
  matchEventPublisher,
  type LeaderboardEntryEvent,
  type MatchEventPublisher,
} from '../simulator/matchEvents';
import { AppError } from '../types/auth';
import type { ParticipationInput } from '../validators/leaderboard.schema';

// Free, non-redeemable achievement point rules enforced exclusively on the server.
export const PARTICIPATION_POINTS = {
  MATCH_CHECK_IN: 10,
  INNINGS_ENGAGEMENT: 5,
} as const;

export interface LeaderboardResponseDTO {
  matchId: string;
  cycleNumber: number;
  category?: 'predictions' | 'achievements';
  scope: 'current' | 'all';
  version: number;
  updatedAt: string;
  totalParticipants: number;
  entries: LeaderboardEntryEvent[];
}

export interface ParticipationHistoryItemDTO {
  id: string;
  type: 'MATCH_CHECK_IN' | 'INNINGS_ENGAGEMENT';
  cycleNumber: number;
  referenceKey: string;
  pointsAwarded: number;
  note: string | null;
  createdAt: string;
}

export interface MyParticipationResponseDTO {
  matchId: string;
  cycleNumber: number;
  currentInnings: number;
  rank: number | null;
  totalPoints: number;
  participationCount: number;
  availableActivities: Array<{
    type: 'MATCH_CHECK_IN' | 'INNINGS_ENGAGEMENT';
    inningsNumber?: 1 | 2;
    label: string;
    points: number;
    completed: boolean;
    available: boolean;
  }>;
  history: ParticipationHistoryItemDTO[];
}

export interface RecordParticipationResultDTO {
  participation: ParticipationHistoryItemDTO;
  leaderboard: LeaderboardResponseDTO;
}

export interface AggregatedUserScoreRow {
  userId: string;
  displayName: string;
  totalPoints: number;
  participationCount: number;
  lastParticipatedAt: Date;
}

export interface MatchCycleContext {
  matchId: string;
  matchCycleId: string;
  cycleNumber: number;
  currentInnings: number;
}

export interface LeaderboardRepository {
  getActiveMatchCycle(matchId: string): Promise<MatchCycleContext | null>;
  getAggregatedScores(input: {
    matchId: string;
    matchCycleId: string | null;
    category?: 'predictions' | 'achievements';
  }): Promise<AggregatedUserScoreRow[]>;
  getUserParticipationHistory(input: {
    userId: string;
    matchId: string;
    limit?: number;
  }): Promise<ParticipationHistoryItemDTO[]>;
  getUserCycleReferences(input: {
    userId: string;
    matchCycleId: string;
  }): Promise<Set<string>>;
  createParticipationWithLedger(input: {
    userId: string;
    matchId: string;
    matchCycleId: string;
    cycleNumber: number;
    type: 'MATCH_CHECK_IN' | 'INNINGS_ENGAGEMENT';
    referenceKey: string;
    pointsAwarded: number;
    note: string;
    reason: string;
  }): Promise<ParticipationHistoryItemDTO>;
}

function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  return 'code' in error && (error as { code?: unknown }).code === 'P2002';
}

/**
 * Pure deterministic ranking helper with standard competition tie ranking (1, 1, 3).
 * Ordering: totalPoints DESC -> participationCount DESC -> lastParticipatedAt ASC
 *           -> displayName ASC -> userId ASC.
 */
export function rankLeaderboardRows(rows: AggregatedUserScoreRow[]): LeaderboardEntryEvent[] {
  const sorted = [...rows].sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) {
      return b.totalPoints - a.totalPoints;
    }
    if (b.participationCount !== a.participationCount) {
      return b.participationCount - a.participationCount;
    }
    const timeDiff = a.lastParticipatedAt.getTime() - b.lastParticipatedAt.getTime();
    if (timeDiff !== 0) {
      return timeDiff;
    }
    const nameDiff = a.displayName.localeCompare(b.displayName);
    if (nameDiff !== 0) {
      return nameDiff;
    }
    return a.userId.localeCompare(b.userId);
  });

  const ranked: LeaderboardEntryEvent[] = [];
  let currentRank = 0;
  let prevPoints: number | null = null;
  let prevCount: number | null = null;

  for (let i = 0; i < sorted.length; i++) {
    const row = sorted[i];
    if (prevPoints === null || row.totalPoints !== prevPoints || row.participationCount !== prevCount) {
      currentRank = i + 1;
      prevPoints = row.totalPoints;
      prevCount = row.participationCount;
    }
    ranked.push({
      rank: currentRank,
      userId: row.userId,
      displayName: row.displayName,
      totalPoints: row.totalPoints,
      participationCount: row.participationCount,
    });
  }

  return ranked;
}

export function createPrismaLeaderboardRepository(): LeaderboardRepository {
  return {
    async getActiveMatchCycle(matchId) {
      const prisma = getPrismaClient();
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: {
          id: true,
          currentInnings: true,
          cycles: {
            orderBy: { cycleNumber: 'desc' },
            take: 1,
            select: {
              id: true,
              cycleNumber: true,
            },
          },
        },
      });
      if (!match || match.cycles.length === 0) {
        return null;
      }
      return {
        matchId: match.id,
        matchCycleId: match.cycles[0].id,
        cycleNumber: match.cycles[0].cycleNumber,
        currentInnings: match.currentInnings,
      };
    },

    async getAggregatedScores({ matchId, matchCycleId, category = 'predictions' }) {
      const prisma = getPrismaClient();
      const where = matchCycleId ? { matchId, matchCycleId } : { matchId };
      // Single DB groupBy aggregation — zero N+1 queries.
      // Official M4 prediction points live strictly separate from optional Phase 7A achievement points.
      const grouped =
        category === 'predictions'
          ? await prisma.predictionPointLedger.groupBy({
              by: ['userId'],
              where,
              _sum: { points: true },
              _count: { id: true },
              _max: { createdAt: true },
            })
          : await prisma.fanPointLedger.groupBy({
              by: ['userId'],
              where,
              _sum: { points: true },
              _count: { id: true },
              _max: { createdAt: true },
            });

      if (grouped.length === 0) {
        return [];
      }

      // Single batched user lookup selecting ONLY public id + display name (never email/hash/role).
      const users = await prisma.user.findMany({
        where: { id: { in: grouped.map((g) => g.userId) } },
        select: { id: true, name: true },
      });
      const nameById = new Map(users.map((u) => [u.id, u.name]));

      return grouped.map((g) => ({
        userId: g.userId,
        displayName: nameById.get(g.userId) ?? 'Fan',
        totalPoints: g._sum.points ?? 0,
        participationCount: g._count.id,
        lastParticipatedAt: g._max.createdAt ?? new Date(0),
      }));
    },

    async getUserParticipationHistory({ userId, matchId, limit = 25 }) {
      const prisma = getPrismaClient();
      const rows = await prisma.fanParticipation.findMany({
        where: { userId, matchId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: {
          id: true,
          type: true,
          referenceKey: true,
          pointsAwarded: true,
          note: true,
          createdAt: true,
          matchCycle: {
            select: { cycleNumber: true },
          },
        },
      });

      return rows.map((row) => ({
        id: row.id,
        type: row.type,
        cycleNumber: row.matchCycle.cycleNumber,
        referenceKey: row.referenceKey,
        pointsAwarded: row.pointsAwarded,
        note: row.note,
        createdAt: row.createdAt.toISOString(),
      }));
    },

    async getUserCycleReferences({ userId, matchCycleId }) {
      const prisma = getPrismaClient();
      const rows = await prisma.fanParticipation.findMany({
        where: { userId, matchCycleId },
        select: { type: true, referenceKey: true },
      });
      return new Set(rows.map((r) => `${r.type}:${r.referenceKey}`));
    },

    async createParticipationWithLedger(input) {
      const prisma = getPrismaClient();
      const created = await prisma.$transaction(async (tx) => {
        const participation = await tx.fanParticipation.create({
          data: {
            userId: input.userId,
            matchId: input.matchId,
            matchCycleId: input.matchCycleId,
            type: input.type,
            referenceKey: input.referenceKey,
            pointsAwarded: input.pointsAwarded,
            note: input.note,
          },
          select: {
            id: true,
            type: true,
            referenceKey: true,
            pointsAwarded: true,
            note: true,
            createdAt: true,
          },
        });

        await tx.fanPointLedger.create({
          data: {
            userId: input.userId,
            matchId: input.matchId,
            matchCycleId: input.matchCycleId,
            participationId: participation.id,
            points: input.pointsAwarded,
            reason: input.reason,
          },
        });

        return participation;
      });

      return {
        id: created.id,
        type: created.type,
        cycleNumber: input.cycleNumber,
        referenceKey: created.referenceKey,
        pointsAwarded: created.pointsAwarded,
        note: created.note,
        createdAt: created.createdAt.toISOString(),
      };
    },
  };
}

export interface LeaderboardService {
  getLeaderboard(
    matchId: string,
    options?: { category?: 'predictions' | 'achievements'; scope?: 'current' | 'all'; limit?: number },
  ): Promise<LeaderboardResponseDTO>;
  getMyParticipation(userId: string, matchId: string): Promise<MyParticipationResponseDTO>;
  recordParticipation(
    userId: string,
    matchId: string,
    input: ParticipationInput,
  ): Promise<RecordParticipationResultDTO>;
}

export function createLeaderboardService(
  repository: LeaderboardRepository = createPrismaLeaderboardRepository(),
  eventPublisher: MatchEventPublisher = matchEventPublisher,
): LeaderboardService {
  const versionByMatch = new Map<string, number>();

  function nextVersion(matchId: string): number {
    // Epoch-millisecond monotonic version survives server restarts without resetting
    // below versions already held by connected browsers (no schema migration required).
    const next = Math.max(Date.now(), (versionByMatch.get(matchId) ?? 0) + 1);
    versionByMatch.set(matchId, next);
    return next;
  }

  function currentVersion(matchId: string): number {
    return versionByMatch.get(matchId) ?? 0;
  }

  return {
    async getLeaderboard(matchId, options = {}) {
      const category = options.category ?? 'predictions';
      const scope = options.scope ?? 'current';
      const limit = options.limit ?? 50;

      const ctx = await repository.getActiveMatchCycle(matchId);
      if (!ctx) {
        throw new AppError(404, 'Match not found');
      }

      const rows = await repository.getAggregatedScores({
        matchId: ctx.matchId,
        matchCycleId: scope === 'current' ? ctx.matchCycleId : null,
        category,
      });

      const ranked = rankLeaderboardRows(rows);
      return {
        matchId: ctx.matchId,
        cycleNumber: ctx.cycleNumber,
        category,
        scope,
        version: currentVersion(ctx.matchId),
        updatedAt: new Date().toISOString(),
        totalParticipants: ranked.length,
        entries: ranked.slice(0, limit),
      };
    },

    async getMyParticipation(userId, matchId) {
      const ctx = await repository.getActiveMatchCycle(matchId);
      if (!ctx) {
        throw new AppError(404, 'Match not found');
      }

      const [rows, refs, history] = await Promise.all([
        repository.getAggregatedScores({
          matchId: ctx.matchId,
          matchCycleId: ctx.matchCycleId,
          category: 'achievements',
        }),
        repository.getUserCycleReferences({
          userId,
          matchCycleId: ctx.matchCycleId,
        }),
        repository.getUserParticipationHistory({
          userId,
          matchId: ctx.matchId,
          limit: 25,
        }),
      ]);

      const ranked = rankLeaderboardRows(rows);
      const mine = ranked.find((entry) => entry.userId === userId) ?? null;

      return {
        matchId: ctx.matchId,
        cycleNumber: ctx.cycleNumber,
        currentInnings: ctx.currentInnings,
        rank: mine?.rank ?? null,
        totalPoints: mine?.totalPoints ?? 0,
        participationCount: mine?.participationCount ?? 0,
        availableActivities: [
          {
            type: 'MATCH_CHECK_IN',
            label: `Match Check-In (Cycle ${ctx.cycleNumber})`,
            points: PARTICIPATION_POINTS.MATCH_CHECK_IN,
            completed: refs.has('MATCH_CHECK_IN:cycle:check-in'),
            available: true,
          },
          {
            type: 'INNINGS_ENGAGEMENT',
            inningsNumber: 1,
            label: '1st Innings Follow',
            points: PARTICIPATION_POINTS.INNINGS_ENGAGEMENT,
            completed: refs.has('INNINGS_ENGAGEMENT:innings:1'),
            available: ctx.currentInnings >= 1,
          },
          {
            type: 'INNINGS_ENGAGEMENT',
            inningsNumber: 2,
            label: '2nd Innings Follow',
            points: PARTICIPATION_POINTS.INNINGS_ENGAGEMENT,
            completed: refs.has('INNINGS_ENGAGEMENT:innings:2'),
            available: ctx.currentInnings >= 2,
          },
        ],
        history,
      };
    },

    async recordParticipation(userId, matchId, input) {
      const ctx = await repository.getActiveMatchCycle(matchId);
      if (!ctx) {
        throw new AppError(404, 'Match not found');
      }

      if (input.type === 'INNINGS_ENGAGEMENT' && input.inningsNumber === 2 && ctx.currentInnings < 2) {
        throw new AppError(400, '2nd innings has not started yet for the current match cycle');
      }

      const pointsAwarded = PARTICIPATION_POINTS[input.type];
      const referenceKey =
        input.type === 'MATCH_CHECK_IN'
          ? 'cycle:check-in'
          : `innings:${input.inningsNumber}`;
      const note =
        input.type === 'MATCH_CHECK_IN'
          ? `Checked in for Cycle ${ctx.cycleNumber}`
          : `Followed Innings ${input.inningsNumber} (Cycle ${ctx.cycleNumber})`;
      const reason =
        input.type === 'MATCH_CHECK_IN'
          ? 'Free match check-in achievement points'
          : `Free innings ${input.inningsNumber} engagement achievement points`;

      let participation: ParticipationHistoryItemDTO;
      try {
        participation = await repository.createParticipationWithLedger({
          userId,
          matchId: ctx.matchId,
          matchCycleId: ctx.matchCycleId,
          cycleNumber: ctx.cycleNumber,
          type: input.type,
          referenceKey,
          pointsAwarded,
          note,
          reason,
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new AppError(
            409,
            'You have already recorded this participation activity for the current match cycle',
          );
        }
        throw error;
      }

      // Compute shared achievement leaderboard snapshot ONCE post-commit and publish to all room viewers.
      const rows = await repository.getAggregatedScores({
        matchId: ctx.matchId,
        matchCycleId: ctx.matchCycleId,
        category: 'achievements',
      });
      const ranked = rankLeaderboardRows(rows);
      const version = nextVersion(ctx.matchId);
      const updatedAt = new Date().toISOString();

      const leaderboard: LeaderboardResponseDTO = {
        matchId: ctx.matchId,
        cycleNumber: ctx.cycleNumber,
        category: 'achievements',
        scope: 'current',
        version,
        updatedAt,
        totalParticipants: ranked.length,
        entries: ranked.slice(0, 50),
      };

      eventPublisher.publish({
        type: 'leaderboard_update',
        matchId: leaderboard.matchId,
        cycleNumber: leaderboard.cycleNumber,
        category: 'achievements',
        scope: leaderboard.scope,
        version: leaderboard.version,
        updatedAt: leaderboard.updatedAt,
        totalParticipants: leaderboard.totalParticipants,
        entries: leaderboard.entries,
      });

      return { participation, leaderboard };
    },
  };
}
