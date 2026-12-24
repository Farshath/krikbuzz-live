import type {
  BatterStats,
  BowlerStats,
  DeliveryComputationResult,
  EngineBallHistoryEntry,
  EngineInningsState,
  ExtrasBreakdown,
  GeneratedDelivery,
  PlayerInfo,
  RandomFn,
} from '../types/cricket';
import { sortBattingOrder } from '../types/cricket';
import { selectNextBowler } from './bowlingRotation';
import { generateDelivery } from './deliveryGenerator';
import { evaluateInningsEnd } from './inningsManager';
import {
  calculateEconomy,
  calculateStrikeRate,
  countsAsBallFaced,
  formatOversFromLegalBalls,
  getOverAndBall,
  getRunsConcededByBowler,
  isBowlerWicket,
} from './scoring';
import { resolveNextBatters } from './strikeRotation';

/**
 * Pure simulation step: takes the current innings state and produces the next
 * delivery plus updated player/innings state. Never touches the database or timers.
 */
export function simulateNextDelivery(
  state: EngineInningsState,
  options: {
    rng?: RandomFn;
    deliveryOverride?: GeneratedDelivery;
  } = {},
): DeliveryComputationResult {
  if (state.strikerId === state.nonStrikerId) {
    throw new Error('Striker and non-striker must be different players');
  }

  const battingOrder = sortBattingOrder(state.battingSquad);
  const dismissedIds = new Set<string>();
  const legalBallsByBowler = new Map<string, number>();

  for (const ball of state.history) {
    if (ball.isWicket && ball.dismissedPlayerId) {
      dismissedIds.add(ball.dismissedPlayerId);
    }
    if (ball.isLegal) {
      legalBallsByBowler.set(
        ball.bowlerId,
        (legalBallsByBowler.get(ball.bowlerId) ?? 0) + 1,
      );
    }
  }

  const delivery =
    options.deliveryOverride ??
    generateDelivery({
      rng: options.rng,
      isFreeHit: state.isFreeHit,
    });

  // Validate fundamental invariant: totalRuns === batterRuns + extraRuns.
  if (delivery.totalRuns !== delivery.batterRuns + delivery.extraRuns) {
    throw new Error('Invalid delivery: totalRuns must equal batterRuns + extraRuns');
  }

  const { overNumber, ballNumber } = getOverAndBall(state.legalBalls);
  const nextTotalRuns = state.totalRuns + delivery.totalRuns;
  const nextWickets = state.wickets + (delivery.isWicket ? 1 : 0);
  const nextLegalBalls = state.legalBalls + (delivery.isLegal ? 1 : 0);

  if (delivery.isLegal) {
    legalBallsByBowler.set(
      state.currentBowlerId,
      (legalBallsByBowler.get(state.currentBowlerId) ?? 0) + 1,
    );
  }

  const dismissedPlayerId = delivery.isWicket
    ? delivery.dismissedEnd === 'NON_STRIKER'
      ? state.nonStrikerId
      : state.strikerId
    : null;

  const endCheck = evaluateInningsEnd({
    inningsNumber: state.inningsNumber,
    totalRuns: nextTotalRuns,
    wickets: nextWickets,
    legalBalls: nextLegalBalls,
    oversPerInnings: state.oversPerInnings,
    target: state.target,
  });

  const completedOver = delivery.isLegal && nextLegalBalls > 0 && nextLegalBalls % 6 === 0;

  const { nextStrikerId, nextNonStrikerId } = resolveNextBatters({
    strikerId: state.strikerId,
    nonStrikerId: state.nonStrikerId,
    runningRuns: delivery.runningRuns,
    isWicket: delivery.isWicket,
    dismissedPlayerId,
    battingOrder,
    dismissedIds,
    completedOver: completedOver && !endCheck.ended,
  });

  let nextBowlerId = state.currentBowlerId;
  if (completedOver && !endCheck.ended) {
    nextBowlerId = selectNextBowler({
      bowlingSquad: state.bowlingSquad,
      lastBowlerId: state.currentBowlerId,
      legalBallsByBowler,
      oversPerInnings: state.oversPerInnings,
    }).id;
  }

  // Free-hit state persists across wides/no-balls; a legal delivery clears it.
  // A new no-ball grants a free hit for the next delivery.
  let nextFreeHit = false;
  if (delivery.extraType === 'NO_BALL') {
    nextFreeHit = true;
  } else if (!delivery.isLegal && state.isFreeHit) {
    nextFreeHit = true;
  }

  return {
    delivery,
    overNumber,
    ballNumber,
    strikerId: state.strikerId,
    nonStrikerId: state.nonStrikerId,
    bowlerId: state.currentBowlerId,
    dismissedPlayerId,
    isFreeHitDelivery: state.isFreeHit,
    nextFreeHit: endCheck.ended ? false : nextFreeHit,
    scoreAfter: {
      runs: nextTotalRuns,
      wickets: nextWickets,
      legalBalls: nextLegalBalls,
      overs: formatOversFromLegalBalls(nextLegalBalls),
    },
    nextStrikerId,
    nextNonStrikerId,
    nextBowlerId,
    inningsEnded: endCheck.ended,
    inningsEndReason: endCheck.reason,
  };
}

