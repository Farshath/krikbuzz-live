import crypto from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import type { AuthService } from '../src/services/auth.service';
import { AppError } from '../src/types/auth';
import type { BallEventDTO } from '../src/types/cricket';
import type { MatchSummaryDTO, ScoreboardDTO } from '../src/types/match';
import { signAuthToken } from '../src/utils/jwt';

const TEST_JWT_SECRET = crypto.randomBytes(48).toString('base64url');

function makeBall(seq: number): BallEventDTO {
  return {
    type: 'ball',
    seq,
    matchId: 'demo',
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
  };
}

describe('Match, Replay, Scoreboard & Admin Simulate APIs (Mocked Services)', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.JWT_EXPIRES_IN = '1h';
    process.env.JWT_ISSUER = 'krikbuzz-live-test';
    process.env.JWT_AUDIENCE = 'krikbuzz-live-test-users';
  });

  function buildTestApp() {
    const balls: BallEventDTO[] = [makeBall(1), makeBall(2), makeBall(3)];

    const mockAuthService: AuthService = {
      signup: vi.fn(),
      login: vi.fn(),
      async getCurrentUser(userId) {
        if (userId === 'fan_1') {
          return { id: 'fan_1', email: 'fan@example.com', name: 'Fan', role: 'fan' };
        }
        if (userId === 'admin_1') {
          return { id: 'admin_1', email: 'admin@example.com', name: 'Admin', role: 'admin' };
        }
        return null;
      },
    };

    const matchSummary: MatchSummaryDTO = {
      id: 'demo',
      teamA: { id: 'ta', name: 'Chennai Strikers', shortName: 'CSKX' },
      teamB: { id: 'tb', name: 'Mumbai Titans', shortName: 'MTX' },
      venue: 'Chennai',
      format: 'T20',
      oversPerInnings: 20,
      status: 'LIVE',
      cycleNumber: 1,
      currentInnings: 1,
      battingTeam: { id: 'ta', name: 'Chennai Strikers', shortName: 'CSKX' },
      bowlingTeam: { id: 'tb', name: 'Mumbai Titans', shortName: 'MTX' },
      score: 3,
      wickets: 0,
      legalBalls: 3,
      overs: '0.3',
      currentRunRate: 6,
      target: null,
      lastSequence: 3,
      result: null,
    };

    const scoreboard: ScoreboardDTO = {
      matchId: 'demo',
      teams: {
        teamA: matchSummary.teamA,
        teamB: matchSummary.teamB,
      },
      venue: 'Chennai',
      format: 'T20',
      oversPerInnings: 20,
      status: 'LIVE',
      cycleNumber: 1,
      inningsNumber: 1,
      battingTeam: matchSummary.teamA,
      bowlingTeam: matchSummary.teamB,
      totalRuns: 3,
      wickets: 0,
      legalBalls: 3,
      overs: '0.3',
      currentRunRate: 6,
      target: null,
      runsRequired: null,
      ballsRemaining: 117,
      requiredRunRate: null,
      isFreeHit: false,
      striker: null,
      nonStriker: null,
      currentBowler: null,
      batters: [],
      bowlers: [],
      extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
      recentBalls: balls,
      previousInnings: null,
      lastSequence: 3,
      result: null,
    };

    const app = createApp({
      auth: { authService: mockAuthService },
      matches: {
        authService: mockAuthService,
        matchService: {
          async listMatches() {
            return [matchSummary];
          },
        },
        ballService: {
          async getBallsSince(matchId, since) {
            if (matchId !== 'demo') {
              throw new AppError(404, 'Match not found');
            }
            return {
              balls: balls.filter((ball) => ball.seq > since),
            };
          },
        },
        scoreboardService: {
          async getScoreboard(matchId) {
            if (matchId !== 'demo') {
              throw new AppError(404, 'Match not found');
            }
            return scoreboard;
          },
        },
        simulatorService: {
          async simulateOneDelivery(matchId) {
            if (matchId !== 'demo') {
              throw new AppError(404, 'Match not found');
            }
            const next = makeBall(balls.length + 1);
            balls.push(next);
            return next;
          },
        },
      },
    });

    return { app, balls };
  }

  it('GET /api/matches returns available matches including id "demo"', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/matches');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);
    expect(res.body.matches[0].id).toBe('demo');
    expect(res.body.matches[0].overs).toBe('0.3');
  });

  it('GET /api/matches/demo/balls?since=<seq> replays strictly ascending deliveries after since', async () => {
    const { app } = buildTestApp();

    const allRes = await request(app).get('/api/matches/demo/balls?since=0');
    expect(allRes.status).toBe(200);
    expect(allRes.body.balls.map((b: BallEventDTO) => b.seq)).toEqual([1, 2, 3]);
    expect(allRes.body.balls[0].type).toBe('ball');
    expect(allRes.body.balls[0].scoreAfter.runs).toBe(1);
    expect(allRes.body.balls[2].scoreAfter.runs).toBe(3);

    const deltaRes = await request(app).get('/api/matches/demo/balls?since=1');
    expect(deltaRes.status).toBe(200);
    expect(deltaRes.body.balls.map((b: BallEventDTO) => b.seq)).toEqual([2, 3]);

    const emptyRes = await request(app).get('/api/matches/demo/balls?since=3');
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body).toEqual({ balls: [] });
  });

  it('rejects invalid since values with 400 and unknown matches with 404', async () => {
    const { app } = buildTestApp();

    expect((await request(app).get('/api/matches/demo/balls?since=-1')).status).toBe(400);
    expect((await request(app).get('/api/matches/demo/balls?since=abc')).status).toBe(400);
    expect((await request(app).get('/api/matches/demo/balls?since=1.5')).status).toBe(400);

    expect((await request(app).get('/api/matches/unknown/balls?since=0')).status).toBe(404);
    expect((await request(app).get('/api/matches/unknown/scoreboard')).status).toBe(404);
  });

  it('GET /api/matches/demo/scoreboard returns consistent scoreboard snapshot', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/matches/demo/scoreboard');

    expect(res.status).toBe(200);
    expect(res.body.matchId).toBe('demo');
    expect(res.body.totalRuns).toBe(3);
    expect(res.body.lastSequence).toBe(3);
  });

  it('enforces auth & ADMIN RBAC on POST /api/matches/:id/simulate and blocks score overrides', async () => {
    const { app } = buildTestApp();
    const fanToken = signAuthToken('fan_1');
    const adminToken = signAuthToken('admin_1');

    // Unauthenticated -> 401
    expect((await request(app).post('/api/matches/demo/simulate').send({})).status).toBe(401);

    // FAN (even with spoofed headers/query) -> 403
    expect(
      (
        await request(app)
          .post('/api/matches/demo/simulate')
          .set('Authorization', `Bearer ${fanToken}`)
          .set('x-user-role', 'admin')
          .query({ role: 'admin' })
          .send({})
      ).status,
    ).toBe(403);

    // ADMIN trying to inject arbitrary seq -> 400
    expect(
      (
        await request(app)
          .post('/api/matches/demo/simulate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ seq: 999 })
      ).status,
    ).toBe(400);

    // ADMIN unknown match -> 404
    expect(
      (
        await request(app)
          .post('/api/matches/unknown/simulate')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({})
      ).status,
    ).toBe(404);

    // ADMIN valid empty JSON body -> 201 with next committed seq
    const okRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(okRes.status).toBe(201);
    expect(okRes.body.type).toBe('ball');
    expect(okRes.body.seq).toBe(4);
  });
});
