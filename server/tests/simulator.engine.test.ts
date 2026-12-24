import { describe, expect, it, vi } from 'vitest';
import {
  getMaxLegalBallsPerBowler,
  selectNextBowler,
} from '../src/simulator/bowlingRotation';
import {
  computeInningsStatistics,
  simulateNextDelivery,
} from '../src/simulator/cricketEngine';
import { generateDelivery } from '../src/simulator/deliveryGenerator';
import { evaluateInningsEnd, resolveMatchLifecycle } from '../src/simulator/inningsManager';
import { MatchEventPublisher } from '../src/simulator/matchEvents';
import {
  calculateBallsRemaining,
  calculateEconomy,
  calculateRequiredRunRate,
  calculateRunRate,
  calculateStrikeRate,
  formatOversFromLegalBalls,
  getRunsConcededByBowler,
  isBowlerWicket,
} from '../src/simulator/scoring';
import { SimulatorScheduler } from '../src/simulator/simulatorScheduler';
import { resolveNextBatters } from '../src/simulator/strikeRotation';
import type {
  EngineBallHistoryEntry,
  EngineInningsState,
  GeneratedDelivery,
  PlayerInfo,
} from '../src/types/cricket';
import { sortBattingOrder } from '../src/types/cricket';

function makeSquad(teamId: string, prefix: string): PlayerInfo[] {
  return [
    { id: `${prefix}_1`, name: `${prefix} Batter A`, teamId, role: 'BATTER', battingStyle: 'RHB', bowlingStyle: 'None' },
    { id: `${prefix}_2`, name: `${prefix} Batter B`, teamId, role: 'BATTER', battingStyle: 'LHB', bowlingStyle: 'None' },
    { id: `${prefix}_3`, name: `${prefix} Batter C`, teamId, role: 'BATTER', battingStyle: 'RHB', bowlingStyle: 'None' },
    { id: `${prefix}_4`, name: `${prefix} Keeper`, teamId, role: 'WICKET_KEEPER', battingStyle: 'RHB', bowlingStyle: 'None' },
    { id: `${prefix}_5`, name: `${prefix} AllRound A`, teamId, role: 'ALL_ROUNDER', battingStyle: 'RHB', bowlingStyle: 'RMF' },
    { id: `${prefix}_6`, name: `${prefix} AllRound B`, teamId, role: 'ALL_ROUNDER', battingStyle: 'LHB', bowlingStyle: 'SLA' },
    { id: `${prefix}_7`, name: `${prefix} AllRound C`, teamId, role: 'ALL_ROUNDER', battingStyle: 'RHB', bowlingStyle: 'LB' },
    { id: `${prefix}_8`, name: `${prefix} Bowler A`, teamId, role: 'BOWLER', battingStyle: 'RHB', bowlingStyle: 'RF' },
    { id: `${prefix}_9`, name: `${prefix} Bowler B`, teamId, role: 'BOWLER', battingStyle: 'LHB', bowlingStyle: 'LF' },
    { id: `${prefix}_10`, name: `${prefix} Bowler C`, teamId, role: 'BOWLER', battingStyle: 'RHB', bowlingStyle: 'OB' },
    { id: `${prefix}_11`, name: `${prefix} Bowler D`, teamId, role: 'BOWLER', battingStyle: 'RHB', bowlingStyle: 'RFM' },
  ];
}

function makeFixedDelivery(overrides: Partial<GeneratedDelivery>): GeneratedDelivery {
  return {
    outcome: 'DOT',
    batterRuns: 0,
    extraRuns: 0,
    extraType: 'NONE',
    totalRuns: 0,
    runningRuns: 0,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedEnd: null,
    ...overrides,
  };
}

function makeBaseState(battingSquad: PlayerInfo[], bowlingSquad: PlayerInfo[]): EngineInningsState {
  const order = sortBattingOrder(battingSquad);
  return {
    inningsId: 'inn_1',
    inningsNumber: 1,
    battingTeamId: 'team_a',
    bowlingTeamId: 'team_b',
    battingSquad,
    bowlingSquad,
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    target: null,
    oversPerInnings: 20,
    strikerId: order[0].id,
    nonStrikerId: order[1].id,
    currentBowlerId: bowlingSquad[7].id,
    isFreeHit: false,
    history: [],
  };
}

