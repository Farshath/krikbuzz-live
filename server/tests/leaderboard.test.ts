import crypto from 'node:crypto';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { MatchEventPublisher, type MatchDomainEvent } from '../src/simulator/matchEvents';
import { createAuthService } from '../src/services/auth.service';
import {
  createLeaderboardService,
  PARTICIPATION_POINTS,
  rankLeaderboardRows,
  type AggregatedUserScoreRow,
  type LeaderboardRepository,
  type MatchCycleContext,
  type ParticipationHistoryItemDTO,
} from '../src/services/leaderboard.service';
import type {
  AuthUserRepository,
  RefreshSessionRepository,
  StoredAuthUser,
  StoredRefreshSession,
} from '../src/types/auth';

const TEST_JWT_SECRET = crypto.randomBytes(48).toString('base64url');

interface StoredParticipation {
  id: string;
  userId: string;
  matchId: string;
  matchCycleId: string;
  cycleNumber: number;
  type: 'MATCH_CHECK_IN' | 'INNINGS_ENGAGEMENT';
  referenceKey: string;
  pointsAwarded: number;
  note: string;
  createdAt: Date;
}

describe('Phase 7 — Fan Engagement, Points Ledger & Live Leaderboard', () => {
  let users: StoredAuthUser[];
  let sessions: StoredRefreshSession[];
  let participations: StoredParticipation[];
  let contexts: Map<string, MatchCycleContext>;
  let eventPublisher: MatchEventPublisher;
  let publishedEvents: MatchDomainEvent[];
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
    participations = [];
    publishedEvents = [];
    eventPublisher = new MatchEventPublisher();
    eventPublisher.subscribe((event) => publishedEvents.push(event));

    contexts = new Map<string, MatchCycleContext>([
      [
        'demo',
        { matchId: 'demo', matchCycleId: 'cyc_demo_2', cycleNumber: 2, currentInnings: 1 },
      ],
      [
        'other',
        { matchId: 'other', matchCycleId: 'cyc_other_1', cycleNumber: 1, currentInnings: 2 },
      ],
    ]);

    let nextUserId = 1;
    let nextSessionId = 1;
    let nextPartId = 1;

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

    const leaderboardRepo: LeaderboardRepository = {
      async getActiveMatchCycle(matchId) {
        return contexts.get(matchId) ?? null;
      },
      async getAggregatedScores({ matchId, matchCycleId }) {
        const scoped = participations.filter(
          (p) => p.matchId === matchId && (!matchCycleId || p.matchCycleId === matchCycleId),
        );
        const byUser = new Map<string, AggregatedUserScoreRow>();
        for (const row of scoped) {
          const user = users.find((u) => u.id === row.userId);
          const existing = byUser.get(row.userId);
          if (!existing) {
            byUser.set(row.userId, {
              userId: row.userId,
              displayName: user?.name ?? 'Fan',
              totalPoints: row.pointsAwarded,
              participationCount: 1,
              lastParticipatedAt: row.createdAt,
            });
          } else {
            existing.totalPoints += row.pointsAwarded;
            existing.participationCount += 1;
            if (row.createdAt > existing.lastParticipatedAt) {
              existing.lastParticipatedAt = row.createdAt;
            }
          }
        }
        return [...byUser.values()];
      },
      async getUserParticipationHistory({ userId, matchId, limit = 25 }) {
        return participations
          .filter((p) => p.userId === userId && p.matchId === matchId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, limit)
          .map(
            (p): ParticipationHistoryItemDTO => ({
              id: p.id,
              type: p.type,
              cycleNumber: p.cycleNumber,
              referenceKey: p.referenceKey,
              pointsAwarded: p.pointsAwarded,
              note: p.note,
              createdAt: p.createdAt.toISOString(),
            }),
          );
      },
      async getUserCycleReferences({ userId, matchCycleId }) {
        return new Set(
          participations
            .filter((p) => p.userId === userId && p.matchCycleId === matchCycleId)
            .map((p) => `${p.type}:${p.referenceKey}`),
        );
      },
      async createParticipationWithLedger(input) {
        const duplicate = participations.some(
          (p) =>
            p.userId === input.userId &&
            p.matchCycleId === input.matchCycleId &&
            p.type === input.type &&
            p.referenceKey === input.referenceKey,
        );
        if (duplicate) {
          const err = new Error('Unique constraint') as Error & { code: string };
          err.code = 'P2002';
          throw err;
        }
        const row: StoredParticipation = {
          id: `fp_${nextPartId++}`,
          userId: input.userId,
          matchId: input.matchId,
          matchCycleId: input.matchCycleId,
          cycleNumber: input.cycleNumber,
          type: input.type,
          referenceKey: input.referenceKey,
          pointsAwarded: input.pointsAwarded,
          note: input.note,
          createdAt: new Date(Date.now() + nextPartId),
        };
        participations.push(row);
        return {
          id: row.id,
          type: row.type,
          cycleNumber: row.cycleNumber,
          referenceKey: row.referenceKey,
          pointsAwarded: row.pointsAwarded,
          note: row.note,
          createdAt: row.createdAt.toISOString(),
        };
      },
    };

    const authService = createAuthService(userRepo, refreshRepo);
    const leaderboardService = createLeaderboardService(leaderboardRepo, eventPublisher);

    app = createApp({
      auth: { authService, rateLimiter: (_req, _res, next) => next() },
      matches: { leaderboardService, authService },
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

  it('allows public access to an empty leaderboard and returns 404 for unknown match', async () => {
    const ok = await request(app).get('/api/matches/demo/leaderboard');
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({
      matchId: 'demo',
      cycleNumber: 2,
      scope: 'current',
      totalParticipants: 0,
      entries: [],
    });

    const missing = await request(app).get('/api/matches/nonexistent/leaderboard');
    expect(missing.status).toBe(404);
  });

  it('requires authentication for personal history and participation writes', async () => {
    const me = await request(app).get('/api/matches/demo/participation/me');
    expect(me.status).toBe(401);

    const post = await request(app)
      .post('/api/matches/demo/participation')
      .send({ type: 'MATCH_CHECK_IN' });
    expect(post.status).toBe(401);
  });

  it('rejects invalid input and client-supplied points, userId, rank, or role', async () => {
    const fan = await signupFan('Asha', 'asha@example.com');

    const badPoints = await request(app)
      .post('/api/matches/demo/participation')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ type: 'MATCH_CHECK_IN', points: 9999 });
    expect(badPoints.status).toBe(400);

    const badUser = await request(app)
      .post('/api/matches/demo/participation')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ type: 'MATCH_CHECK_IN', userId: 'u_spoof' });
    expect(badUser.status).toBe(400);

    const missingInnings = await request(app)
      .post('/api/matches/demo/participation')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ type: 'INNINGS_ENGAGEMENT' });
    expect(missingInnings.status).toBe(400);

    const inn2TooEarly = await request(app)
      .post('/api/matches/demo/participation')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ type: 'INNINGS_ENGAGEMENT', inningsNumber: 2 });
    expect(inn2TooEarly.status).toBe(400);
  });

  it('prevents duplicate and concurrent participation and publishes leaderboard_update once', async () => {
    const fan = await signupFan('Ravi', 'ravi@example.com');

    const [a, b] = await Promise.all([
      request(app)
        .post('/api/matches/demo/participation')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ type: 'MATCH_CHECK_IN' }),
      request(app)
        .post('/api/matches/demo/participation')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ type: 'MATCH_CHECK_IN' }),
    ]);

    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses).toEqual([201, 409]);

    const lbEvents = publishedEvents.filter((e) => e.type === 'leaderboard_update');
    expect(lbEvents).toHaveLength(1);
    expect(lbEvents[0].matchId).toBe('demo');
  });

  it('excludes private user fields (email, passwordHash, role) from public leaderboard', async () => {
    const fan = await signupFan('Secret Email Fan', 'private.email@example.com');

    await request(app)
      .post('/api/matches/demo/participation')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ type: 'MATCH_CHECK_IN' });

    const res = await request(app).get('/api/matches/demo/leaderboard?category=achievements');
    expect(res.status).toBe(200);
    const jsonText = JSON.stringify(res.body);
    expect(jsonText).not.toContain('private.email@example.com');
    expect(jsonText).not.toContain('passwordHash');
    expect(jsonText).not.toContain('role');
    expect(res.body.entries[0]).toEqual({
      rank: 1,
      userId: fan.userId,
      displayName: 'Secret Email Fan',
      totalPoints: PARTICIPATION_POINTS.MATCH_CHECK_IN,
      participationCount: 1,
    });
  });

  it('ranks tied scores deterministically using standard competition ranking (1, 1, 3)', () => {
    const ranked = rankLeaderboardRows([
      { userId: 'u3', displayName: 'Charlie', totalPoints: 10, participationCount: 1, lastParticipatedAt: new Date(3000) },
      { userId: 'u2', displayName: 'Bob', totalPoints: 15, participationCount: 2, lastParticipatedAt: new Date(2000) },
      { userId: 'u1', displayName: 'Alice', totalPoints: 15, participationCount: 2, lastParticipatedAt: new Date(1000) },
    ]);

    expect(ranked.map((r) => ({ id: r.userId, rank: r.rank, pts: r.totalPoints }))).toEqual([
      { id: 'u1', rank: 1, pts: 15 },
      { id: 'u2', rank: 1, pts: 15 },
      { id: 'u3', rank: 3, pts: 10 },
    ]);
  });

  it('isolates leaderboard scores by match and match cycle', async () => {
    const fan = await signupFan('Cycle Fan', 'cycle@example.com');

    // Seed historical participation from Cycle 1 of demo.
    participations.push({
      id: 'fp_old',
      userId: fan.userId,
      matchId: 'demo',
      matchCycleId: 'cyc_demo_1',
      cycleNumber: 1,
      type: 'MATCH_CHECK_IN',
      referenceKey: 'cycle:check-in',
      pointsAwarded: 10,
      note: 'Checked in for Cycle 1',
      createdAt: new Date('2026-12-24T10:00:00.000Z'),
    });

    // Record Cycle 2 check-in on demo + check-in on other match.
    await request(app)
      .post('/api/matches/demo/participation')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ type: 'MATCH_CHECK_IN' });
    await request(app)
      .post('/api/matches/other/participation')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ type: 'MATCH_CHECK_IN' });

    const currentDemo = await request(app).get('/api/matches/demo/leaderboard?category=achievements&scope=current');
    expect(currentDemo.body.entries[0].totalPoints).toBe(10);

    const allDemo = await request(app).get('/api/matches/demo/leaderboard?category=achievements&scope=all');
    expect(allDemo.body.entries[0].totalPoints).toBe(20);

    const otherMatch = await request(app).get('/api/matches/other/leaderboard?category=achievements&scope=current');
    expect(otherMatch.body.entries[0].totalPoints).toBe(10);

    // Personal history returns authenticated fan's history and Cycle 2 rank.
    const mine = await request(app)
      .get('/api/matches/demo/participation/me')
      .set('Authorization', `Bearer ${fan.token}`);
    expect(mine.status).toBe(200);
    expect(mine.body.rank).toBe(1);
    expect(mine.body.totalPoints).toBe(10);
    expect(mine.body.history).toHaveLength(2);
  });

  it('produces monotonically increasing epoch-based leaderboard versions across service restarts', async () => {
    const fan1 = await signupFan('Restart Fan 1', 'r1@example.com');
    const fan2 = await signupFan('Restart Fan 2', 'r2@example.com');

    const beforeRestart = await request(app)
      .post('/api/matches/demo/participation')
      .set('Authorization', `Bearer ${fan1.token}`)
      .send({ type: 'MATCH_CHECK_IN' });
    expect(beforeRestart.status).toBe(201);
    const v1 = beforeRestart.body.leaderboard.version as number;
    expect(v1).toBeGreaterThan(1_700_000_000_000);

    // Wait 5ms and instantiate a fresh service to simulate a process restart.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const restartedService = createLeaderboardService(
      {
        async getActiveMatchCycle(matchId) {
          return contexts.get(matchId) ?? null;
        },
        async getAggregatedScores() {
          return [];
        },
        async getUserParticipationHistory() {
          return [];
        },
        async getUserCycleReferences() {
          return new Set();
        },
        async createParticipationWithLedger(input) {
          return {
            id: 'fp_restart',
            type: input.type,
            cycleNumber: input.cycleNumber,
            referenceKey: input.referenceKey,
            pointsAwarded: input.pointsAwarded,
            note: input.note,
            createdAt: new Date().toISOString(),
          };
        },
      },
      new MatchEventPublisher(),
    );

    const afterRestart = await restartedService.recordParticipation(fan2.userId, 'demo', {
      type: 'MATCH_CHECK_IN',
    });
    expect(afterRestart.leaderboard.version).toBeGreaterThan(v1);
  });
});
