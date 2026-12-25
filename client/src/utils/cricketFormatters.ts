import type { BallEvent, FullInningsScorecard } from '../types/match';

export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function formatRunRate(totalRuns: number, legalBalls: number): number {
  if (legalBalls <= 0 || totalRuns <= 0) {
    return 0;
  }
  return Math.round(((totalRuns * 6) / legalBalls) * 100) / 100;
}

export function formatRequiredRunRate(
  target: number | null,
  totalRuns: number,
  ballsRemaining: number,
): number | null {
  if (target === null) {
    return null;
  }
  const needed = Math.max(0, target - totalRuns);
  if (needed === 0) {
    return 0;
  }
  if (ballsRemaining <= 0) {
    return null;
  }
  return Math.round(((needed * 6) / ballsRemaining) * 100) / 100;
}

export function formatStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0 || runs <= 0) {
    return 0;
  }
  return Math.round(((runs * 100) / ballsFaced) * 100) / 100;
}

export function formatEconomy(runsConceded: number, legalBalls: number): number {
  if (legalBalls <= 0 || runsConceded <= 0) {
    return 0;
  }
  return Math.round(((runsConceded * 6) / legalBalls) * 100) / 100;
}

export function formatDismissalLabel(wicketType: string | null): string {
  switch (wicketType) {
    case 'BOWLED':
      return 'Bowled';
    case 'CAUGHT':
      return 'Caught';
    case 'LBW':
      return 'LBW';
    case 'RUN_OUT':
      return 'Run out';
    case 'STUMPED':
      return 'Stumped';
    case 'HIT_WICKET':
      return 'Hit wicket';
    default:
      return wicketType ? wicketType.replace(/_/g, ' ') : 'Out';
  }
}

export function formatRoleLabel(role: string): string {
  switch (role) {
    case 'BATTER':
      return 'Batter';
    case 'BOWLER':
      return 'Bowler';
    case 'ALL_ROUNDER':
      return 'All-rounder';
    case 'WICKET_KEEPER':
      return 'Wicketkeeper';
    default:
      return role;
  }
}

export function getBallChip(ball: BallEvent): {
  label: string;
  ariaLabel: string;
  toneClass: string;
} {
  if (ball.isWicket) {
    const label = ball.totalRuns > 0 ? `W+${ball.totalRuns}` : 'W';
    return {
      label,
      ariaLabel: `Wicket (${formatDismissalLabel(ball.wicketType)})${ball.totalRuns > 0 ? `, ${ball.totalRuns} run` : ''}`,
      toneClass: 'border-outcome-wicket/50 bg-outcome-wicket/20 text-rose-200',
    };
  }
  if (ball.extraType === 'WIDE') {
    return {
      label: ball.extraRuns > 1 ? `WD+${ball.extraRuns}` : 'WD',
      ariaLabel: `Wide, ${ball.totalRuns} extra ${ball.totalRuns === 1 ? 'run' : 'runs'}`,
      toneClass: 'border-outcome-extra/50 bg-outcome-extra/15 text-amber-200',
    };
  }
  if (ball.extraType === 'NO_BALL') {
    const suffix = ball.batterRuns > 0 ? `+${ball.batterRuns}` : '';
    return {
      label: `NB${suffix}`,
      ariaLabel: `No ball, ${ball.totalRuns} total ${ball.totalRuns === 1 ? 'run' : 'runs'}, free hit next`,
      toneClass: 'border-outcome-extra/50 bg-outcome-extra/15 text-amber-200',
    };
  }
  if (ball.extraType === 'BYE') {
    return {
      label: `B${ball.extraRuns}`,
      ariaLabel: `${ball.extraRuns} bye ${ball.extraRuns === 1 ? 'run' : 'runs'}`,
      toneClass: 'border-slate-600/80 bg-slate-800/80 text-amber-200',
    };
  }
  if (ball.extraType === 'LEG_BYE') {
    return {
      label: `LB${ball.extraRuns}`,
      ariaLabel: `${ball.extraRuns} leg bye ${ball.extraRuns === 1 ? 'run' : 'runs'}`,
      toneClass: 'border-slate-600/80 bg-slate-800/80 text-amber-200',
    };
  }
  if (ball.batterRuns === 4) {
    return {
      label: '4',
      ariaLabel: 'Four runs',
      toneClass: 'border-outcome-four/50 bg-outcome-four/20 text-sky-200',
    };
  }
  if (ball.batterRuns === 6) {
    return {
      label: '6',
      ariaLabel: 'Six runs',
      toneClass: 'border-outcome-six/50 bg-outcome-six/20 text-violet-200',
    };
  }
  if (ball.totalRuns === 0) {
    return {
      label: '0',
      ariaLabel: 'Dot ball, no run',
      toneClass: 'border-border-subtle bg-navy-850 text-slate-400',
    };
  }
  return {
    label: String(ball.totalRuns),
    ariaLabel: `${ball.totalRuns} ${ball.totalRuns === 1 ? 'run' : 'runs'}`,
    toneClass: 'border-slate-600/70 bg-navy-800 text-slate-100',
  };
}

/**
 * Generates a factual delivery summary strictly from stored database fields.
 * Never invents shot direction, fielding positions, or AI commentary text.
 */