describe('Cricket Scoring Engine', () => {
  it('formats overs accurately from integer legalBalls without decimal drift', () => {
    expect(formatOversFromLegalBalls(0)).toBe('0.0');
    expect(formatOversFromLegalBalls(5)).toBe('0.5');
    expect(formatOversFromLegalBalls(6)).toBe('1.0');
    expect(formatOversFromLegalBalls(11)).toBe('1.5');
    expect(formatOversFromLegalBalls(12)).toBe('2.0');
    expect(formatOversFromLegalBalls(120)).toBe('20.0');
  });

  it('calculates current run rate, required run rate, strike rate, and economy safely', () => {
    expect(calculateRunRate(0, 0)).toBe(0);
    expect(calculateRunRate(45, 30)).toBe(9);
    expect(calculateRunRate(50, 27)).toBe(11.11);

    expect(calculateRequiredRunRate(null, 50, 60)).toBeNull();
    expect(calculateRequiredRunRate(150, 150, 12)).toBe(0);
    expect(calculateRequiredRunRate(150, 140, 0)).toBeNull();
    expect(calculateRequiredRunRate(150, 120, 24)).toBe(7.5);
    expect(calculateBallsRemaining(20, 24)).toBe(96);

    expect(calculateStrikeRate(0, 0)).toBe(0);
    expect(calculateStrikeRate(30, 20)).toBe(150);

    expect(calculateEconomy(0, 0)).toBe(0);
    expect(calculateEconomy(24, 18)).toBe(8);
  });

  it('supports all 11 delivery outcomes deterministically with injectable RNG', () => {
    const rolls = [0.1, 0.4, 0.65, 0.715, 0.78, 0.85, 0.91, 0.95, 0.97, 0.985, 0.995];
    const outcomes = rolls.map((value) => generateDelivery({ rng: () => value }).outcome);

    expect(outcomes).toEqual([
      'DOT',
      'SINGLE',
      'DOUBLE',
      'TRIPLE',
      'FOUR',
      'SIX',
      'WICKET',
      'WIDE',
      'NO_BALL',
      'BYE',
      'LEG_BYE',
    ]);
  });

  it('enforces legal ball, extra attribution, and run-out bowler attribution rules', () => {
    const teamA = makeSquad('team_a', 'A');
    const teamB = makeSquad('team_b', 'B');
    const state = makeBaseState(teamA, teamB);

    const wide = simulateNextDelivery(state, {
      deliveryOverride: makeFixedDelivery({
        outcome: 'WIDE',
        extraRuns: 1,
        extraType: 'WIDE',
        totalRuns: 1,
        isLegal: false,
      }),
    });
    expect(wide.scoreAfter.legalBalls).toBe(0);
    expect(wide.scoreAfter.runs).toBe(1);

    const noBallWithFour = simulateNextDelivery(state, {
      deliveryOverride: makeFixedDelivery({
        outcome: 'NO_BALL',
        batterRuns: 4,
        extraRuns: 1,
        extraType: 'NO_BALL',
        totalRuns: 5,
        isLegal: false,
      }),
    });
    expect(noBallWithFour.scoreAfter.legalBalls).toBe(0);
    expect(noBallWithFour.nextFreeHit).toBe(true);
    expect(noBallWithFour.scoreAfter.runs).toBe(5);

    const bye = simulateNextDelivery(state, {
      deliveryOverride: makeFixedDelivery({
        outcome: 'BYE',
        extraRuns: 2,
        extraType: 'BYE',
        totalRuns: 2,
        runningRuns: 2,
        isLegal: true,
      }),
    });
    expect(bye.scoreAfter.legalBalls).toBe(1);
    expect(getRunsConcededByBowler('BYE', 0, 2)).toBe(0);
    expect(getRunsConcededByBowler('LEG_BYE', 0, 1)).toBe(0);
    expect(getRunsConcededByBowler('NO_BALL', 4, 1)).toBe(5);
    expect(isBowlerWicket(true, 'RUN_OUT')).toBe(false);
    expect(isBowlerWicket(true, 'BOWLED')).toBe(true);
  });

  it('restricts free-hit dismissals to RUN_OUT only', () => {
    const wicket = generateDelivery({
      isFreeHit: true,
      rng: () => 0.91,
    });
    expect(wicket.isWicket).toBe(true);
    expect(wicket.wicketType).toBe('RUN_OUT');
  });
});

