import type { ExtraType, WicketType } from '../generated/prisma/client';
import { formatOversFromLegalBalls } from '../utils/cricket';

export { formatOversFromLegalBalls };

/**
 * Rounds a number to 2 decimal places for display/API output without NaN or Infinity.
 */
function roundTwo(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.round(value * 100) / 100;
}

/**
 * Computes completed overs and balls within the current over from integer legalBalls.
 */
export function getOverAndBall(legalBallsBefore: number): {
  completedOvers: number;
  ballsInOver: number;
  overNumber: number;
  ballNumber: number;
} {
  const completedOvers = Math.floor(legalBallsBefore / 6);
  const ballsInOver = legalBallsBefore % 6;
  return {
    completedOvers,
    ballsInOver,
    overNumber: completedOvers,
    ballNumber: ballsInOver + 1,
  };
}

/**
 * Current run rate: (totalRuns * 6) / legalBalls.
 * Returns 0 safely when zero legal deliveries have been bowled.
 */
export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  if (legalBalls <= 0 || totalRuns <= 0) {
    return 0;
  }
  return roundTwo((totalRuns * 6) / legalBalls);
}

/**
 * Required run rate during a chase: (runsRequired * 6) / ballsRemaining.
 * Returns 0 when target is already achieved, and null when not chasing or no balls remain.
 */
export function calculateRequiredRunRate(
  target: number | null,
  totalRuns: number,
  ballsRemaining: number,
): number | null {
  if (target === null) {
    return null;
  }
  const runsRequired = Math.max(0, target - totalRuns);
  if (runsRequired === 0) {
    return 0;
  }
  if (ballsRemaining <= 0) {
    return null;
  }
  return roundTwo((runsRequired * 6) / ballsRemaining);
}

/**
 * Remaining legal deliveries in an innings.
 */
export function calculateBallsRemaining(oversPerInnings: number, legalBalls: number): number {
  return Math.max(0, oversPerInnings * 6 - legalBalls);
}

/**
 * Runs still needed to win during a chase.
 */
export function calculateRunsRequired(target: number | null, totalRuns: number): number | null {
  if (target === null) {
    return null;
  }
  return Math.max(0, target - totalRuns);
}

/**
 * Batter strike rate: (runs / ballsFaced) * 100.
 * Safely returns 0 when ballsFaced is 0.
 */
export function calculateStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0 || runs <= 0) {
    return 0;
  }
  return roundTwo((runs / ballsFaced) * 100);
}

/**
 * Bowler economy rate: (runsConceded * 6) / legalBallsBowled.
 * Safely returns 0 when legalBallsBowled is 0.
 */
export function calculateEconomy(runsConceded: number, legalBallsBowled: number): number {
  if (legalBallsBowled <= 0 || runsConceded <= 0) {
    return 0;
  }
  return roundTwo((runsConceded * 6) / legalBallsBowled);
}

/**
 * Returns runs charged to the bowler for a delivery.
 * Ordinary byes and leg-byes are NOT charged to the bowler.
 * Wides and no-balls charge penalty extras (and any bat runs on a no-ball).
 */
export function getRunsConcededByBowler(
  extraType: ExtraType,
  batterRuns: number,
  extraRuns: number,
): number {
  if (extraType === 'BYE' || extraType === 'LEG_BYE') {
    return 0;
  }
  return batterRuns + extraRuns;
}

/**
 * Returns true if the batter is credited with facing the delivery.
 * Wides do NOT count as balls faced; no-balls DO count as balls faced.
 */
export function countsAsBallFaced(extraType: ExtraType): boolean {
  return extraType !== 'WIDE';
}

/**
 * Returns true if the wicket is credited to the bowler.
 * Run-outs are NOT credited to the bowler.
 */
export function isBowlerWicket(isWicket: boolean, wicketType: WicketType | null): boolean {
  if (!isWicket || !wicketType) {
    return false;
  }
  return wicketType !== 'RUN_OUT' && wicketType !== 'RETIRED_OUT' && wicketType !== 'TIMED_OUT';
}
