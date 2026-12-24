import { getPrismaClient } from '../config/database';
import { computeInningsStatistics } from '../simulator/cricketEngine';
import {
  calculateBallsRemaining,
  calculateRequiredRunRate,
  calculateRunRate,
  calculateRunsRequired,
  formatOversFromLegalBalls,
} from '../simulator/scoring';
import { AppError } from '../types/auth';
import type { BallEventDTO, EngineBallHistoryEntry, PlayerInfo } from '../types/cricket';
import type { ScoreboardDTO } from '../types/match';

export interface ScoreboardService {
  getScoreboard(matchId: string): Promise<ScoreboardDTO>;
}

export function createScoreboardService(): ScoreboardService {
  return {
    async getScoreboard(matchId) {
      const prisma = getPrismaClient();

      // Single consistent read snapshot of match metadata, teams, squads, active cycle & innings.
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
              },
            },
          },
        },
      });

      if (!match) {
        throw new AppError(404, 'Match not found');
      }

      const activeCycle = match.cycles[0];
      if (!activeCycle || activeCycle.innings.length === 0) {
        throw new AppError(404, 'Match innings are not initialized');
      }

      const activeInnings =
        activeCycle.innings.find((inn) => inn.inningsNumber === match.currentInnings) ??
        activeCycle.innings.find((inn) => inn.status === 'LIVE') ??
        activeCycle.innings[0];

      const previousInningsRecord =
        activeInnings.inningsNumber === 2
          ? (activeCycle.innings.find((inn) => inn.inningsNumber === 1) ?? null)
          : null;

      const teamMap = new Map([
        [match.teamA.id, { id: match.teamA.id, name: match.teamA.name, shortName: match.teamA.shortName }],
        [match.teamB.id, { id: match.teamB.id, name: match.teamB.name, shortName: match.teamB.shortName }],
      ]);

      const battingTeam = teamMap.get(activeInnings.battingTeamId) ?? {
        id: match.teamA.id,
        name: match.teamA.name,
        shortName: match.teamA.shortName,
      };
      const bowlingTeam = teamMap.get(activeInnings.bowlingTeamId) ?? {
        id: match.teamB.id,
        name: match.teamB.name,
        shortName: match.teamB.shortName,
      };

      const battingSquad: PlayerInfo[] =
        activeInnings.battingTeamId === match.teamA.id ? match.teamA.players : match.teamB.players;
      const bowlingSquad: PlayerInfo[] =
        activeInnings.bowlingTeamId === match.teamA.id ? match.teamA.players : match.teamB.players;

      const playerNameById = new Map<string, string>();
      for (const player of [...battingSquad, ...bowlingSquad]) {
        playerNameById.set(player.id, player.name);
      }

      // Fetch ONLY balls for the active innings (never scans the full historical archive).
      const inningsBalls = await prisma.ball.findMany({
        where: { inningsId: activeInnings.id },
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
      });

      const historyEntries: EngineBallHistoryEntry[] = inningsBalls.map((ball) => ({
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
        strikerId: activeInnings.strikerId,
        nonStrikerId: activeInnings.nonStrikerId,
        currentBowlerId: activeInnings.currentBowlerId,
      });

      const recentBalls: BallEventDTO[] = inningsBalls.slice(-6).map((ball) => ({
        type: 'ball',
        seq: ball.seq,
        matchId: ball.matchId,
        cycleNumber: activeCycle.cycleNumber,
        innings: activeInnings.inningsNumber,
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

      const ballsRemaining = calculateBallsRemaining(match.oversPerInnings, activeInnings.legalBalls);
      const runsRequired = calculateRunsRequired(activeInnings.target, activeInnings.totalRuns);

      return {
        matchId: match.id,
        teams: {
          teamA: {
            id: match.teamA.id,
            name: match.teamA.name,
            shortName: match.teamA.shortName,
          },
          teamB: {
            id: match.teamB.id,
            name: match.teamB.name,
            shortName: match.teamB.shortName,
          },
        },
        venue: match.venue,
        format: match.format,
        oversPerInnings: match.oversPerInnings,
        status: match.status,
        cycleNumber: activeCycle.cycleNumber,
        inningsNumber: activeInnings.inningsNumber,
        battingTeam,
        bowlingTeam,
        totalRuns: activeInnings.totalRuns,
        wickets: activeInnings.wickets,
        legalBalls: activeInnings.legalBalls,
        overs: formatOversFromLegalBalls(activeInnings.legalBalls),
        currentRunRate: calculateRunRate(activeInnings.totalRuns, activeInnings.legalBalls),
        target: activeInnings.target,
        runsRequired,
        ballsRemaining,
        requiredRunRate: calculateRequiredRunRate(
          activeInnings.target,
          activeInnings.totalRuns,
          ballsRemaining,
        ),
        isFreeHit: activeInnings.isFreeHit,
        striker: batters.find((b) => b.playerId === activeInnings.strikerId) ?? null,
        nonStriker: batters.find((b) => b.playerId === activeInnings.nonStrikerId) ?? null,
        currentBowler: bowlers.find((b) => b.playerId === activeInnings.currentBowlerId) ?? null,
        batters,
        bowlers,
        extras,
        recentBalls,
        previousInnings: previousInningsRecord
          ? {
              inningsNumber: previousInningsRecord.inningsNumber,
              battingTeam:
                teamMap.get(previousInningsRecord.battingTeamId)?.name ?? match.teamA.name,
              totalRuns: previousInningsRecord.totalRuns,
              wickets: previousInningsRecord.wickets,
              legalBalls: previousInningsRecord.legalBalls,
              overs: formatOversFromLegalBalls(previousInningsRecord.legalBalls),
            }
          : null,
        lastSequence: match.lastSequence,
        result: activeCycle.result,
      };
    },
  };
}
