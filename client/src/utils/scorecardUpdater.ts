import type {
  BallEvent,
  BatterStat,
  BowlerStat,
  FullInningsScorecard,
  FullScorecard,
} from '../types/match';
import {
  formatEconomy,
  formatOvers,
  formatRunRate,
  formatStrikeRate,
} from './cricketFormatters';

const MAX_ACTIVE_INNINGS_BALLS = 300;

function isBowlerWicket(isWicket: boolean, wicketType: string | null): boolean {
  if (!isWicket || !wicketType) {
    return false;
  }
  return wicketType !== 'RUN_OUT' && wicketType !== 'RETIRED_OUT' && wicketType !== 'TIMED_OUT';
}

function getBowlerRunsConceded(ball: BallEvent): number {
  if (ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE') {
    return 0;
  }
  return ball.batterRuns + ball.extraRuns;
}

function computeMaidensFromBalls(balls: BallEvent[], bowlerName: string): number {
  const byOver = new Map<number, { legalBalls: number; runsConceded: number }>();
  for (const ball of balls) {
    if (ball.bowler !== bowlerName) {
      continue;
    }
    const entry = byOver.get(ball.over) ?? { legalBalls: 0, runsConceded: 0 };
    if (ball.isLegal) {
      entry.legalBalls += 1;
    }
    entry.runsConceded += getBowlerRunsConceded(ball);
    byOver.set(ball.over, entry);
  }
  let maidens = 0;
  for (const over of byOver.values()) {
    if (over.legalBalls === 6 && over.runsConceded === 0) {
      maidens += 1;
    }
  }
  return maidens;
}

function computeNextStrikePair(ball: BallEvent): {
  nextStriker: string | null;
  nextNonStriker: string | null;
} {
  // Determine physical completed runs that swap striker/non-striker.
  let runningRuns = 0;
  if (ball.extraType === 'NONE' || ball.extraType === 'NO_BALL') {
    runningRuns = ball.batterRuns;
  } else if (ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE') {
    runningRuns = ball.extraRuns;
  }
  // Standard wides do not rotate strike in this simulator.

  let striker = ball.batter;
  let nonStriker = ball.nonStriker;

  if (runningRuns % 2 === 1) {
    const tmp = striker;
    striker = nonStriker;
    nonStriker = tmp;
  }

  // End-of-over swap after 6th legal delivery.
  if (ball.isLegal && ball.scoreAfter.legalBalls > 0 && ball.scoreAfter.legalBalls % 6 === 0) {
    const tmp = striker;
    striker = nonStriker;
    nonStriker = tmp;
  }

  if (ball.isWicket && ball.dismissedPlayer) {
    if (striker === ball.dismissedPlayer) {
      return { nextStriker: null, nextNonStriker: nonStriker };
    }
    if (nonStriker === ball.dismissedPlayer) {
      return { nextStriker: striker, nextNonStriker: null };
    }
  }

  return { nextStriker: striker, nextNonStriker: nonStriker };
}

