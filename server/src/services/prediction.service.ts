import type { PredictionBucket, PredictionStatus } from '../generated/prisma/client';
import { getPrismaClient } from '../config/database';
import {
  matchEventPublisher,
  type MatchEventPublisher,
} from '../simulator/matchEvents';
import { AppError } from '../types/auth';
import type { CreatePredictionInput, PredictionBucketLabel } from '../validators/prediction.schema';
import {
  rankLeaderboardRows,
  type AggregatedUserScoreRow,
  type LeaderboardResponseDTO,
} from './leaderboard.service';

export const PREDICTION_POINTS = {
  EXACT: 10,
  ADJACENT: 3,
  MISS: 0,
} as const;

const BUCKET_ORDER: readonly PredictionBucketLabel[] = ['0-5', '6-10', '11+'];

export function bucketLabelToEnum(label: PredictionBucketLabel): PredictionBucket {
  switch (label) {
    case '0-5':
      return 'RANGE_0_5';
    case '6-10':
      return 'RANGE_6_10';
    case '11+':
      return 'RANGE_11_PLUS';
  }
}

export function bucketEnumToLabel(value: PredictionBucket): PredictionBucketLabel {
  switch (value) {
    case 'RANGE_0_5':
      return '0-5';
    case 'RANGE_6_10':
      return '6-10';
    case 'RANGE_11_PLUS':
      return '11+';
  }
}

/**
 * Maps total runs conceded in an over (including all extras) to the official M4 bucket.
 */
export function runsToBucket(runs: number): PredictionBucketLabel {
  const safe = Math.max(0, Math.floor(runs));
  if (safe <= 5) {
    return '0-5';
  }
  if (safe <= 10) {
    return '6-10';
  }
  return '11+';
}

/**
 * Official M4 scoring rules:
 * - Exact bucket match (distance 0): 10 points
 * - Adjacent bucket (distance 1, i.e. 0-5 <-> 6-10 or 6-10 <-> 11+): 3 points
 * - Opposite bucket (distance 2, i.e. 0-5 <-> 11+): 0 points
 */
export function calculatePredictionPoints(
  predicted: PredictionBucketLabel,
  actual: PredictionBucketLabel,
): number {
  const predictedIdx = BUCKET_ORDER.indexOf(predicted);
  const actualIdx = BUCKET_ORDER.indexOf(actual);
  const distance = Math.abs(predictedIdx - actualIdx);
  if (distance === 0) {
    return PREDICTION_POINTS.EXACT;
  }
  if (distance === 1) {
    return PREDICTION_POINTS.ADJACENT;
  }
  return PREDICTION_POINTS.MISS;
}

export interface PredictionMatchContext {
  matchId: string;
  matchCycleId: string;
  cycleNumber: number;
  oversPerInnings: number;
  matchStatus: 'SCHEDULED' | 'LIVE' | 'INNINGS_BREAK' | 'COMPLETED';
  currentInnings: number;
  innings: Array<{
    id: string;
    inningsNumber: number;
    status: 'NOT_STARTED' | 'LIVE' | 'COMPLETED';
    legalBalls: number;
    startedOverNumbers: Set<number>; // 0-indexed over numbers that have >= 1 committed ball
  }>;
}

export interface PredictionDTO {
  id: string;
  matchId: string;
  cycleNumber: number;
  innings: number;
  over: number;
  bucket: PredictionBucketLabel;
  status: PredictionStatus;
  actualRuns: number | null;
  actualBucket: PredictionBucketLabel | null;
  pointsAwarded: number;
  scoredAt: string | null;
  createdAt: string;
}

export interface MyPredictionsResponseDTO {
  matchId: string;
  cycleNumber: number;
  oversPerInnings: number;
  matchStatus: 'SCHEDULED' | 'LIVE' | 'INNINGS_BREAK' | 'COMPLETED';
  currentInnings: number;
  currentOver: number | null; // 1-indexed over currently being bowled (locked)
  nextOpenOver: { innings: 1 | 2; over: number } | null;
  nextOpenPrediction: PredictionDTO | null;
  rank: number | null;
  totalPoints: number;
  predictionCount: number;
  history: PredictionDTO[];
}