/**
 * Pure aggregation helper computing batter stats, bowler stats, and extras breakdown
 * strictly from stored ball records of a single innings.
 */
export function computeInningsStatistics(input: {
  battingSquad: readonly PlayerInfo[];
  bowlingSquad: readonly PlayerInfo[];
  history: readonly EngineBallHistoryEntry[];
  strikerId: string | null;
  nonStrikerId: string | null;
  currentBowlerId: string | null;
}): {
  batters: BatterStats[];
  bowlers: BowlerStats[];
  extras: ExtrasBreakdown;
} {
  const battingMap = new Map<string, BatterStats>();
  const bowlingMap = new Map<string, BowlerStats>();
  const playerLookup = new Map<string, PlayerInfo>();

  for (const player of input.battingSquad) {
    playerLookup.set(player.id, player);
  }
  for (const player of input.bowlingSquad) {
    playerLookup.set(player.id, player);
  }

  const extras: ExtrasBreakdown = {
    total: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
  };

  function ensureBatter(playerId: string): BatterStats | null {
    const existing = battingMap.get(playerId);
    if (existing) {
      return existing;
    }
    const info = playerLookup.get(playerId);
    if (!info) {
      return null;
    }
    const stat: BatterStats = {
      playerId: info.id,
      name: info.name,
      role: info.role,
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      isOut: false,
      dismissalType: null,
      isOnStrike: playerId === input.strikerId,
      isNonStriker: playerId === input.nonStrikerId,
    };
    battingMap.set(playerId, stat);
    return stat;
  }

  function ensureBowler(playerId: string): BowlerStats | null {
    const existing = bowlingMap.get(playerId);
    if (existing) {
      return existing;
    }
    const info = playerLookup.get(playerId);
    if (!info) {
      return null;
    }
    const stat: BowlerStats = {
      playerId: info.id,
      name: info.name,
      role: info.role,
      legalBalls: 0,
      overs: '0.0',
      runsConceded: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
      economy: 0,
      isCurrent: playerId === input.currentBowlerId,
    };
    bowlingMap.set(playerId, stat);
    return stat;
  }

  // Ensure active batters and bowler appear even before their first delivery.
  if (input.strikerId) ensureBatter(input.strikerId);
  if (input.nonStrikerId) ensureBatter(input.nonStrikerId);
  if (input.currentBowlerId) ensureBowler(input.currentBowlerId);

  for (const ball of input.history) {
    const striker = ensureBatter(ball.strikerId);
    ensureBatter(ball.nonStrikerId);
    const bowler = ensureBowler(ball.bowlerId);

    if (striker) {
      striker.runs += ball.batterRuns;
      if (countsAsBallFaced(ball.extraType)) {
        striker.ballsFaced += 1;
      }
      if (ball.batterRuns === 4) {
        striker.fours += 1;
      } else if (ball.batterRuns === 6) {
        striker.sixes += 1;
      }
    }

    if (ball.isWicket && ball.dismissedPlayerId) {
      const dismissed = ensureBatter(ball.dismissedPlayerId);
      if (dismissed) {
        dismissed.isOut = true;
        dismissed.dismissalType = ball.wicketType;
      }
    }

    if (bowler) {
      if (ball.isLegal) {
        bowler.legalBalls += 1;
      }
      bowler.runsConceded += getRunsConcededByBowler(
        ball.extraType,
        ball.batterRuns,
        ball.extraRuns,
      );
      if (isBowlerWicket(ball.isWicket, ball.wicketType)) {
        bowler.wickets += 1;
      }
      if (ball.extraType === 'WIDE') {
        bowler.wides += ball.extraRuns;
      } else if (ball.extraType === 'NO_BALL') {
        bowler.noBalls += ball.extraRuns;
      }
    }

    extras.total += ball.extraRuns;
    if (ball.extraType === 'WIDE') extras.wides += ball.extraRuns;
    else if (ball.extraType === 'NO_BALL') extras.noBalls += ball.extraRuns;
    else if (ball.extraType === 'BYE') extras.byes += ball.extraRuns;
    else if (ball.extraType === 'LEG_BYE') extras.legByes += ball.extraRuns;
  }

  const batters = [...battingMap.values()].map((stat) => ({
    ...stat,
    strikeRate: calculateStrikeRate(stat.runs, stat.ballsFaced),
    isOnStrike: stat.playerId === input.strikerId && !stat.isOut,
    isNonStriker: stat.playerId === input.nonStrikerId && !stat.isOut,
  }));

  const bowlers = [...bowlingMap.values()].map((stat) => ({
    ...stat,
    overs: formatOversFromLegalBalls(stat.legalBalls),
    economy: calculateEconomy(stat.runsConceded, stat.legalBalls),
    isCurrent: stat.playerId === input.currentBowlerId,
  }));

  return { batters, bowlers, extras };
}
