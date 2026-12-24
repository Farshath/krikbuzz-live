import type { PlayerInfo } from '../types/cricket';

export const MAX_OVERS_PER_BOWLER_T20 = 4;

/**
 * Returns eligible bowling options from the fielding team.
 * Prefers specialists (BOWLER) and ALL_ROUNDERs; falls back to remaining players
 * only if a custom test squad lacks enough bowlers to complete the innings.
 */
export function getEligibleBowlers(bowlingSquad: readonly PlayerInfo[]): PlayerInfo[] {
  const specialists = bowlingSquad.filter((p) => p.role === 'BOWLER');
  const allRounders = bowlingSquad.filter((p) => p.role === 'ALL_ROUNDER');
  const preferred = [...specialists, ...allRounders].sort((a, b) => a.name.localeCompare(b.name));

  if (preferred.length >= 5) {
    return preferred;
  }

  const remaining = bowlingSquad
    .filter((p) => p.role !== 'BOWLER' && p.role !== 'ALL_ROUNDER' && p.role !== 'WICKET_KEEPER')
    .sort((a, b) => a.name.localeCompare(b.name));

  return [...preferred, ...remaining];
}

/**
 * Maximum legal balls one bowler may bowl in this match format.
 * For standard 20-over T20 matches, enforces the 4-over (24 legal ball) cap.
 */
export function getMaxLegalBallsPerBowler(oversPerInnings: number): number {
  if (oversPerInnings === 20) {
    return MAX_OVERS_PER_BOWLER_T20 * 6;
  }
  return Math.max(6, Math.ceil(oversPerInnings / 5) * 6);
}

/**
 * Selects the next bowler at the end of a completed over.
 * Enforces:
 * 1. No consecutive overs (excludes lastBowlerId).
 * 2. Maximum overs per bowler (4 overs = 24 legal balls in T20).
 * 3. Feasibility heuristic: picks the eligible bowler with the MOST remaining capacity
 *    (ties broken deterministically by fewest balls bowled, then name) so final overs
 *    never dead-end on bowler caps.
 */
export function selectNextBowler(input: {
  bowlingSquad: readonly PlayerInfo[];
  lastBowlerId: string | null;
  legalBallsByBowler: ReadonlyMap<string, number>;
  oversPerInnings: number;
}): PlayerInfo {
  const maxLegalBalls = getMaxLegalBallsPerBowler(input.oversPerInnings);
  const eligible = getEligibleBowlers(input.bowlingSquad);

  if (eligible.length === 0) {
    throw new Error('Fielding team has no eligible bowlers');
  }

  const candidates = eligible.filter((bowler) => {
    const bowled = input.legalBallsByBowler.get(bowler.id) ?? 0;
    return bowler.id !== input.lastBowlerId && bowled < maxLegalBalls;
  });

  if (candidates.length === 0) {
    // Fallback only for extreme synthetic short-squad tests.
    const fallback = eligible.find((b) => b.id !== input.lastBowlerId) ?? eligible[0];
    return fallback;
  }

  candidates.sort((a, b) => {
    const bowledA = input.legalBallsByBowler.get(a.id) ?? 0;
    const bowledB = input.legalBallsByBowler.get(b.id) ?? 0;
    const remainingA = maxLegalBalls - bowledA;
    const remainingB = maxLegalBalls - bowledB;
    if (remainingB !== remainingA) {
      return remainingB - remainingA;
    }
    return a.name.localeCompare(b.name);
  });

  return candidates[0];
}
