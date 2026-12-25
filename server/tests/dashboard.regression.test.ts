import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { AppError } from '../src/types/auth';
import {
  buildFactualDeliveryText,
  buildMatchSituationText,
  computeBoundaryDistribution,
  computeRunsPerOver,
  extractCurrentOverBalls,
  formatEconomy,
  formatOvers,
  formatRequiredRunRate,
  formatRunRate,
  formatStrikeRate,
  getBallChip,
} from '../../client/src/utils/cricketFormatters';
import { shouldCountAsRecovered } from '../../client/src/hooks/useMatchSocket';
import type { BallEvent, FullInningsScorecard } from '../../client/src/types/match';

function makeBallEvent(seq: number, overrides: Partial<BallEvent> = {}): BallEvent {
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
      overs: formatOvers(seq),
    },
    timestamp: new Date('2026-12-25T10:00:00.000Z').toISOString(),
    ...overrides,
  };
}

describe('Phase 6 Dashboard Formatting, Over Reconstruction & Recovery Counter', () => {
  it('formats overs, CRR, RRR, SR, and economy safely with zero denominators', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(120)).toBe('20.0');

    expect(formatRunRate(0, 0)).toBe(0);
    expect(formatRunRate(60, 36)).toBe(10);

    expect(formatRequiredRunRate(null, 50, 60)).toBeNull();
    expect(formatRequiredRunRate(150, 150, 12)).toBe(0);
    expect(formatRequiredRunRate(150, 140, 0)).toBeNull();
    expect(formatRequiredRunRate(150, 120, 24)).toBe(7.5);

    expect(formatStrikeRate(0, 0)).toBe(0);
    expect(formatStrikeRate(45, 30)).toBe(150);

    expect(formatEconomy(0, 0)).toBe(0);
    expect(formatEconomy(24, 18)).toBe(8);
  });

  it('generates accurate singular/plural match situation strings for every lifecycle state', () => {
    expect(
      buildMatchSituationText({
        status: 'SCHEDULED',
        inningsNumber: 1,
        battingTeamName: 'Chennai Strikers',
        totalRuns: 0,
        legalBalls: 0,
        oversPerInnings: 20,
        target: null,
        result: null,
      }),
    ).toBe('Match is scheduled to begin shortly.');

    expect(
      buildMatchSituationText({
        status: 'LIVE',
        inningsNumber: 2,
        battingTeamName: 'Mumbai Titans',
        totalRuns: 150,
        legalBalls: 119,
        oversPerInnings: 20,
        target: 151,
        result: null,
      }),
    ).toBe('Mumbai Titans need 1 run from 1 ball.');

    expect(
      buildMatchSituationText({
        status: 'LIVE',
        inningsNumber: 2,
        battingTeamName: 'Mumbai Titans',
        totalRuns: 113,
        legalBalls: 96,
        oversPerInnings: 20,
        target: 151,
        result: null,
      }),
    ).toBe('Mumbai Titans need 38 runs from 24 balls.');

    expect(
      buildMatchSituationText({
        status: 'COMPLETED',
        inningsNumber: 2,
        battingTeamName: 'Mumbai Titans',
        totalRuns: 151,
        legalBalls: 110,
        oversPerInnings: 20,
        target: 151,
        result: 'Mumbai Titans won by 6 wickets',
      }),
    ).toBe('Mumbai Titans won by 6 wickets');
  });

  it('reconstructs current over including wides/no-balls (7+ deliveries in one over)', () => {
    const overBalls: BallEvent[] = [
      makeBallEvent(1, { over: 0, ball: 1, batterRuns: 4, totalRuns: 4 }),
      makeBallEvent(2, { over: 0, ball: 2, batterRuns: 0, extraRuns: 1, extraType: 'WIDE', totalRuns: 1, isLegal: false }),
      makeBallEvent(3, { over: 0, ball: 2, batterRuns: 1, extraRuns: 1, extraType: 'NO_BALL', totalRuns: 2, isLegal: false }),
      makeBallEvent(4, { over: 0, ball: 2, batterRuns: 0, totalRuns: 0, isWicket: true, wicketType: 'BOWLED', dismissedPlayer: 'Aravind Karthik' }),
    ];

    const info = extractCurrentOverBalls(overBalls, 2, 1, 1);
    expect(info.overNumber).toBe(0);
    expect(info.balls).toHaveLength(4);
    expect(info.legalCount).toBe(2);
    expect(info.overRuns).toBe(7);

    expect(getBallChip(overBalls[0]).label).toBe('4');
    expect(getBallChip(overBalls[1]).label).toBe('WD');
    expect(getBallChip(overBalls[2]).label).toBe('NB+1');
    expect(getBallChip(overBalls[3]).label).toBe('W');
    expect(buildFactualDeliveryText(overBalls[0])).toBe('Varun Shetty to Aravind Karthik, FOUR.');
  });

  it('computes runs-per-over and boundary distribution strictly from stored balls', () => {
    const inn: FullInningsScorecard = {
      inningsNumber: 1,
      status: 'LIVE',
      battingTeam: { id: 'a', name: 'Chennai Strikers', shortName: 'CSKX' },
      bowlingTeam: { id: 'b', name: 'Mumbai Titans', shortName: 'MTX' },
      totalRuns: 13,
      wickets: 1,
      legalBalls: 6,
      overs: '1.0',
      runRate: 13,
      target: null,
      batters: [],
      didNotBat: [],
      bowlers: [],
      extras: { total: 1, wides: 1, noBalls: 0, byes: 0, legByes: 0 },
      fallOfWickets: [],
      balls: [
        makeBallEvent(1, { over: 0, batterRuns: 0, totalRuns: 0, scoreAfter: { runs: 0, wickets: 0, legalBalls: 1, overs: '0.1' } }),
        makeBallEvent(2, { over: 0, batterRuns: 4, totalRuns: 4, scoreAfter: { runs: 4, wickets: 0, legalBalls: 2, overs: '0.2' } }),
        makeBallEvent(3, { over: 0, batterRuns: 6, totalRuns: 6, scoreAfter: { runs: 10, wickets: 0, legalBalls: 3, overs: '0.3' } }),
        makeBallEvent(4, { over: 0, batterRuns: 0, extraRuns: 1, extraType: 'WIDE', totalRuns: 1, isLegal: false, scoreAfter: { runs: 11, wickets: 0, legalBalls: 3, overs: '0.3' } }),
        makeBallEvent(5, { over: 0, batterRuns: 2, totalRuns: 2, scoreAfter: { runs: 13, wickets: 0, legalBalls: 4, overs: '0.4' } }),
        makeBallEvent(6, { over: 0, batterRuns: 0, totalRuns: 0, isWicket: true, wicketType: 'CAUGHT', scoreAfter: { runs: 13, wickets: 1, legalBalls: 5, overs: '0.5' } }),
      ],
    };

    expect(computeRunsPerOver(inn)).toEqual([
      { over: 1, runs: 13, wickets: 1, cumulativeRuns: 13 },
    ]);
    expect(computeBoundaryDistribution(inn)).toEqual({
      dots: 1,
      singlesTwosThrees: 1,
      fours: 1,
      sixes: 1,
      extras: 1,
      wickets: 1,
    });
  });

  it('regression: recovery counter counts ONLY replay deliveries and ignores normal live + duplicates', () => {
    let lastApplied = 10;
    let recovered = 0;

    // Reconnect and recover 5 missed deliveries (11..15) while replay is active.
    const replayActiveBatch = [11, 12, 12, 13, 14, 15]; // includes duplicate 12!
    for (const seq of replayActiveBatch) {
      if (shouldCountAsRecovered({ isReconnectingReplayActive: true, ballSeq: seq, lastAppliedSeq: lastApplied })) {
        recovered += 1;
        lastApplied = seq;
      }
    }
    expect(recovered).toBe(5);

    // Server sends replay_complete -> isReconnectingReplayActive flips to false!
    // Receive 3 normal live deliveries (16, 17, 18) -> recovered MUST remain 5!
    for (const seq of [16, 17, 18]) {
      if (shouldCountAsRecovered({ isReconnectingReplayActive: false, ballSeq: seq, lastAppliedSeq: lastApplied })) {
        recovered += 1;
      }
      lastApplied = seq;
    }
    expect(recovered).toBe(5);

    // Reconnect a second time and recover 2 more missed deliveries (19, 20).
    for (const seq of [19, 20]) {
      if (shouldCountAsRecovered({ isReconnectingReplayActive: true, ballSeq: seq, lastAppliedSeq: lastApplied })) {
        recovered += 1;
        lastApplied = seq;
      }
    }
    expect(recovered).toBe(7);
  });

  it('exposes GET /api/matches/:id/scorecard with 200 and returns 404 for unknown match', async () => {
    const app = createApp({
      matches: {
        scorecardService: {
          async getFullScorecard(matchId) {
            if (matchId !== 'demo') {
              throw new AppError(404, 'Match not found');
            }
            return {
              matchId: 'demo',
              venue: 'Chennai',
              format: 'T20',
              oversPerInnings: 20,
              status: 'LIVE',
              cycleNumber: 1,
              currentInnings: 1,
              lastSequence: 10,
              result: null,
              teams: {
                teamA: { id: 'ta', name: 'Chennai Strikers', shortName: 'CSKX', squad: [] },
                teamB: { id: 'tb', name: 'Mumbai Titans', shortName: 'MTX', squad: [] },
              },
              innings: [],
            };
          },
        },
      },
    });

    const ok = await request(app).get('/api/matches/demo/scorecard');
    expect(ok.status).toBe(200);
    expect(ok.body.matchId).toBe('demo');

    const missing = await request(app).get('/api/matches/unknown/scorecard');
    expect(missing.status).toBe(404);
  });
});