describe('Strike Rotation & Batter Management', () => {
  const teamA = makeSquad('team_a', 'A');
  const order = sortBattingOrder(teamA);

  it('rotates on odd runs, preserves on even runs, and handles end-of-over + combined cases', () => {
    const s1 = order[0].id;
    const ns1 = order[1].id;

    // Odd run mid-over -> swap
    expect(
      resolveNextBatters({
        strikerId: s1,
        nonStrikerId: ns1,
        runningRuns: 1,
        isWicket: false,
        dismissedPlayerId: null,
        battingOrder: order,
        dismissedIds: new Set(),
        completedOver: false,
      }),
    ).toEqual({ nextStrikerId: ns1, nextNonStrikerId: s1 });

    // Even run mid-over -> preserve
    expect(
      resolveNextBatters({
        strikerId: s1,
        nonStrikerId: ns1,
        runningRuns: 2,
        isWicket: false,
        dismissedPlayerId: null,
        battingOrder: order,
        dismissedIds: new Set(),
        completedOver: false,
      }),
    ).toEqual({ nextStrikerId: s1, nextNonStrikerId: ns1 });

    // Dot ball at end of over -> swap
    expect(
      resolveNextBatters({
        strikerId: s1,
        nonStrikerId: ns1,
        runningRuns: 0,
        isWicket: false,
        dismissedPlayerId: null,
        battingOrder: order,
        dismissedIds: new Set(),
        completedOver: true,
      }),
    ).toEqual({ nextStrikerId: ns1, nextNonStrikerId: s1 });

    // Odd run on final ball of over -> double swap (original striker keeps strike!)
    expect(
      resolveNextBatters({
        strikerId: s1,
        nonStrikerId: ns1,
        runningRuns: 1,
        isWicket: false,
        dismissedPlayerId: null,
        battingOrder: order,
        dismissedIds: new Set(),
        completedOver: true,
      }),
    ).toEqual({ nextStrikerId: s1, nextNonStrikerId: ns1 });

    // Wide penalty run -> no physical running runs -> no swap
    expect(
      resolveNextBatters({
        strikerId: s1,
        nonStrikerId: ns1,
        runningRuns: 0,
        isWicket: false,
        dismissedPlayerId: null,
        battingOrder: order,
        dismissedIds: new Set(),
        completedOver: false,
      }),
    ).toEqual({ nextStrikerId: s1, nextNonStrikerId: ns1 });
  });

  it('replaces dismissed batters cleanly and never repeats a dismissed player', () => {
    const res = resolveNextBatters({
      strikerId: order[0].id,
      nonStrikerId: order[1].id,
      runningRuns: 0,
      isWicket: true,
      dismissedPlayerId: order[0].id,
      battingOrder: order,
      dismissedIds: new Set(),
      completedOver: false,
    });

    expect(res.nextStrikerId).toBe(order[2].id);
    expect(res.nextNonStrikerId).toBe(order[1].id);
    expect(res.nextStrikerId).not.toBe(res.nextNonStrikerId);
  });

  it('computes batter/bowler statistics accurately excluding wides from ballsFaced and run-outs from bowler wickets', () => {
    const teamB = makeSquad('team_b', 'B');
    const history: EngineBallHistoryEntry[] = [
      {
        strikerId: order[0].id,
        nonStrikerId: order[1].id,
        bowlerId: teamB[7].id,
        batterRuns: 4,
        extraRuns: 0,
        extraType: 'NONE',
        totalRuns: 4,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        dismissedPlayerId: null,
        overNumber: 0,
      },
      {
        strikerId: order[0].id,
        nonStrikerId: order[1].id,
        bowlerId: teamB[7].id,
        batterRuns: 0,
        extraRuns: 1,
        extraType: 'WIDE',
        totalRuns: 1,
        isLegal: false,
        isWicket: false,
        wicketType: null,
        dismissedPlayerId: null,
        overNumber: 0,
      },
      {
        strikerId: order[0].id,
        nonStrikerId: order[1].id,
        bowlerId: teamB[7].id,
        batterRuns: 0,
        extraRuns: 0,
        extraType: 'NONE',
        totalRuns: 0,
        isLegal: true,
        isWicket: true,
        wicketType: 'RUN_OUT',
        dismissedPlayerId: order[0].id,
        overNumber: 0,
      },
    ];

    const stats = computeInningsStatistics({
      battingSquad: teamA,
      bowlingSquad: teamB,
      history,
      strikerId: order[2].id,
      nonStrikerId: order[1].id,
      currentBowlerId: teamB[7].id,
    });

    const opener = stats.batters.find((b) => b.playerId === order[0].id)!;
    expect(opener.runs).toBe(4);
    expect(opener.ballsFaced).toBe(2); // wide excluded!
    expect(opener.fours).toBe(1);
    expect(opener.isOut).toBe(true);
    expect(opener.dismissalType).toBe('RUN_OUT');

    const bowler = stats.bowlers.find((b) => b.playerId === teamB[7].id)!;
    expect(bowler.legalBalls).toBe(2);
    expect(bowler.runsConceded).toBe(5);
    expect(bowler.wides).toBe(1);
    expect(bowler.wickets).toBe(0); // run-out not credited to bowler!
    expect(stats.extras.wides).toBe(1);
    expect(stats.extras.total).toBe(1);
  });
});

