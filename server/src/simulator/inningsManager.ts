import type { MatchLifecycleOutcome } from '../types/cricket';

export const MAX_WICKETS = 10;

export function evaluateInningsEnd(input: {
  inningsNumber: 1 | 2;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  oversPerInnings: number;
  target: number | null;
}): { ended: boolean; reason: 'ALL_OUT' | 'OVERS_COMPLETE' | 'TARGET_REACHED' | null } {
  const maxLegalBalls = input.oversPerInnings * 6;

  // Successful chase ends immediately, even if the winning run comes from an extra.
  if (input.inningsNumber === 2 && input.target !== null && input.totalRuns >= input.target) {
    return { ended: true, reason: 'TARGET_REACHED' };
  }

  if (input.wickets >= MAX_WICKETS) {
    return { ended: true, reason: 'ALL_OUT' };
  }

  if (input.legalBalls >= maxLegalBalls) {
    return { ended: true, reason: 'OVERS_COMPLETE' };
  }

  return { ended: false, reason: null };
}

/**
 * Resolves the transition after an innings ends.
 * Tie handling is simplified for Phase 4 (no super over).
 */
export function resolveMatchLifecycle(input: {
  inningsNumber: 1 | 2;
  inningsEnded: boolean;
  battingTeamId: string;
  battingTeamName: string;
  bowlingTeamId: string;
  bowlingTeamName: string;
  totalRuns: number;
  wickets: number;
  target: number | null;
}): MatchLifecycleOutcome {
  if (!input.inningsEnded) {
    return { kind: 'IN_PROGRESS' };
  }

  if (input.inningsNumber === 1) {
    return { kind: 'INNINGS_BREAK', target: input.totalRuns + 1 };
  }

  // Second innings finished: compare against target (firstInningsRuns + 1).
  if (input.target === null) {
    return {
      kind: 'MATCH_COMPLETE',
      result: 'Match completed',
      winnerTeamId: null,
    };
  }

  const firstInningsRuns = input.target - 1;

  if (input.totalRuns >= input.target) {
    const wicketsRemaining = Math.max(0, MAX_WICKETS - input.wickets);
    const label = wicketsRemaining === 1 ? 'wicket' : 'wickets';
    return {
      kind: 'MATCH_COMPLETE',
      result: `${input.battingTeamName} won by ${wicketsRemaining} ${label}`,
      winnerTeamId: input.battingTeamId,
    };
  }

  if (input.totalRuns === firstInningsRuns) {
    return {
      kind: 'MATCH_COMPLETE',
      result: 'Match tied',
      winnerTeamId: null,
    };
  }

  const runMargin = firstInningsRuns - input.totalRuns;
  const label = runMargin === 1 ? 'run' : 'runs';
  return {
    kind: 'MATCH_COMPLETE',
    result: `${input.bowlingTeamName} won by ${runMargin} ${label}`,
    winnerTeamId: input.bowlingTeamId,
  };
}