export interface PendingPredictionRecord {
  id: string;
  userId: string;
  matchId: string;
  matchCycleId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
}

export interface PredictionRepository {
  getMatchContext(matchId: string): Promise<PredictionMatchContext | null>;
  createPrediction(input: {
    userId: string;
    matchId: string;
    matchCycleId: string;
    cycleNumber: number;
    innings: number;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionDTO>;
  getUserPredictions(input: {
    userId: string;
    matchId: string;
    limit?: number;
  }): Promise<PredictionDTO[]>;
  getPendingPredictions(input: {
    matchId: string;
    matchCycleId?: string;
    innings?: number;
    over?: number;
  }): Promise<PendingPredictionRecord[]>;
  getOverBallSummary(input: {
    matchCycleId: string;
    innings: number;
    over: number; // 1-indexed
  }): Promise<{ ballCount: number; legalBalls: number; totalRuns: number; inningsCompleted: boolean }>;
  scorePredictionAtomically(input: {
    predictionId: string;
    userId: string;
    matchId: string;
    matchCycleId: string;
    actualRuns: number;
    actualBucket: PredictionBucket;
    pointsAwarded: number;
    reason: string;
    now: Date;
  }): Promise<boolean>;
  voidPredictionAtomically(input: {
    predictionId: string;
    now: Date;
  }): Promise<boolean>;
  getAggregatedPredictionScores(input: {
    matchId: string;
    matchCycleId: string;
  }): Promise<AggregatedUserScoreRow[]>;
}

/**
 * Determines whether a 1-indexed over has already started or completed and is therefore LOCKED.
 */
export function isOverLocked(
  ctx: PredictionMatchContext,
  innings: 1 | 2,
  over: number,
): boolean {
  const inn = ctx.innings.find((i) => i.inningsNumber === innings);
  if (!inn) {
    return true;
  }
  if (inn.status === 'COMPLETED') {
    return true;
  }
  if (ctx.matchStatus === 'COMPLETED') {
    return true;
  }
  if (innings < ctx.currentInnings) {
    return true;
  }
  if (inn.status === 'NOT_STARTED') {
    return false;
  }
  const completedOvers = Math.floor(inn.legalBalls / 6);
  const zeroIndexedOver = over - 1;
  if (zeroIndexedOver < completedOvers) {
    return true;
  }
  if (inn.startedOverNumbers.has(zeroIndexedOver)) {
    return true;
  }
  return false;
}

/**
 * Returns the next open (not yet started) 1-indexed over for predictions.
 */
export function computeNextOpenOver(
  ctx: PredictionMatchContext,
): { innings: 1 | 2; over: number } | null {
  if (ctx.matchStatus === 'COMPLETED') {
    return null;
  }

  for (const inningsNum of [1, 2] as const) {
    if (inningsNum < ctx.currentInnings) {
      continue;
    }
    const inn = ctx.innings.find((i) => i.inningsNumber === inningsNum);
    if (!inn || inn.status === 'COMPLETED') {
      continue;
    }
    if (inn.status === 'NOT_STARTED') {
      return { innings: inningsNum, over: 1 };
    }
    const completedOvers = Math.floor(inn.legalBalls / 6);
    const currentOverZero = completedOvers;
    const hasBallInCurrent = inn.startedOverNumbers.has(currentOverZero);
    const candidateOver = hasBallInCurrent ? currentOverZero + 2 : currentOverZero + 1;
    if (candidateOver <= ctx.oversPerInnings) {
      return { innings: inningsNum, over: candidateOver };
    }
  }
  return null;
}

function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  return 'code' in error && (error as { code?: unknown }).code === 'P2002';
}

export function createPrismaPredictionRepository(): PredictionRepository {
  return {
    async getMatchContext(matchId) {
      const prisma = getPrismaClient();
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: {
          id: true,
          status: true,
          currentInnings: true,
          oversPerInnings: true,
          cycles: {
            orderBy: { cycleNumber: 'desc' },
            take: 1,
            select: {
              id: true,
              cycleNumber: true,
              innings: {
                orderBy: { inningsNumber: 'asc' },
                select: {
                  id: true,
                  inningsNumber: true,
                  status: true,
                  legalBalls: true,
                  balls: {
                    select: { overNumber: true },
                    distinct: ['overNumber'],
                  },
                },
              },
            },
          },
        },
      });
      if (!match || match.cycles.length === 0) {
        return null;
      }
      const cycle = match.cycles[0];
      return {
        matchId: match.id,
        matchCycleId: cycle.id,
        cycleNumber: cycle.cycleNumber,
        oversPerInnings: match.oversPerInnings,
        matchStatus: match.status,
        currentInnings: match.currentInnings,
        innings: cycle.innings.map((inn) => ({
          id: inn.id,
          inningsNumber: inn.inningsNumber,
          status: inn.status,
          legalBalls: inn.legalBalls,
          startedOverNumbers: new Set(inn.balls.map((b) => b.overNumber)),
        })),
      };
    },