export function buildFactualDeliveryText(ball: BallEvent): string {
  const prefix = `${ball.bowler} to ${ball.batter}`;

  if (ball.isWicket) {
    const outName = ball.dismissedPlayer ?? ball.batter;
    const runsNote = ball.totalRuns > 0 ? ` (${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'})` : '';
    return `${prefix}, OUT! ${outName} — ${formatDismissalLabel(ball.wicketType)}${runsNote}.`;
  }
  if (ball.extraType === 'WIDE') {
    return `${prefix}, wide ball (${ball.extraRuns} extra).`;
  }
  if (ball.extraType === 'NO_BALL') {
    const batNote = ball.batterRuns > 0 ? ` + ${ball.batterRuns} off the bat` : '';
    return `${prefix}, no ball (${ball.extraRuns} extra${batNote}). Free hit next.`;
  }
  if (ball.extraType === 'BYE') {
    return `${prefix}, ${ball.extraRuns} bye${ball.extraRuns === 1 ? '' : 's'}.`;
  }
  if (ball.extraType === 'LEG_BYE') {
    return `${prefix}, ${ball.extraRuns} leg bye${ball.extraRuns === 1 ? '' : 's'}.`;
  }
  if (ball.batterRuns === 4) {
    return `${prefix}, FOUR.`;
  }
  if (ball.batterRuns === 6) {
    return `${prefix}, SIX.`;
  }
  if (ball.totalRuns === 0) {
    return `${prefix}, no run.`;
  }
  return `${prefix}, ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}.`;
}

export function buildMatchSituationText(input: {
  status: 'SCHEDULED' | 'LIVE' | 'INNINGS_BREAK' | 'COMPLETED';
  inningsNumber: number;
  battingTeamName: string;
  totalRuns: number;
  legalBalls: number;
  oversPerInnings: number;
  target: number | null;
  result: string | null;
}): string {
  if (input.status === 'COMPLETED' && input.result) {
    return input.result;
  }
  if (input.status === 'SCHEDULED') {
    return 'Match is scheduled to begin shortly.';
  }
  if (input.status === 'INNINGS_BREAK') {
    return input.target
      ? `${input.battingTeamName} require ${input.target} ${input.target === 1 ? 'run' : 'runs'} to win.`
      : 'Innings break.';
  }
  if (input.inningsNumber === 2 && input.target !== null) {
    const runsNeeded = Math.max(0, input.target - input.totalRuns);
    const ballsRemaining = Math.max(0, input.oversPerInnings * 6 - input.legalBalls);
    if (runsNeeded === 0) {
      return `${input.battingTeamName} reached the target.`;
    }
    return `${input.battingTeamName} need ${runsNeeded} ${runsNeeded === 1 ? 'run' : 'runs'} from ${ballsRemaining} ${ballsRemaining === 1 ? 'ball' : 'balls'}.`;
  }
  if (input.legalBalls === 0 && input.totalRuns === 0) {
    return `${input.battingTeamName} are ready to open the innings.`;
  }
  return `First innings in progress — ${input.battingTeamName} batting.`;
}

/**
 * Extracts all deliveries belonging to the current active over (including wides & no-balls).
 */
export function extractCurrentOverBalls(
  balls: BallEvent[],
  currentLegalBalls: number,
  currentInnings: number,
  currentCycle: number,
): { overNumber: number; balls: BallEvent[]; overRuns: number; legalCount: number } {
  const inningsBalls = balls.filter(
    (ball) => ball.cycleNumber === currentCycle && ball.innings === currentInnings,
  );
  const completedOvers = Math.floor(Math.max(0, currentLegalBalls) / 6);
  const currentBallsInOver = Math.max(0, currentLegalBalls) % 6;

  // When an over just completed (balls === 0 and >0 overs bowled) and no ball of the next over exists yet,
  // display the just-completed over cleanly so the strip isn't suddenly blank mid-transition.
  const hasNextOverBall = inningsBalls.some((b) => b.over === completedOvers);
  const displayOver =
    currentBallsInOver === 0 && completedOvers > 0 && !hasNextOverBall
      ? completedOvers - 1
      : completedOvers;

  const overBalls = inningsBalls
    .filter((b) => b.over === displayOver)
    .sort((a, b) => a.seq - b.seq);

  const overRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
  const legalCount = overBalls.filter((b) => b.isLegal).length;

  return { overNumber: displayOver, balls: overBalls, overRuns, legalCount };
}

export function computeRunsPerOver(innings: FullInningsScorecard | undefined): Array<{
  over: number;
  runs: number;
  wickets: number;
  cumulativeRuns: number;
}> {
  if (!innings || innings.balls.length === 0) {
    return [];
  }

  const byOver = new Map<number, { runs: number; wickets: number; maxRuns: number }>();
  for (const ball of innings.balls) {
    const entry = byOver.get(ball.over) ?? { runs: 0, wickets: 0, maxRuns: 0 };
    entry.runs += ball.totalRuns;
    if (ball.isWicket) entry.wickets += 1;
    entry.maxRuns = Math.max(entry.maxRuns, ball.scoreAfter.runs);
    byOver.set(ball.over, entry);
  }

  return [...byOver.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([over, data]) => ({
      over: over + 1,
      runs: data.runs,
      wickets: data.wickets,
      cumulativeRuns: data.maxRuns,
    }));
}

export function computeBoundaryDistribution(innings: FullInningsScorecard | undefined): {
  dots: number;
  singlesTwosThrees: number;
  fours: number;
  sixes: number;
  extras: number;
  wickets: number;
} {
  const result = { dots: 0, singlesTwosThrees: 0, fours: 0, sixes: 0, extras: 0, wickets: 0 };
  if (!innings) return result;

  for (const ball of innings.balls) {
    if (ball.isWicket) {
      result.wickets += 1;
    } else if (ball.extraType !== 'NONE') {
      result.extras += 1;
    } else if (ball.batterRuns === 4) {
      result.fours += 1;
    } else if (ball.batterRuns === 6) {
      result.sixes += 1;
    } else if (ball.batterRuns === 0) {
      result.dots += 1;
    } else {
      result.singlesTwosThrees += 1;
    }
  }
  return result;
}
