import crypto from 'node:crypto';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { MatchEventPublisher, type MatchDomainEvent } from '../src/simulator/matchEvents';
import { createAuthService } from '../src/services/auth.service';
import { createLeaderboardService, type LeaderboardRepository } from '../src/services/leaderboard.service';
import {
  bucketEnumToLabel,
  calculatePredictionPoints,
  createPredictionService,
  runsToBucket,
  type PendingPredictionRecord,
  type PredictionDTO,
  type PredictionMatchContext,
  type PredictionRepository,
} from '../src/services/prediction.service';
import type {
  AuthUserRepository,
  RefreshSessionRepository,
  StoredAuthUser,
  StoredRefreshSession,
} from '../src/types/auth';
import type { PredictionBucket, PredictionStatus } from '../src/generated/prisma/client';

const TEST_JWT_SECRET = crypto.randomBytes(48).toString('base64url');

interface StoredPrediction {
  id: string;
  userId: string;
  matchId: string;
  matchCycleId: string;
  cycleNumber: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  pointsAwarded: number;
  scoredAt: Date | null;
  createdAt: Date;
}

describe('Phase 7B — Official M4 Over Predictions & Leaderboard', () => {
  let users: StoredAuthUser[];
  let sessions: StoredRefreshSession[];
  let predictions: StoredPrediction[];
  let predictionLedger: Array<{
    userId: string;
    matchId: string;
    matchCycleId: string;
    predictionId: string;
    points: number;
    createdAt: Date;
  }>;
  let achievementLedger: Array<{
    userId: string;
    matchId: string;
    matchCycleId: string;
    points: number;
    createdAt: Date;
  }>;
  let overSummaries: Map<
    string,
    { ballCount: number; legalBalls: number; totalRuns: number; inningsCompleted: boolean }
  >;
  let matchContexts: Map<string, PredictionMatchContext>;
  let eventPublisher: MatchEventPublisher;
  let publishedEvents: MatchDomainEvent[];
  let predictionService: ReturnType<typeof createPredictionService>;
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.JWT_EXPIRES_IN = '1h';
    process.env.JWT_ISSUER = 'krikbuzz-live-test';
    process.env.JWT_AUDIENCE = 'krikbuzz-live-test-users';
  });

  beforeEach(() => {
    users = [];
    sessions = [];
    predictions = [];
    predictionLedger = [];
    achievementLedger = [];
    overSummaries = new Map();
    publishedEvents = [];
    eventPublisher = new MatchEventPublisher();
    eventPublisher.subscribe((e) => publishedEvents.push(e));

    // Default state: Cycle 1, Innings 1 LIVE at 3.2 overs (over 4 started = locked; over 5 open).
    matchContexts = new Map<string, PredictionMatchContext>([
      [
        'demo',
        {
          matchId: 'demo',
          matchCycleId: 'cyc_1',
          cycleNumber: 1,
          oversPerInnings: 20,
          matchStatus: 'LIVE',
          currentInnings: 1,
          innings: [
            {
              id: 'inn_1',
              inningsNumber: 1,
              status: 'LIVE',
              legalBalls: 20, // 3.2 overs -> completed overs = 3 (1,2,3), current = 4 (0-indexed 3)
              startedOverNumbers: new Set([0, 1, 2, 3]),
            },
            {
              id: 'inn_2',
              inningsNumber: 2,
              status: 'NOT_STARTED',
              legalBalls: 0,
              startedOverNumbers: new Set(),
            },
          ],
        },
      ],
    ]);

    let nextUserId = 1;
    let nextSessionId = 1;
    let nextPredId = 1;

    const userRepo: AuthUserRepository = {
      async findByEmail(email) {
        return users.find((u) => u.email === email) ?? null;
      },
      async findById(id) {
        const u = users.find((item) => item.id === id);
        return u ? { id: u.id, email: u.email, name: u.name, role: u.role } : null;
      },
      async create(input) {
        const created: StoredAuthUser = { id: `u_${nextUserId++}`, ...input };
        users.push(created);
        return { id: created.id, email: created.email, name: created.name, role: created.role };
      },
    };

    const refreshRepo: RefreshSessionRepository = {
      async create(input) {
        const row: StoredRefreshSession = {
          id: `rs_${nextSessionId++}`,
          ...input,
          revokedAt: null,
          replacedByTokenHash: null,
        };
        sessions.push(row);
        return row;
      },
      async findByTokenHash(tokenHash) {
        return sessions.find((s) => s.tokenHash === tokenHash) ?? null;
      },
      async findActiveByFamily(familyId, now) {
        return (
          sessions
            .filter((s) => s.familyId === familyId && s.revokedAt === null && s.expiresAt > now)
            .pop() ?? null
        );
      },
      async rotate(input) {
        const old = sessions.find((s) => s.id === input.oldSessionId && s.revokedAt === null);
        if (!old) return null;
        old.revokedAt = input.now;
        old.replacedByTokenHash = input.newTokenHash;
        const created: StoredRefreshSession = {
          id: `rs_${nextSessionId++}`,
          userId: input.userId,
          tokenHash: input.newTokenHash,
          familyId: input.familyId,
          expiresAt: input.expiresAt,
          revokedAt: null,
          replacedByTokenHash: null,
        };
        sessions.push(created);
        return created;
      },
      async revokeFamily(familyId, now) {
        for (const s of sessions) {
          if (s.familyId === familyId && s.revokedAt === null) s.revokedAt = now;
        }
      },
      async revokeByTokenHash(tokenHash, now) {
        for (const s of sessions) {
          if (s.tokenHash === tokenHash && s.revokedAt === null) s.revokedAt = now;
        }
      },
    };

    const toDTO = (p: StoredPrediction): PredictionDTO => ({
      id: p.id,
      matchId: p.matchId,
      cycleNumber: p.cycleNumber,
      innings: p.innings,
      over: p.over,
      bucket: bucketEnumToLabel(p.bucket),
      status: p.status,
      actualRuns: p.actualRuns,
      actualBucket: p.actualBucket ? bucketEnumToLabel(p.actualBucket) : null,
      pointsAwarded: p.pointsAwarded,
      scoredAt: p.scoredAt ? p.scoredAt.toISOString() : null,
      createdAt: p.createdAt.toISOString(),
    });

    const predictionRepo: PredictionRepository = {
      async getMatchContext(matchId) {
        return matchContexts.get(matchId) ?? null;
      },
      async createPrediction(input) {
        const dup = predictions.some(
          (p) =>
            p.userId === input.userId &&
            p.matchCycleId === input.matchCycleId &&
            p.innings === input.innings &&
            p.over === input.over,
        );
        if (dup) {
          const err = new Error('Unique constraint') as Error & { code: string };
          err.code = 'P2002';
          throw err;
        }
        const row: StoredPrediction = {
          id: `pr_${nextPredId++}`,
          userId: input.userId,
          matchId: input.matchId,
          matchCycleId: input.matchCycleId,
          cycleNumber: input.cycleNumber,
          innings: input.innings,
          over: input.over,
          bucket: input.bucket,
          status: 'PENDING',
          actualRuns: null,
          actualBucket: null,
          pointsAwarded: 0,
          scoredAt: null,
          createdAt: new Date(Date.now() + nextPredId),
        };
        predictions.push(row);
        return toDTO(row);
      },
      async getUserPredictions({ userId, matchId, limit = 30 }) {
        return predictions
          .filter((p) => p.userId === userId && p.matchId === matchId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, limit)
          .map(toDTO);
      },
      async getPendingPredictions({ matchId, matchCycleId, innings, over }) {
        return predictions
          .filter(
            (p) =>
              p.matchId === matchId &&
              p.status === 'PENDING' &&
              (!matchCycleId || p.matchCycleId === matchCycleId) &&
              (innings === undefined || p.innings === innings) &&
              (over === undefined || p.over === over),
          )
          .map(
            (p): PendingPredictionRecord => ({
              id: p.id,
              userId: p.userId,
              matchId: p.matchId,
              matchCycleId: p.matchCycleId,
              innings: p.innings,
              over: p.over,
              bucket: p.bucket,
            }),
          );
      },
      async getOverBallSummary({ matchCycleId, innings, over }) {
        return (
          overSummaries.get(`${matchCycleId}:${innings}:${over}`) ?? {
            ballCount: 0,
            legalBalls: 0,
            totalRuns: 0,
            inningsCompleted: false,
          }
        );
      },
      async scorePredictionAtomically(input) {
        const p = predictions.find((row) => row.id === input.predictionId && row.status === 'PENDING');
        if (!p) return false;
        p.status = 'SCORED';
        p.actualRuns = input.actualRuns;
        p.actualBucket = input.actualBucket;
        p.pointsAwarded = input.pointsAwarded;
        p.scoredAt = input.now;
        predictionLedger.push({
          userId: input.userId,
          matchId: input.matchId,
          matchCycleId: input.matchCycleId,
          predictionId: input.predictionId,
          points: input.pointsAwarded,
          createdAt: input.now,
        });
        return true;
      },
      async voidPredictionAtomically({ predictionId, now }) {
        const p = predictions.find((row) => row.id === predictionId && row.status === 'PENDING');
        if (!p) return false;
        p.status = 'VOID';
        p.pointsAwarded = 0;
        p.scoredAt = now;
        return true;
      },
      async getAggregatedPredictionScores({ matchId, matchCycleId }) {
        const byUser = new Map<
          string,
          { userId: string; displayName: string; totalPoints: number; participationCount: number; lastParticipatedAt: Date }
        >();
        for (const row of predictionLedger) {
          if (row.matchId !== matchId || row.matchCycleId !== matchCycleId) continue;
          const user = users.find((u) => u.id === row.userId);
          const cur = byUser.get(row.userId);
          if (!cur) {
            byUser.set(row.userId, {
              userId: row.userId,
              displayName: user?.name ?? 'Fan',
              totalPoints: row.points,
              participationCount: 1,
              lastParticipatedAt: row.createdAt,
            });
          } else {
            cur.totalPoints += row.points;
            cur.participationCount += 1;
          }
        }
        return [...byUser.values()];
      },
    };

    const leaderboardRepo: LeaderboardRepository = {
      async getActiveMatchCycle(matchId) {
        const ctx = matchContexts.get(matchId);
        return ctx
          ? {
              matchId: ctx.matchId,
              matchCycleId: ctx.matchCycleId,
              cycleNumber: ctx.cycleNumber,
              currentInnings: ctx.currentInnings,
            }
          : null;
      },
      async getAggregatedScores({ matchId, matchCycleId, category = 'predictions' }) {
        const source = category === 'predictions' ? predictionLedger : achievementLedger;
        const byUser = new Map<
          string,
          { userId: string; displayName: string; totalPoints: number; participationCount: number; lastParticipatedAt: Date }
        >();
        for (const row of source) {
          if (row.matchId !== matchId || (matchCycleId && row.matchCycleId !== matchCycleId)) continue;
          const user = users.find((u) => u.id === row.userId);
          const cur = byUser.get(row.userId);
          if (!cur) {
            byUser.set(row.userId, {
              userId: row.userId,
              displayName: user?.name ?? 'Fan',
              totalPoints: row.points,
              participationCount: 1,
              lastParticipatedAt: row.createdAt,
            });
          } else {
            cur.totalPoints += row.points;
            cur.participationCount += 1;
          }
        }
        return [...byUser.values()];
      },
      async getUserParticipationHistory() {
        return [];
      },
      async getUserCycleReferences() {
        return new Set();
      },
      async createParticipationWithLedger(input) {
        achievementLedger.push({
          userId: input.userId,
          matchId: input.matchId,
          matchCycleId: input.matchCycleId,
          points: input.pointsAwarded,
          createdAt: new Date(),
        });
        return {
          id: 'ach_1',
          type: input.type,
          cycleNumber: input.cycleNumber,
          referenceKey: input.referenceKey,
          pointsAwarded: input.pointsAwarded,
          note: input.note,
          createdAt: new Date().toISOString(),
        };
      },
    };

    const authService = createAuthService(userRepo, refreshRepo);
    predictionService = createPredictionService(predictionRepo, eventPublisher);
    const leaderboardService = createLeaderboardService(leaderboardRepo, eventPublisher);

    app = createApp({
      auth: { authService, rateLimiter: (_req, _res, next) => next() },
      matches: { authService, predictionService, leaderboardService },
    });
  });

  async function signupFan(name: string, email: string): Promise<{ token: string; userId: string }> {
    const res = await request(app).post('/api/auth/signup').send({
      name,
      email,
      password: 'StrongPassword123!',
    });
    expect(res.status).toBe(201);
    return { token: res.body.token as string, userId: res.body.user.id as string };
  }

  it('scores exact (10), adjacent (3), and opposite (0) bucket boundaries accurately', () => {
    expect(runsToBucket(0)).toBe('0-5');
    expect(runsToBucket(5)).toBe('0-5');
    expect(runsToBucket(6)).toBe('6-10');
    expect(runsToBucket(10)).toBe('6-10');
    expect(runsToBucket(11)).toBe('11+');
    expect(runsToBucket(24)).toBe('11+');

    expect(calculatePredictionPoints('6-10', '6-10')).toBe(10);
    expect(calculatePredictionPoints('0-5', '6-10')).toBe(3);
    expect(calculatePredictionPoints('6-10', '11+')).toBe(3);
    expect(calculatePredictionPoints('0-5', '11+')).toBe(0);
    expect(calculatePredictionPoints('11+', '0-5')).toBe(0);
  });

  it('enforces exact contract, auth, validation, and strict payload rejection', async () => {
    const unauth = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ innings: 1, over: 5, bucket: '6-10' });
    expect(unauth.status).toBe(401);

    const fan = await signupFan('Contract Fan', 'contract@example.com');

    const badBucket = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 5, bucket: '5-10' });
    expect(badBucket.status).toBe(400);

    const spoofedPoints = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 5, bucket: '6-10', points: 100 });
    expect(spoofedPoints.status).toBe(400);

    const outOfRangeOver = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 21, bucket: '6-10' });
    expect(outOfRangeOver.status).toBe(400);

    const valid = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 5, bucket: '6-10' });
    expect(valid.status).toBe(201);
    expect(valid.body.prediction).toMatchObject({
      matchId: 'demo',
      innings: 1,
      over: 5,
      bucket: '6-10',
      status: 'PENDING',
      pointsAwarded: 0,
    });
  });

  it('locks overs once they begin (including illegal balls) and prevents duplicate/concurrent submissions', async () => {
    const fan = await signupFan('Lock Fan', 'lock@example.com');

    // Over 4 has already started -> LOCKED (409)
    const lockedCurrent = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 4, bucket: '0-5' });
    expect(lockedCurrent.status).toBe(409);

    // Over 3 already completed -> LOCKED (409)
    const lockedPast = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 3, bucket: '6-10' });
    expect(lockedPast.status).toBe(409);

    // Concurrent duplicate submission for Over 5 -> exactly one 201 and one 409!
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ innings: 1, over: 5, bucket: '6-10' }),
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ innings: 1, over: 5, bucket: '11+' }),
    ]);
    expect([r1.status, r2.status].sort((a, b) => a - b)).toEqual([201, 409]);
  });

  it('scores idempotently (including extras), emits leaderboard_update, and keeps official M4 points separate from achievement points', async () => {
    const fanA = await signupFan('Exact Fan', 'exact@example.com');
    const fanB = await signupFan('Adjacent Fan', 'adjacent@example.com');
    const fanC = await signupFan('Miss Fan', 'miss@example.com');

    // Give Miss Fan achievement check-in points — MUST NOT pollute official prediction leaderboard!
    await request(app)
      .post('/api/matches/demo/participation')
      .set('Authorization', `Bearer ${fanC.token}`)
      .send({ type: 'MATCH_CHECK_IN' });

    await request(app).post('/api/matches/demo/predictions').set('Authorization', `Bearer ${fanA.token}`).send({ innings: 1, over: 5, bucket: '6-10' });
    await request(app).post('/api/matches/demo/predictions').set('Authorization', `Bearer ${fanB.token}`).send({ innings: 1, over: 5, bucket: '11+' });
    await request(app).post('/api/matches/demo/predictions').set('Authorization', `Bearer ${fanC.token}`).send({ innings: 1, over: 5, bucket: '11+' });

    // Over 5 completes with 8 total runs (includes extras) -> actual bucket "6-10"
    overSummaries.set('cyc_1:1:5', { ballCount: 7, legalBalls: 6, totalRuns: 8, inningsCompleted: false });

    const scored1 = await predictionService.scoreCompletedOver({ matchId: 'demo', innings: 1, over: 5 });
    expect(scored1).toBe(3);

    // Calling scoring again (retry/replay) is 100% idempotent -> 0 new rows, no double points!
    const scored2 = await predictionService.scoreCompletedOver({ matchId: 'demo', innings: 1, over: 5 });
    expect(scored2).toBe(0);

    // Official leaderboard (default GET /api/matches/demo/leaderboard) shows ONLY prediction points!
    const official = await request(app).get('/api/matches/demo/leaderboard');
    expect(official.status).toBe(200);
    expect(official.body.category).toBe('predictions');
    expect(official.body.entries.map((e: { displayName: string; totalPoints: number; rank: number }) => ({
      name: e.displayName,
      pts: e.totalPoints,
      rank: e.rank,
    }))).toEqual([
      { name: 'Exact Fan', pts: 10, rank: 1 },
      { name: 'Adjacent Fan', pts: 3, rank: 2 },
      { name: 'Miss Fan', pts: 3, rank: 2 },
    ]);

    // Zero private fields leaked!
    const rawJson = JSON.stringify(official.body);
    expect(rawJson).not.toContain('exact@example.com');
    expect(rawJson).not.toContain('passwordHash');

    // Achievement leaderboard stays strictly separate!
    const achievements = await request(app).get('/api/matches/demo/leaderboard?category=achievements');
    expect(achievements.body.entries).toHaveLength(1);
    expect(achievements.body.entries[0].displayName).toBe('Miss Fan');
    expect(achievements.body.entries[0].totalPoints).toBe(10);

    // Real-time prediction leaderboard_update event emitted once!
    const predEvents = publishedEvents.filter(
      (e) => e.type === 'leaderboard_update' && e.category === 'predictions',
    );
    expect(predEvents).toHaveLength(1);
  });

  it('scores incomplete final overs and voids unplayed future overs on innings end & restart recovery', async () => {
    const fan = await signupFan('Final Over Fan', 'final@example.com');

    await request(app).post('/api/matches/demo/predictions').set('Authorization', `Bearer ${fan.token}`).send({ innings: 1, over: 5, bucket: '0-5' });
    await request(app).post('/api/matches/demo/predictions').set('Authorization', `Bearer ${fan.token}`).send({ innings: 1, over: 6, bucket: '6-10' });

    // Innings ends all-out mid-over in Over 5 (only 3 legal balls, 4 runs). Over 6 never started!
    overSummaries.set('cyc_1:1:5', { ballCount: 3, legalBalls: 3, totalRuns: 4, inningsCompleted: true });
    overSummaries.set('cyc_1:1:6', { ballCount: 0, legalBalls: 0, totalRuns: 0, inningsCompleted: true });

    const recovered = await predictionService.recoverPendingPredictions('demo');
    expect(recovered).toBe(2);

    const mine = await request(app).get('/api/matches/demo/predictions/me').set('Authorization', `Bearer ${fan.token}`);
    expect(mine.status).toBe(200);
    expect(mine.body.totalPoints).toBe(10);
    const over5 = mine.body.history.find((p: PredictionDTO) => p.over === 5);
    const over6 = mine.body.history.find((p: PredictionDTO) => p.over === 6);
    expect(over5.status).toBe('SCORED');
    expect(over5.pointsAwarded).toBe(10);
    expect(over6.status).toBe('VOID');
    expect(over6.pointsAwarded).toBe(0);
  });
});