describe('Bowling Rotation & Full Innings Lifecycle', () => {
  it('completes a full 120-ball T20 innings with no consecutive overs and max 4 overs per bowler', () => {
    const teamA = makeSquad('team_a', 'A');
    const teamB = makeSquad('team_b', 'B');
    const maxBallsPerBowler = getMaxLegalBallsPerBowler(20);
    expect(maxBallsPerBowler).toBe(24);

    let lastBowlerId: string | null = null;
    const bowled = new Map<string, number>();

    for (let over = 0; over < 20; over++) {
      const next = selectNextBowler({
        bowlingSquad: teamB,
        lastBowlerId,
        legalBallsByBowler: bowled,
        oversPerInnings: 20,
      });

      expect(next.id).not.toBe(lastBowlerId);
      const updated = (bowled.get(next.id) ?? 0) + 6;
      expect(updated).toBeLessThanOrEqual(24);
      bowled.set(next.id, updated);
      lastBowlerId = next.id;
    }

    expect(teamA).toHaveLength(11);
    const totalBalls = [...bowled.values()].reduce((sum, n) => sum + n, 0);
    expect(totalBalls).toBe(120);
  });

  it('handles all-out, overs complete, chase by runs/wickets, chase by extra, and ties', () => {
    expect(
      evaluateInningsEnd({
        inningsNumber: 1,
        totalRuns: 120,
        wickets: 10,
        legalBalls: 98,
        oversPerInnings: 20,
        target: null,
      }),
    ).toEqual({ ended: true, reason: 'ALL_OUT' });

    expect(
      evaluateInningsEnd({
        inningsNumber: 1,
        totalRuns: 175,
        wickets: 4,
        legalBalls: 120,
        oversPerInnings: 20,
        target: null,
      }),
    ).toEqual({ ended: true, reason: 'OVERS_COMPLETE' });

    // Chase completed via wide extra (legalBalls did not advance!)
    expect(
      evaluateInningsEnd({
        inningsNumber: 2,
        totalRuns: 176,
        wickets: 3,
        legalBalls: 112,
        oversPerInnings: 20,
        target: 176,
      }),
    ).toEqual({ ended: true, reason: 'TARGET_REACHED' });

    expect(
      resolveMatchLifecycle({
        inningsNumber: 1,
        inningsEnded: true,
        battingTeamId: 'a',
        battingTeamName: 'Chennai Strikers',
        bowlingTeamId: 'b',
        bowlingTeamName: 'Mumbai Titans',
        totalRuns: 150,
        wickets: 5,
        target: null,
      }),
    ).toEqual({ kind: 'INNINGS_BREAK', target: 151 });

    expect(
      resolveMatchLifecycle({
        inningsNumber: 2,
        inningsEnded: true,
        battingTeamId: 'b',
        battingTeamName: 'Mumbai Titans',
        bowlingTeamId: 'a',
        bowlingTeamName: 'Chennai Strikers',
        totalRuns: 151,
        wickets: 4,
        target: 151,
      }),
    ).toEqual({
      kind: 'MATCH_COMPLETE',
      result: 'Mumbai Titans won by 6 wickets',
      winnerTeamId: 'b',
    });

    expect(
      resolveMatchLifecycle({
        inningsNumber: 2,
        inningsEnded: true,
        battingTeamId: 'b',
        battingTeamName: 'Mumbai Titans',
        bowlingTeamId: 'a',
        bowlingTeamName: 'Chennai Strikers',
        totalRuns: 140,
        wickets: 10,
        target: 151,
      }),
    ).toEqual({
      kind: 'MATCH_COMPLETE',
      result: 'Chennai Strikers won by 10 runs',
      winnerTeamId: 'a',
    });

    expect(
      resolveMatchLifecycle({
        inningsNumber: 2,
        inningsEnded: true,
        battingTeamId: 'b',
        battingTeamName: 'Mumbai Titans',
        bowlingTeamId: 'a',
        bowlingTeamName: 'Chennai Strikers',
        totalRuns: 150,
        wickets: 10,
        target: 151,
      }),
    ).toEqual({
      kind: 'MATCH_COMPLETE',
      result: 'Match tied',
      winnerTeamId: null,
    });
  });

  it('publishes typed post-commit domain events and guards scheduler against duplicate timers', async () => {
    const publisher = new MatchEventPublisher();
    const seen: string[] = [];
    const unsubscribe = publisher.subscribe((event) => {
      seen.push(event.type);
    });

    publisher.publish({
      type: 'match_start',
      matchId: 'demo',
      cycleNumber: 1,
      innings: 1,
      timestamp: new Date().toISOString(),
    });
    publisher.publish({
      type: 'ball',
      seq: 1,
      matchId: 'demo',
      cycleNumber: 1,
      innings: 1,
      over: 0,
      ball: 1,
      batter: 'A',
      nonStriker: 'B',
      bowler: 'C',
      batterRuns: 1,
      extraRuns: 0,
      totalRuns: 1,
      extraType: 'NONE',
      isLegal: true,
      isFreeHit: false,
      isWicket: false,
      wicketType: null,
      dismissedPlayer: null,
      scoreAfter: { runs: 1, wickets: 0, legalBalls: 1, overs: '0.1' },
      timestamp: new Date().toISOString(),
    });
    unsubscribe();
    expect(seen).toEqual(['match_start', 'ball']);

    // Verify duplicate start() calls do not register duplicate timers.
    const setTimerSpy = vi.fn(() => 1 as unknown as ReturnType<typeof setTimeout>);
    const clearTimerSpy = vi.fn();
    const scheduler = new SimulatorScheduler({
      matchId: 'demo',
      intervalMs: 2500,
      tick: async () => {},
      setTimer: setTimerSpy,
      clearTimer: clearTimerSpy,
    });

    scheduler.start(0);
    scheduler.start(0);
    expect(setTimerSpy).toHaveBeenCalledTimes(1);
    scheduler.stop();
    expect(clearTimerSpy).toHaveBeenCalledTimes(1);
  });

  it('subtracts processing duration and clamps slow overruns to a safe 250ms floor', async () => {
    const scheduledDelays: number[] = [];
    let fakeClock = 0;
    const timers: Array<() => void> = [];

    const scheduler = new SimulatorScheduler({
      matchId: 'demo',
      intervalMs: 2000,
      now: () => fakeClock,
      setTimer: (fn, ms) => {
        scheduledDelays.push(ms);
        timers.push(fn);
        return scheduledDelays.length as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: () => {},
      tick: async () => {
        // First tick takes 600ms (normal); second tick takes 2600ms (slow DB overrun).
        fakeClock += scheduledDelays.length === 1 ? 600 : 2600;
      },
    });

    scheduler.start(0);
    // Run tick 1 (duration 600ms -> next delay should be 1400ms, NOT 2000ms).
    timers.shift()!();
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduledDelays[1]).toBe(1400);

    // Run tick 2 (duration 2600ms -> next delay should be 250ms cooperative floor, NOT 0ms or 1000ms).
    timers.shift()!();
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduledDelays[2]).toBe(250);

    scheduler.stop();
  });
});
