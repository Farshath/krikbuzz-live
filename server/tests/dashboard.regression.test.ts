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
import {
  applyBallToScoreboardSnapshot,
  shouldCountAsRecovered,
} from '../../client/src/hooks/useMatchSocket';
import { applyBallToScorecard } from '../../client/src/utils/scorecardUpdater';
import type {
  BallEvent,
  FullInningsScorecard,
  FullScorecard,
  ScoreboardSnapshot,
} from '../../client/src/types/match';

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

  it('incrementally updates full scorecard via WebSocket events with zero REST refetches', () => {
    const baseScorecard: FullScorecard = {
      matchId: 'demo',
      venue: 'Chennai',
      format: 'T20',
      oversPerInnings: 20,
      status: 'LIVE',
      cycleNumber: 1,
      currentInnings: 1,
      lastSequence: 0,
      result: null,
      teams: {
        teamA: {
          id: 'ta',
          name: 'Chennai Strikers',
          shortName: 'CSKX',
          squad: [
            { id: 'p1', name: 'Aravind Karthik', role: 'BATTER', battingStyle: 'RHB', bowlingStyle: 'None' },
            { id: 'p2', name: 'Suresh Menon', role: 'BATTER', battingStyle: 'LHB', bowlingStyle: 'None' },
            { id: 'p3', name: 'Deepak Nair', role: 'BATTER', battingStyle: 'RHB', bowlingStyle: 'None' },
          ],
        },
        teamB: {
          id: 'tb',
          name: 'Mumbai Titans',
          shortName: 'MTX',
          squad: [
            { id: 'b1', name: 'Varun Shetty', role: 'BOWLER', battingStyle: 'RHB', bowlingStyle: 'RF' },
          ],
        },
      },
      innings: [
        {
          inningsNumber: 1,
          status: 'LIVE',
          battingTeam: { id: 'ta', name: 'Chennai Strikers', shortName: 'CSKX' },
          bowlingTeam: { id: 'tb', name: 'Mumbai Titans', shortName: 'MTX' },
          totalRuns: 0,
          wickets: 0,
          legalBalls: 0,
          overs: '0.0',
          runRate: 0,
          target: null,
          batters: [],
          didNotBat: [
            { playerId: 'p1', name: 'Aravind Karthik', role: 'BATTER' },
            { playerId: 'p2', name: 'Suresh Menon', role: 'BATTER' },
            { playerId: 'p3', name: 'Deepak Nair', role: 'BATTER' },
          ],
          bowlers: [],
          extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
          fallOfWickets: [],
          balls: [],
        },
        {
          inningsNumber: 2,
          status: 'NOT_STARTED',
          battingTeam: { id: 'tb', name: 'Mumbai Titans', shortName: 'MTX' },
          bowlingTeam: { id: 'ta', name: 'Chennai Strikers', shortName: 'CSKX' },
          totalRuns: 0,
          wickets: 0,
          legalBalls: 0,
          overs: '0.0',
          runRate: 0,
          target: null,
          batters: [],
          didNotBat: [],
          bowlers: [],
          extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
          fallOfWickets: [],
          balls: [],
        },
      ],
    };

    const sequence: BallEvent[] = [
      // Ball 1: FOUR (legal, 0.1) -> 4/0
      makeBallEvent(1, { over: 0, ball: 1, batterRuns: 4, totalRuns: 4, scoreAfter: { runs: 4, wickets: 0, legalBalls: 1, overs: '0.1' } }),
      // Ball 2: WIDE (illegal) -> 5/0 (does not increment legalBalls or batter ballsFaced)
      makeBallEvent(2, { over: 0, ball: 2, batterRuns: 0, extraRuns: 1, extraType: 'WIDE', totalRuns: 1, isLegal: false, scoreAfter: { runs: 5, wickets: 0, legalBalls: 1, overs: '0.1' } }),
      // Ball 3: NO_BALL + 2 bat runs (illegal, batter faces ball, penalty extra 1) -> 8/0
      makeBallEvent(3, { over: 0, ball: 2, batterRuns: 2, extraRuns: 1, extraType: 'NO_BALL', totalRuns: 3, isLegal: false, scoreAfter: { runs: 8, wickets: 0, legalBalls: 1, overs: '0.1' } }),
      // Ball 4: 1 BYE (legal, NOT charged to bowler, rotates strike!) -> 9/0
      makeBallEvent(4, { over: 0, ball: 2, batterRuns: 0, extraRuns: 1, extraType: 'BYE', totalRuns: 1, isLegal: true, scoreAfter: { runs: 9, wickets: 0, legalBalls: 2, overs: '0.2' } }),
      // Ball 5: RUN_OUT (legal, NOT credited to bowler) -> 9/1
      makeBallEvent(5, {
        over: 0,
        ball: 3,
        batter: 'Suresh Menon',
        nonStriker: 'Aravind Karthik',
        batterRuns: 0,
        totalRuns: 0,
        isLegal: true,
        isWicket: true,
        wicketType: 'RUN_OUT',
        dismissedPlayer: 'Suresh Menon',
        scoreAfter: { runs: 9, wickets: 1, legalBalls: 3, overs: '0.3' },
      }),
    ];

    let sc: FullScorecard = baseScorecard;
    for (const ball of sequence) {
      const next = applyBallToScorecard(sc, ball);
      expect(next).not.toBeNull();
      sc = next!;
    }

    const inn1 = sc.innings[0];
    expect(inn1.totalRuns).toBe(9);
    expect(inn1.wickets).toBe(1);
    expect(inn1.legalBalls).toBe(3);
    expect(inn1.overs).toBe('0.3');
    expect(inn1.extras).toEqual({ total: 3, wides: 1, noBalls: 1, byes: 1, legByes: 0 });
    expect(inn1.didNotBat.map((p) => p.name)).toEqual(['Deepak Nair']);
    expect(inn1.fallOfWickets).toHaveLength(1);
    expect(inn1.fallOfWickets[0].batterName).toBe('Suresh Menon');

    const aravind = inn1.batters.find((b) => b.name === 'Aravind Karthik')!;
    expect(aravind.runs).toBe(6); // 4 + 2 on no-ball
    expect(aravind.ballsFaced).toBe(3); // 4, NB+2, bye (wide NOT counted)
    expect(aravind.fours).toBe(1);
    expect(aravind.strikeRate).toBe(200);

    const bowler = inn1.bowlers.find((b) => b.name === 'Varun Shetty')!;
    expect(bowler.legalBalls).toBe(3);
    expect(bowler.runsConceded).toBe(8); // 4 + 1(wd) + 3(nb+2); bye NOT charged
    expect(bowler.wickets).toBe(0); // run out NOT credited
    expect(bowler.wides).toBe(1);
    expect(bowler.noBalls).toBe(1);

    // Duplicate seq is ignored cleanly.
    const dup = applyBallToScorecard(sc, sequence[4]);
    expect(dup?.lastSequence).toBe(5);
    expect(dup?.innings[0].totalRuns).toBe(9);

    // New match cycle returns null so dashboard triggers a single authoritative resync.
    const nextCycle = applyBallToScorecard(sc, makeBallEvent(6, { cycleNumber: 2 }));
    expect(nextCycle).toBeNull();
  });

  it('tracks maiden overs accurately in incremental scorecard updates', () => {
    const empty: FullScorecard = {
      matchId: 'demo',
      venue: 'Chennai',
      format: 'T20',
      oversPerInnings: 20,
      status: 'LIVE',
      cycleNumber: 1,
      currentInnings: 1,
      lastSequence: 0,
      result: null,
      teams: {
        teamA: { id: 'ta', name: 'Chennai Strikers', shortName: 'CSKX', squad: [] },
        teamB: { id: 'tb', name: 'Mumbai Titans', shortName: 'MTX', squad: [] },
      },
      innings: [
        {
          inningsNumber: 1,
          status: 'LIVE',
          battingTeam: { id: 'ta', name: 'Chennai Strikers', shortName: 'CSKX' },
          bowlingTeam: { id: 'tb', name: 'Mumbai Titans', shortName: 'MTX' },
          totalRuns: 0,
          wickets: 0,
          legalBalls: 0,
          overs: '0.0',
          runRate: 0,
          target: null,
          batters: [],
          didNotBat: [],
          bowlers: [],
          extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
          fallOfWickets: [],
          balls: [],
        },
      ],
    };

    let sc = empty;
    for (let i = 1; i <= 6; i++) {
      // 5 dots + 1 bye -> still a MAIDEN over because byes are not charged to the bowler!
      sc = applyBallToScorecard(
        sc,
        makeBallEvent(i, {
          over: 0,
          ball: i,
          batterRuns: 0,
          extraRuns: i === 6 ? 1 : 0,
          extraType: i === 6 ? 'BYE' : 'NONE',
          totalRuns: i === 6 ? 1 : 0,
          isLegal: true,
          scoreAfter: { runs: i === 6 ? 1 : 0, wickets: 0, legalBalls: i, overs: formatOvers(i) },
        }),
      )!;
    }

    expect(sc.innings[0].bowlers[0].overs).toBe('1.0');
    expect(sc.innings[0].bowlers[0].maidens).toBe(1);
    expect(sc.innings[0].bowlers[0].runsConceded).toBe(0);
  });

  it('recomputes Required Run Rate accurately on every live ball, extras, completion, and cycle rollover', () => {
    const initial: ScoreboardSnapshot = {
      matchId: 'demo',
      teams: {
        teamA: { id: 'ta', name: 'Chennai Strikers', shortName: 'CSKX' },
        teamB: { id: 'tb', name: 'Mumbai Titans', shortName: 'MTX' },
      },
      venue: 'Chennai',
      format: 'T20',
      oversPerInnings: 20,
      status: 'LIVE',
      cycleNumber: 5,
      inningsNumber: 2,
      battingTeam: { id: 'tb', name: 'Mumbai Titans', shortName: 'MTX' },
      bowlingTeam: { id: 'ta', name: 'Chennai Strikers', shortName: 'CSKX' },
      totalRuns: 133,
      wickets: 9,
      legalBalls: 104,
      overs: '17.2',
      currentRunRate: 7.67,
      target: 169,
      runsRequired: 36,
      ballsRemaining: 16,
      requiredRunRate: 13.5,
      isFreeHit: false,
      recentBalls: [],
      previousInnings: {
        inningsNumber: 1,
        battingTeam: 'Chennai Strikers',
        totalRuns: 168,
        wickets: 8,
        legalBalls: 120,
        overs: '20.0',
      },
      lastSequence: 3052,
      result: null,
    };

    // Exact observed example #1: 133/9 -> 145/9 at 17.4 (24 off 14 -> RRR 10.29)
    const after17_3 = applyBallToScoreboardSnapshot(
      initial,
      makeBallEvent(3053, {
        cycleNumber: 5,
        innings: 2,
        batterRuns: 6,
        totalRuns: 6,
        scoreAfter: { runs: 139, wickets: 9, legalBalls: 105, overs: '17.3' },
      }),
    );
    const after17_4 = applyBallToScoreboardSnapshot(
      after17_3,
      makeBallEvent(3054, {
        cycleNumber: 5,
        innings: 2,
        batterRuns: 6,
        totalRuns: 6,
        scoreAfter: { runs: 145, wickets: 9, legalBalls: 106, overs: '17.4' },
      }),
    );
    expect(after17_4.runsRequired).toBe(24);
    expect(after17_4.ballsRemaining).toBe(14);
    expect(after17_4.requiredRunRate).toBe(10.29);

    // Wide does NOT decrement ballsRemaining, DOES reduce runsRequired (23 off 14 -> 9.86)
    const afterWide = applyBallToScoreboardSnapshot(
      after17_4,
      makeBallEvent(3055, {
        cycleNumber: 5,
        innings: 2,
        batterRuns: 0,
        extraRuns: 1,
        extraType: 'WIDE',
        totalRuns: 1,
        isLegal: false,
        scoreAfter: { runs: 146, wickets: 9, legalBalls: 106, overs: '17.4' },
      }),
    );
    expect(afterWide.runsRequired).toBe(23);
    expect(afterWide.ballsRemaining).toBe(14);
    expect(afterWide.requiredRunRate).toBe(9.86);

    // No-ball sets free hit, keeps ballsRemaining unchanged
    const afterNoBall = applyBallToScoreboardSnapshot(
      afterWide,
      makeBallEvent(3056, {
        cycleNumber: 5,
        innings: 2,
        batterRuns: 0,
        extraRuns: 1,
        extraType: 'NO_BALL',
        totalRuns: 1,
        isLegal: false,
        scoreAfter: { runs: 147, wickets: 9, legalBalls: 106, overs: '17.4' },
      }),
    );
    expect(afterNoBall.isFreeHit).toBe(true);
    expect(afterNoBall.ballsRemaining).toBe(14);

    // Exact observed example #2: 147/9 at 18.0 (22 off 12 -> RRR 11.00), clears free hit on legal ball
    const after18_0 = applyBallToScoreboardSnapshot(
      afterNoBall,
      makeBallEvent(3057, {
        cycleNumber: 5,
        innings: 2,
        batterRuns: 0,
        totalRuns: 0,
        isLegal: true,
        scoreAfter: { runs: 147, wickets: 9, legalBalls: 108, overs: '18.0' },
      }),
    );
    expect(after18_0.isFreeHit).toBe(false);
    expect(after18_0.runsRequired).toBe(22);
    expect(after18_0.ballsRemaining).toBe(12);
    expect(after18_0.requiredRunRate).toBe(11);

    // Zero balls remaining without reaching target -> null (never Infinity/NaN) + COMPLETED result
    const finalLoss = applyBallToScoreboardSnapshot(
      after18_0,
      makeBallEvent(3058, {
        cycleNumber: 5,
        innings: 2,
        batterRuns: 0,
        totalRuns: 0,
        isLegal: true,
        scoreAfter: { runs: 160, wickets: 9, legalBalls: 120, overs: '20.0' },
      }),
    );
    expect(finalLoss.status).toBe('COMPLETED');
    expect(finalLoss.ballsRemaining).toBe(0);
    expect(finalLoss.requiredRunRate).toBeNull();
    expect(finalLoss.result).toBe('Chennai Strikers won by 8 runs');

    // Target reached -> RRR 0, runsRequired 0, COMPLETED win message
    const targetHit = applyBallToScoreboardSnapshot(
      after18_0,
      makeBallEvent(3059, {
        cycleNumber: 5,
        innings: 2,
        batterRuns: 22,
        totalRuns: 22,
        isLegal: true,
        scoreAfter: { runs: 169, wickets: 9, legalBalls: 109, overs: '18.1' },
      }),
    );
    expect(targetHit.status).toBe('COMPLETED');
    expect(targetHit.runsRequired).toBe(0);
    expect(targetHit.requiredRunRate).toBe(0);
    expect(targetHit.result).toBe('Mumbai Titans won by 1 wicket');

    // Match cycle rollover clears previous innings, target, RRR, result, free hit, and player lists
    const rolledOver = applyBallToScoreboardSnapshot(
      targetHit,
      makeBallEvent(3060, {
        cycleNumber: 6,
        innings: 1,
        batterRuns: 1,
        totalRuns: 1,
        isLegal: true,
        scoreAfter: { runs: 1, wickets: 0, legalBalls: 1, overs: '0.1' },
      }),
    );
    expect(rolledOver.cycleNumber).toBe(6);
    expect(rolledOver.inningsNumber).toBe(1);
    expect(rolledOver.target).toBeNull();
    expect(rolledOver.runsRequired).toBeNull();
    expect(rolledOver.requiredRunRate).toBeNull();
    expect(rolledOver.previousInnings).toBeNull();
    expect(rolledOver.result).toBeNull();
    expect(rolledOver.isFreeHit).toBe(false);
    expect(rolledOver.status).toBe('LIVE');
    expect(rolledOver.battingTeam.shortName).toBe('CSKX');
  });
});