    async createPrediction(input) {
      const prisma = getPrismaClient();
      const created = await prisma.prediction.create({
        data: {
          userId: input.userId,
          matchId: input.matchId,
          matchCycleId: input.matchCycleId,
          innings: input.innings,
          over: input.over,
          bucket: input.bucket,
          status: 'PENDING',
        },
      });
      return {
        id: created.id,
        matchId: created.matchId,
        cycleNumber: input.cycleNumber,
        innings: created.innings,
        over: created.over,
        bucket: bucketEnumToLabel(created.bucket),
        status: created.status,
        actualRuns: created.actualRuns,
        actualBucket: created.actualBucket ? bucketEnumToLabel(created.actualBucket) : null,
        pointsAwarded: created.pointsAwarded,
        scoredAt: created.scoredAt ? created.scoredAt.toISOString() : null,
        createdAt: created.createdAt.toISOString(),
      };
    },

    async getUserPredictions({ userId, matchId, limit = 30 }) {
      const prisma = getPrismaClient();
      const rows = await prisma.prediction.findMany({
        where: { userId, matchId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        include: {
          matchCycle: { select: { cycleNumber: true } },
        },
      });
      return rows.map((row) => ({
        id: row.id,
        matchId: row.matchId,
        cycleNumber: row.matchCycle.cycleNumber,
        innings: row.innings,
        over: row.over,
        bucket: bucketEnumToLabel(row.bucket),
        status: row.status,
        actualRuns: row.actualRuns,
        actualBucket: row.actualBucket ? bucketEnumToLabel(row.actualBucket) : null,
        pointsAwarded: row.pointsAwarded,
        scoredAt: row.scoredAt ? row.scoredAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
      }));
    },

    async getPendingPredictions({ matchId, matchCycleId, innings, over }) {
      const prisma = getPrismaClient();
      return prisma.prediction.findMany({
        where: {
          matchId,
          status: 'PENDING',
          ...(matchCycleId ? { matchCycleId } : {}),
          ...(innings !== undefined ? { innings } : {}),
          ...(over !== undefined ? { over } : {}),
        },
        select: {
          id: true,
          userId: true,
          matchId: true,
          matchCycleId: true,
          innings: true,
          over: true,
          bucket: true,
        },
      });
    },

    async getOverBallSummary({ matchCycleId, innings, over }) {
      const prisma = getPrismaClient();
      const inn = await prisma.innings.findUnique({
        where: {
          matchCycleId_inningsNumber: {
            matchCycleId,
            inningsNumber: innings,
          },
        },
        select: {
          id: true,
          status: true,
        },
      });
      if (!inn) {
        return { ballCount: 0, legalBalls: 0, totalRuns: 0, inningsCompleted: false };
      }

      const zeroIndexedOver = over - 1;
      const balls = await prisma.ball.findMany({
        where: { inningsId: inn.id, overNumber: zeroIndexedOver },
        select: { totalRuns: true, isLegal: true },
      });

      let legalBalls = 0;
      let totalRuns = 0;
      for (const ball of balls) {
        totalRuns += ball.totalRuns;
        if (ball.isLegal) {
          legalBalls += 1;
        }
      }

      return {
        ballCount: balls.length,
        legalBalls,
        totalRuns,
        inningsCompleted: inn.status === 'COMPLETED',
      };
    },

    async scorePredictionAtomically(input) {
      const prisma = getPrismaClient();
      return prisma.$transaction(async (tx) => {
        const updated = await tx.prediction.updateMany({
          where: { id: input.predictionId, status: 'PENDING' },
          data: {
            status: 'SCORED',
            actualRuns: input.actualRuns,
            actualBucket: input.actualBucket,
            pointsAwarded: input.pointsAwarded,
            scoredAt: input.now,
          },
        });
        if (updated.count !== 1) {
          return false;
        }

        await tx.predictionPointLedger.create({
          data: {
            userId: input.userId,
            matchId: input.matchId,
            matchCycleId: input.matchCycleId,
            predictionId: input.predictionId,
            points: input.pointsAwarded,
            reason: input.reason,
          },
        });
        return true;
      });
    },

    async voidPredictionAtomically({ predictionId, now }) {
      const prisma = getPrismaClient();
      const updated = await prisma.prediction.updateMany({
        where: { id: predictionId, status: 'PENDING' },
        data: {
          status: 'VOID',
          pointsAwarded: 0,
          scoredAt: now,
        },
      });
      return updated.count === 1;
    },

    async getAggregatedPredictionScores({ matchId, matchCycleId }) {
      const prisma = getPrismaClient();
      const grouped = await prisma.predictionPointLedger.groupBy({
        by: ['userId'],
        where: { matchId, matchCycleId },
        _sum: { points: true },
        _count: { id: true },
        _max: { createdAt: true },
      });
      if (grouped.length === 0) {
        return [];
      }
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
  };
}

export interface PredictionService {
  submitPrediction(
    userId: string,
    matchId: string,
    input: CreatePredictionInput,
  ): Promise<PredictionDTO>;
  getMyPredictions(userId: string, matchId: string): Promise<MyPredictionsResponseDTO>;
  scoreCompletedOver(input: {
    matchId: string;
    innings: number;
    over: number; // 1-indexed
  }): Promise<number>;
  finalizeInningsPredictions(input: { matchId: string; innings: number }): Promise<number>;
  recoverPendingPredictions(matchId: string): Promise<number>;
}

export function createPredictionService(
  repository: PredictionRepository = createPrismaPredictionRepository(),
  eventPublisher: MatchEventPublisher = matchEventPublisher,
): PredictionService {
  const versionByMatch = new Map<string, number>();

  function nextVersion(matchId: string): number {
    const next = Math.max(Date.now(), (versionByMatch.get(matchId) ?? 0) + 1);
    versionByMatch.set(matchId, next);
    return next;
  }

  async function publishPredictionLeaderboard(matchId: string, matchCycleId: string, cycleNumber: number): Promise<void> {
    const rows = await repository.getAggregatedPredictionScores({ matchId, matchCycleId });
    const ranked = rankLeaderboardRows(rows);
    const version = nextVersion(matchId);
    const payload: LeaderboardResponseDTO = {
      matchId,
      cycleNumber,
      category: 'predictions',
      scope: 'current',
      version,
      updatedAt: new Date().toISOString(),
      totalParticipants: ranked.length,
      entries: ranked.slice(0, 50),
    };
    eventPublisher.publish({
      type: 'leaderboard_update',
      ...payload,
    });
  }

  return {
    async submitPrediction(userId, matchId, input) {
      const ctx = await repository.getMatchContext(matchId);
      if (!ctx) {
        throw new AppError(404, 'Match not found');
      }

      if (input.over < 1 || input.over > ctx.oversPerInnings) {
        throw new AppError(400, `over must be between 1 and ${ctx.oversPerInnings}`);
      }

      if (isOverLocked(ctx, input.innings, input.over)) {
        throw new AppError(409, `Over ${input.over} has already started or completed and is locked`);
      }

      try {
        return await repository.createPrediction({
          userId,
          matchId: ctx.matchId,
          matchCycleId: ctx.matchCycleId,
          cycleNumber: ctx.cycleNumber,
          innings: input.innings,
          over: input.over,
          bucket: bucketLabelToEnum(input.bucket),
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new AppError(
            409,
            `You have already submitted a prediction for Innings ${input.innings}, Over ${input.over}`,
          );
        }
        throw error;
      }
    },

    async getMyPredictions(userId, matchId) {
      const ctx = await repository.getMatchContext(matchId);
      if (!ctx) {
        throw new AppError(404, 'Match not found');
      }

      const [rows, history] = await Promise.all([
        repository.getAggregatedPredictionScores({
          matchId: ctx.matchId,
          matchCycleId: ctx.matchCycleId,
        }),
        repository.getUserPredictions({
          userId,
          matchId: ctx.matchId,
          limit: 30,
        }),
      ]);

      const ranked = rankLeaderboardRows(rows);
      const mine = ranked.find((r) => r.userId === userId) ?? null;
      const nextOpenOver = computeNextOpenOver(ctx);
      const nextOpenPrediction = nextOpenOver
        ? (history.find(
            (p) =>
              p.cycleNumber === ctx.cycleNumber &&
              p.innings === nextOpenOver.innings &&
              p.over === nextOpenOver.over,
          ) ?? null)
        : null;

      const activeInn = ctx.innings.find((i) => i.inningsNumber === ctx.currentInnings);
      const currentOver =
        activeInn && activeInn.status === 'LIVE'
          ? Math.min(ctx.oversPerInnings, Math.floor(activeInn.legalBalls / 6) + 1)
          : null;

      return {
        matchId: ctx.matchId,
        cycleNumber: ctx.cycleNumber,
        oversPerInnings: ctx.oversPerInnings,
        matchStatus: ctx.matchStatus,
        currentInnings: ctx.currentInnings,
        currentOver,
        nextOpenOver,
        nextOpenPrediction,
        rank: mine?.rank ?? null,
        totalPoints: mine?.totalPoints ?? 0,
        predictionCount: mine?.participationCount ?? 0,
        history,
      };
    },

    async scoreCompletedOver({ matchId, innings, over }) {
      const ctx = await repository.getMatchContext(matchId);
      if (!ctx) {
        return 0;
      }

      const pending = await repository.getPendingPredictions({
        matchId: ctx.matchId,
        matchCycleId: ctx.matchCycleId,
        innings,
        over,
      });
      if (pending.length === 0) {
        return 0;
      }

      const summary = await repository.getOverBallSummary({
        matchCycleId: ctx.matchCycleId,
        innings,
        over,
      });
      if (summary.legalBalls < 6 && !summary.inningsCompleted) {
        return 0;
      }

      const actualBucketLabel = runsToBucket(summary.totalRuns);
      const actualBucketEnum = bucketLabelToEnum(actualBucketLabel);
      const now = new Date();
      let scoredCount = 0;

      for (const pred of pending) {
        const predictedLabel = bucketEnumToLabel(pred.bucket);
        const points = calculatePredictionPoints(predictedLabel, actualBucketLabel);
        const ok = await repository.scorePredictionAtomically({
          predictionId: pred.id,
          userId: pred.userId,
          matchId: pred.matchId,
          matchCycleId: pred.matchCycleId,
          actualRuns: summary.totalRuns,
          actualBucket: actualBucketEnum,
          pointsAwarded: points,
          reason: `Innings ${innings}, Over ${over}: predicted ${predictedLabel}, actual ${summary.totalRuns} (${actualBucketLabel})`,
          now,
        });
        if (ok) {
          scoredCount += 1;
        }
      }

      if (scoredCount > 0) {
        await publishPredictionLeaderboard(ctx.matchId, ctx.matchCycleId, ctx.cycleNumber);
      }
      return scoredCount;
    },

    async finalizeInningsPredictions({ matchId, innings }) {
      const ctx = await repository.getMatchContext(matchId);
      if (!ctx) {
        return 0;
      }

      const pending = await repository.getPendingPredictions({
        matchId: ctx.matchId,
        matchCycleId: ctx.matchCycleId,
        innings,
      });
      if (pending.length === 0) {
        return 0;
      }

      const now = new Date();
      let changedCount = 0;
      const summaryCache = new Map<
        number,
        { ballCount: number; legalBalls: number; totalRuns: number; inningsCompleted: boolean }
      >();

      for (const pred of pending) {
        let summary = summaryCache.get(pred.over);
        if (!summary) {
          summary = await repository.getOverBallSummary({
            matchCycleId: pred.matchCycleId,
            innings: pred.innings,
            over: pred.over,
          });
          summaryCache.set(pred.over, summary);
        }

        if (summary.ballCount === 0) {
          // Unplayed future over after innings/match ended -> mark VOID (0 points).
          const voided = await repository.voidPredictionAtomically({
            predictionId: pred.id,
            now,
          });
          if (voided) {
            changedCount += 1;
          }
          continue;
        }

        // Complete OR incomplete final over with >= 1 ball played -> score actual total runs.
        const actualBucketLabel = runsToBucket(summary.totalRuns);
        const actualBucketEnum = bucketLabelToEnum(actualBucketLabel);
        const predictedLabel = bucketEnumToLabel(pred.bucket);
        const points = calculatePredictionPoints(predictedLabel, actualBucketLabel);

        const scored = await repository.scorePredictionAtomically({
          predictionId: pred.id,
          userId: pred.userId,
          matchId: pred.matchId,
          matchCycleId: pred.matchCycleId,
          actualRuns: summary.totalRuns,
          actualBucket: actualBucketEnum,
          pointsAwarded: points,
          reason: `Innings ${pred.innings}, Over ${pred.over}${summary.legalBalls < 6 ? ' (incomplete final over)' : ''}: predicted ${predictedLabel}, actual ${summary.totalRuns} (${actualBucketLabel})`,
          now,
        });
        if (scored) {
          changedCount += 1;
        }
      }

      if (changedCount > 0) {
        await publishPredictionLeaderboard(ctx.matchId, ctx.matchCycleId, ctx.cycleNumber);
      }
      return changedCount;
    },

    async recoverPendingPredictions(matchId) {
      const pending = await repository.getPendingPredictions({ matchId });
      if (pending.length === 0) {
        return 0;
      }

      const now = new Date();
      let changedCount = 0;
      let latestCycleId: string | null = null;
      const summaryCache = new Map<
        string,
        { ballCount: number; legalBalls: number; totalRuns: number; inningsCompleted: boolean }
      >();

      for (const pred of pending) {
        const key = `${pred.matchCycleId}:${pred.innings}:${pred.over}`;
        let summary = summaryCache.get(key);
        if (!summary) {
          summary = await repository.getOverBallSummary({
            matchCycleId: pred.matchCycleId,
            innings: pred.innings,
            over: pred.over,
          });
          summaryCache.set(key, summary);
        }

        if (summary.legalBalls >= 6 || (summary.inningsCompleted && summary.ballCount > 0)) {
          const actualBucketLabel = runsToBucket(summary.totalRuns);
          const actualBucketEnum = bucketLabelToEnum(actualBucketLabel);
          const predictedLabel = bucketEnumToLabel(pred.bucket);
          const points = calculatePredictionPoints(predictedLabel, actualBucketLabel);

          const ok = await repository.scorePredictionAtomically({
            predictionId: pred.id,
            userId: pred.userId,
            matchId: pred.matchId,
            matchCycleId: pred.matchCycleId,
            actualRuns: summary.totalRuns,
            actualBucket: actualBucketEnum,
            pointsAwarded: points,
            reason: `Recovered Innings ${pred.innings}, Over ${pred.over}: predicted ${predictedLabel}, actual ${summary.totalRuns} (${actualBucketLabel})`,
            now,
          });
          if (ok) {
            changedCount += 1;
            latestCycleId = pred.matchCycleId;
          }
        } else if (summary.inningsCompleted && summary.ballCount === 0) {
          const voided = await repository.voidPredictionAtomically({
            predictionId: pred.id,
            now,
          });
          if (voided) {
            changedCount += 1;
            latestCycleId = pred.matchCycleId;
          }
        }
      }

      if (changedCount > 0 && latestCycleId) {
        const ctx = await repository.getMatchContext(matchId);
        if (ctx && ctx.matchCycleId === latestCycleId) {
          await publishPredictionLeaderboard(ctx.matchId, ctx.matchCycleId, ctx.cycleNumber);
        }
      }
      return changedCount;
    },
  };
}