function applyBallToInnings(
  innings: FullInningsScorecard,
  ball: BallEvent,
  oversPerInnings: number,
  battingSquad: Array<{ id: string; name: string; role: string }>,
  bowlingSquad: Array<{ id: string; name: string; role: string }>,
): FullInningsScorecard {
  // Strict deduplication by sequence number.
  if (innings.balls.some((existing) => existing.seq === ball.seq)) {
    return innings;
  }

  const nextBalls = [...innings.balls, ball]
    .sort((a, b) => a.seq - b.seq)
    .slice(-MAX_ACTIVE_INNINGS_BALLS);

  const squadLookup = new Map<string, { id: string; name: string; role: string }>();
  for (const player of battingSquad) {
    squadLookup.set(player.name, player);
  }
  const bowlerLookup = new Map<string, { id: string; name: string; role: string }>();
  for (const player of bowlingSquad) {
    bowlerLookup.set(player.name, player);
  }

  // Extras
  const nextExtras = {
    total: innings.extras.total + ball.extraRuns,
    wides: innings.extras.wides + (ball.extraType === 'WIDE' ? ball.extraRuns : 0),
    noBalls: innings.extras.noBalls + (ball.extraType === 'NO_BALL' ? ball.extraRuns : 0),
    byes: innings.extras.byes + (ball.extraType === 'BYE' ? ball.extraRuns : 0),
    legByes: innings.extras.legByes + (ball.extraType === 'LEG_BYE' ? ball.extraRuns : 0),
  };

  // Batters
  const nextBatters: BatterStat[] = innings.batters.map((b) => ({
    ...b,
    isOnStrike: false,
    isNonStriker: false,
  }));

  const ensureBatter = (name: string): BatterStat => {
    let found = nextBatters.find((b) => b.name === name);
    if (!found) {
      const meta = squadLookup.get(name);
      found = {
        playerId: meta?.id ?? `player-${name}`,
        name,
        role: meta?.role ?? 'BATTER',
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissalType: null,
        isOnStrike: false,
        isNonStriker: false,
      };
      nextBatters.push(found);
    }
    return found;
  };

  const strikerStat = ensureBatter(ball.batter);
  ensureBatter(ball.nonStriker);

  if (ball.extraType !== 'WIDE') {
    strikerStat.ballsFaced += 1;
  }
  strikerStat.runs += ball.batterRuns;
  if (ball.batterRuns === 4) {
    strikerStat.fours += 1;
  } else if (ball.batterRuns === 6) {
    strikerStat.sixes += 1;
  }
  strikerStat.strikeRate = formatStrikeRate(strikerStat.runs, strikerStat.ballsFaced);

  if (ball.isWicket && ball.dismissedPlayer) {
    const outStat = ensureBatter(ball.dismissedPlayer);
    outStat.isOut = true;
    outStat.dismissalType = ball.wicketType;
  }

  const { nextStriker, nextNonStriker } = computeNextStrikePair(ball);
  for (const b of nextBatters) {
    if (!b.isOut) {
      b.isOnStrike = b.name === nextStriker;
      b.isNonStriker = b.name === nextNonStriker;
    }
  }

  // Update didNotBat strictly removing players who have batted.
  const battedNames = new Set(nextBatters.map((b) => b.name));
  const nextDidNotBat = innings.didNotBat.filter((p) => !battedNames.has(p.name));

  // Bowlers
  const nextBowlers: BowlerStat[] = innings.bowlers.map((b) => ({
    ...b,
    isCurrent: false,
  }));

  let bowlerStat = nextBowlers.find((b) => b.name === ball.bowler);
  if (!bowlerStat) {
    const meta = bowlerLookup.get(ball.bowler);
    bowlerStat = {
      playerId: meta?.id ?? `bowler-${ball.bowler}`,
      name: ball.bowler,
      role: meta?.role ?? 'BOWLER',
      legalBalls: 0,
      overs: '0.0',
      maidens: 0,
      runsConceded: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
      economy: 0,
      isCurrent: true,
    };
    nextBowlers.push(bowlerStat);
  } else {
    bowlerStat.isCurrent = true;
  }

  if (ball.isLegal) {
    bowlerStat.legalBalls += 1;
  }
  bowlerStat.overs = formatOvers(bowlerStat.legalBalls);
  bowlerStat.runsConceded += getBowlerRunsConceded(ball);
  if (isBowlerWicket(ball.isWicket, ball.wicketType)) {
    bowlerStat.wickets += 1;
  }
  if (ball.extraType === 'WIDE') {
    bowlerStat.wides += 1;
  } else if (ball.extraType === 'NO_BALL') {
    bowlerStat.noBalls += 1;
  }
  bowlerStat.economy = formatEconomy(bowlerStat.runsConceded, bowlerStat.legalBalls);
  bowlerStat.maidens = computeMaidensFromBalls(nextBalls, bowlerStat.name);

  // Fall of wickets
  const nextFoW = [...innings.fallOfWickets];
  if (ball.isWicket && ball.dismissedPlayer) {
    nextFoW.push({
      wicketNumber: ball.scoreAfter.wickets,
      score: ball.scoreAfter.runs,
      overs: ball.scoreAfter.overs,
      batterName: ball.dismissedPlayer,
      wicketType: ball.wicketType,
    });
  }

  const maxLegalBalls = oversPerInnings * 6;
  const reachedTarget =
    innings.inningsNumber === 2 &&
    innings.target !== null &&
    ball.scoreAfter.runs >= innings.target;
  const inningsCompleted =
    ball.scoreAfter.legalBalls >= maxLegalBalls || ball.scoreAfter.wickets >= 10 || reachedTarget;

  return {
    ...innings,
    status: inningsCompleted ? 'COMPLETED' : 'LIVE',
    totalRuns: ball.scoreAfter.runs,
    wickets: ball.scoreAfter.wickets,
    legalBalls: ball.scoreAfter.legalBalls,
    overs: ball.scoreAfter.overs,
    runRate: formatRunRate(ball.scoreAfter.runs, ball.scoreAfter.legalBalls),
    batters: nextBatters,
    didNotBat: nextDidNotBat,
    bowlers: nextBowlers,
    extras: nextExtras,
    fallOfWickets: nextFoW,
    balls: nextBalls,
  };
}

