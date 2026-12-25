import { getPrismaClient } from '../config/database';
import { computeInningsStatistics } from '../simulator/cricketEngine';
import { calculateRunRate, formatOversFromLegalBalls, getRunsConcededByBowler } from '../simulator/scoring';
import { AppError } from '../types/auth';
import {
  sortBattingOrder,
  type BallEventDTO,
  type BatterStats,
  type BowlerStats,
  type EngineBallHistoryEntry,
  type ExtrasBreakdown,
  type PlayerInfo,
} from '../types/cricket';

export interface BowlerWithMaidens extends BowlerStats {
  maidens: number;
}

export interface FallOfWicketEntry {
  wicketNumber: number;
  score: number;
  overs: string;
  batterName: string;
  wicketType: string | null;
}

export interface FullInningsScorecardDTO {
  inningsNumber: number;
  status: 'NOT_STARTED' | 'LIVE' | 'COMPLETED';
  battingTeam: { id: string; name: string; shortName: string };
  bowlingTeam: { id: string; name: string; shortName: string };
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  batters: BatterStats[];
  didNotBat: Array<{ playerId: string; name: string; role: string }>;
  bowlers: BowlerWithMaidens[];
  extras: ExtrasBreakdown;
  fallOfWickets: FallOfWicketEntry[];
  balls: BallEventDTO[];
}

export interface FullScorecardDTO {
  matchId: string;
  venue: string;
  format: string;
  oversPerInnings: number;
  status: 'SCHEDULED' | 'LIVE' | 'INNINGS_BREAK' | 'COMPLETED';
  cycleNumber: number;
  currentInnings: number;
  lastSequence: number;
  result: string | null;
  teams: {
    teamA: {
      id: string;
      name: string;
      shortName: string;
      squad: Array<{ id: string; name: string; role: string; battingStyle: string; bowlingStyle: string }>;
    };
    teamB: {
      id: string;
      name: string;
      shortName: string;
      squad: Array<{ id: string; name: string; role: string; battingStyle: string; bowlingStyle: string }>;
    };
  };
  innings: FullInningsScorecardDTO[];
}

export interface ScorecardService {
  getFullScorecard(matchId: string): Promise<FullScorecardDTO>;
}

/**
 * Computes maiden overs accurately from completed 6-legal-ball overs of a single innings.
 * A maiden over is a completed over (6 legal balls) where bowler conceded 0 runs (byes/leg-byes excluded).
 */
function computeMaidensByBowler(
  balls: Array<{
    overNumber: number;
    bowlerId: string;
    isLegal: boolean;
    extraType: 'NONE' | 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';
    batterRuns: number;
    extraRuns: number;
  }>,
): Map<string, number> {
  const overMap = new Map<number, { bowlerId: string; legalBalls: number; runsConceded: number }>();

  for (const ball of balls) {
    const existing = overMap.get(ball.overNumber) ?? {
      bowlerId: ball.bowlerId,
      legalBalls: 0,
      runsConceded: 0,
    };
    if (ball.isLegal) {
      existing.legalBalls += 1;
    }
    existing.runsConceded += getRunsConcededByBowler(ball.extraType, ball.batterRuns, ball.extraRuns);
    overMap.set(ball.overNumber, existing);
  }

  const maidens = new Map<string, number>();
  for (const over of overMap.values()) {
    if (over.legalBalls === 6 && over.runsConceded === 0) {
      maidens.set(over.bowlerId, (maidens.get(over.bowlerId) ?? 0) + 1);
    }
  }
  return maidens;
}

/**
 * Read-only scorecard service scoped strictly to the ACTIVE match cycle.
 * Never scans historical match cycles or exposes internal DB tokens/secrets.
 */