/**
 * Pure incremental updater applying a committed WebSocket `ball` event directly
 * to the active-cycle FullScorecard without firing REST requests.
 *
 * Returns `null` when the ball belongs to a NEW match cycle so the dashboard
 * performs a single authoritative REST fetch for the new cycle.
 */
export function applyBallToScorecard(
  scorecard: FullScorecard,
  ball: BallEvent,
): FullScorecard | null {
  if (ball.cycleNumber !== scorecard.cycleNumber) {
    return null;
  }

  if (ball.seq <= scorecard.lastSequence) {
    return scorecard;
  }

  const targetInningsIndex = scorecard.innings.findIndex(
    (inn) => inn.inningsNumber === ball.innings,
  );
  if (targetInningsIndex === -1) {
    return null;
  }

  const inn1Runs =
    scorecard.innings.find((inn) => inn.inningsNumber === 1)?.totalRuns ?? 0;

  const updatedInnings = scorecard.innings.map((inn, idx) => {
    // Transition innings 1 to COMPLETED if innings 2 has started.
    if (ball.innings === 2 && inn.inningsNumber === 1 && inn.status !== 'COMPLETED') {
      return { ...inn, status: 'COMPLETED' as const };
    }

    if (idx !== targetInningsIndex) {
      return inn;
    }

    const withTarget =
      inn.inningsNumber === 2 && inn.target === null
        ? { ...inn, target: inn1Runs + 1 }
        : inn;

    const battingSquad =
      inn.battingTeam.id === scorecard.teams.teamA.id
        ? scorecard.teams.teamA.squad
        : scorecard.teams.teamB.squad;
    const bowlingSquad =
      inn.bowlingTeam.id === scorecard.teams.teamA.id
        ? scorecard.teams.teamA.squad
        : scorecard.teams.teamB.squad;

    return applyBallToInnings(
      withTarget,
      ball,
      scorecard.oversPerInnings,
      battingSquad,
      bowlingSquad,
    );
  });

  const activeUpdated = updatedInnings[targetInningsIndex];
  const isMatchCompleted =
    ball.innings === 2 && activeUpdated.status === 'COMPLETED';
  let nextResult = scorecard.result;
  if (isMatchCompleted && activeUpdated.target !== null) {
    const firstRuns = activeUpdated.target - 1;
    if (activeUpdated.totalRuns > firstRuns) {
      const wicketsLeft = Math.max(1, 10 - activeUpdated.wickets);
      nextResult = `${activeUpdated.battingTeam.name} won by ${wicketsLeft} ${wicketsLeft === 1 ? 'wicket' : 'wickets'}`;
    } else if (activeUpdated.totalRuns < firstRuns) {
      const margin = firstRuns - activeUpdated.totalRuns;
      nextResult = `${activeUpdated.bowlingTeam.name} won by ${margin} ${margin === 1 ? 'run' : 'runs'}`;
    } else {
      nextResult = 'Match tied';
    }
  }

  return {
    ...scorecard,
    status: isMatchCompleted ? 'COMPLETED' : 'LIVE',
    currentInnings: ball.innings,
    lastSequence: Math.max(scorecard.lastSequence, ball.seq),
    result: nextResult,
    innings: updatedInnings,
  };
}