export function createScorecardService(): ScorecardService {
  return {
    async getFullScorecard(matchId) {
      const prisma = getPrismaClient();

      const match = await prisma.match.findUnique({
        where: { id: matchId },
        include: {
          teamA: { include: { players: true } },
          teamB: { include: { players: true } },
          cycles: {
            orderBy: { cycleNumber: 'desc' },
            take: 1,
            include: {
              innings: {
                orderBy: { inningsNumber: 'asc' },
                include: {
                  balls: {
                    orderBy: { seq: 'asc' },
                    select: {
                      seq: true,
                      matchId: true,
                      overNumber: true,
                      ballNumber: true,
                      strikerId: true,
                      nonStrikerId: true,
                      bowlerId: true,
                      batterRuns: true,
                      extraRuns: true,
                      extraType: true,
                      totalRuns: true,
                      isLegal: true,
                      isFreeHit: true,
                      isWicket: true,
                      wicketType: true,
                      dismissedPlayerId: true,
                      scoreRunsAfter: true,
                      scoreWicketsAfter: true,
                      scoreLegalBallsAfter: true,
                      createdAt: true,
                    },
                  },
                },
              },
            },
          },
        },
      });

      if (!match) {
        throw new AppError(404, 'Match not found');
      }

      const activeCycle = match.cycles[0];
      if (!activeCycle) {
        throw new AppError(404, 'Match cycle not initialized');
      }

      const teamRefMap = new Map([
        [match.teamA.id, { id: match.teamA.id, name: match.teamA.name, shortName: match.teamA.shortName }],
        [match.teamB.id, { id: match.teamB.id, name: match.teamB.name, shortName: match.teamB.shortName }],
      ]);

      const playerNameById = new Map<string, string>();
      for (const player of [...match.teamA.players, ...match.teamB.players]) {
        playerNameById.set(player.id, player.name);
      }

      const inningsDtos: FullInningsScorecardDTO[] = activeCycle.innings.map((inn) => {
        const battingSquad: PlayerInfo[] =
          inn.battingTeamId === match.teamA.id ? match.teamA.players : match.teamB.players;
        const bowlingSquad: PlayerInfo[] =
          inn.bowlingTeamId === match.teamA.id ? match.teamA.players : match.teamB.players;

        const historyEntries: EngineBallHistoryEntry[] = inn.balls.map((ball) => ({
          strikerId: ball.strikerId,
          nonStrikerId: ball.nonStrikerId,
          bowlerId: ball.bowlerId,
          batterRuns: ball.batterRuns,
          extraRuns: ball.extraRuns,
          extraType: ball.extraType,
          totalRuns: ball.totalRuns,
          isLegal: ball.isLegal,
          isWicket: ball.isWicket,
          wicketType: ball.wicketType,
          dismissedPlayerId: ball.dismissedPlayerId,
          overNumber: ball.overNumber,
        }));

        const { batters, bowlers, extras } = computeInningsStatistics({
          battingSquad,
          bowlingSquad,
          history: historyEntries,
          strikerId: inn.strikerId,
          nonStrikerId: inn.nonStrikerId,
          currentBowlerId: inn.currentBowlerId,
        });

        const maidensMap = computeMaidensByBowler(inn.balls);
        const bowlersWithMaidens: BowlerWithMaidens[] = bowlers.map((b) => ({
          ...b,
          maidens: maidensMap.get(b.playerId) ?? 0,
        }));

        const battedIds = new Set(batters.map((b) => b.playerId));
        const didNotBat = sortBattingOrder(battingSquad)
          .filter((p) => !battedIds.has(p.id))
          .map((p) => ({ playerId: p.id, name: p.name, role: p.role }));

        const fallOfWickets: FallOfWicketEntry[] = [];
        for (const ball of inn.balls) {
          if (ball.isWicket) {
            fallOfWickets.push({
              wicketNumber: ball.scoreWicketsAfter,
              score: ball.scoreRunsAfter,
              overs: formatOversFromLegalBalls(ball.scoreLegalBallsAfter),
              batterName: ball.dismissedPlayerId
                ? (playerNameById.get(ball.dismissedPlayerId) ?? 'Unknown')
                : 'Unknown',
              wicketType: ball.wicketType,
            });
          }
        }

        const ballDtos: BallEventDTO[] = inn.balls.map((ball) => ({
          type: 'ball',
          seq: ball.seq,
          matchId: ball.matchId,
          cycleNumber: activeCycle.cycleNumber,
          innings: inn.inningsNumber,
          over: ball.overNumber,
          ball: ball.ballNumber,
          batter: playerNameById.get(ball.strikerId) ?? 'Unknown',
          nonStriker: playerNameById.get(ball.nonStrikerId) ?? 'Unknown',
          bowler: playerNameById.get(ball.bowlerId) ?? 'Unknown',
          batterRuns: ball.batterRuns,
          extraRuns: ball.extraRuns,
          totalRuns: ball.totalRuns,
          extraType: ball.extraType,
          isLegal: ball.isLegal,
          isFreeHit: ball.isFreeHit,
          isWicket: ball.isWicket,
          wicketType: ball.wicketType,
          dismissedPlayer: ball.dismissedPlayerId
            ? (playerNameById.get(ball.dismissedPlayerId) ?? 'Unknown')
            : null,
          scoreAfter: {
            runs: ball.scoreRunsAfter,
            wickets: ball.scoreWicketsAfter,
            legalBalls: ball.scoreLegalBallsAfter,
            overs: formatOversFromLegalBalls(ball.scoreLegalBallsAfter),
          },
          timestamp: ball.createdAt.toISOString(),
        }));

        return {
          inningsNumber: inn.inningsNumber,
          status: inn.status,
          battingTeam: teamRefMap.get(inn.battingTeamId)!,
          bowlingTeam: teamRefMap.get(inn.bowlingTeamId)!,
          totalRuns: inn.totalRuns,
          wickets: inn.wickets,
          legalBalls: inn.legalBalls,
          overs: formatOversFromLegalBalls(inn.legalBalls),
          runRate: calculateRunRate(inn.totalRuns, inn.legalBalls),
          target: inn.target,
          batters,
          didNotBat,
          bowlers: bowlersWithMaidens,
          extras,
          fallOfWickets,
          balls: ballDtos,
        };
      });

      return {
        matchId: match.id,
        venue: match.venue,
        format: match.format,
        oversPerInnings: match.oversPerInnings,
        status: match.status,
        cycleNumber: activeCycle.cycleNumber,
        currentInnings: match.currentInnings,
        lastSequence: match.lastSequence,
        result: activeCycle.result,
        teams: {
          teamA: {
            id: match.teamA.id,
            name: match.teamA.name,
            shortName: match.teamA.shortName,
            squad: sortBattingOrder(match.teamA.players).map((p) => ({
              id: p.id,
              name: p.name,
              role: p.role,
              battingStyle: p.battingStyle,
              bowlingStyle: p.bowlingStyle,
            })),
          },
          teamB: {
            id: match.teamB.id,
            name: match.teamB.name,
            shortName: match.teamB.shortName,
            squad: sortBattingOrder(match.teamB.players).map((p) => ({
              id: p.id,
              name: p.name,
              role: p.role,
              battingStyle: p.battingStyle,
              bowlingStyle: p.bowlingStyle,
            })),
          },
        },
        innings: inningsDtos,
      };
    },
  };
}
