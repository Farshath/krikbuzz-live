import { getPrismaClient } from '../config/database';
import { calculateRunRate, formatOversFromLegalBalls } from '../simulator/scoring';
import type { MatchSummaryDTO } from '../types/match';

export interface MatchService {
  listMatches(): Promise<MatchSummaryDTO[]>;
}

export function createMatchService(): MatchService {
  return {
    async listMatches() {
      const prisma = getPrismaClient();

      const matches = await prisma.match.findMany({
        orderBy: { createdAt: 'asc' },
        include: {
          teamA: { select: { id: true, name: true, shortName: true } },
          teamB: { select: { id: true, name: true, shortName: true } },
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

      return matches.map((match) => {
        const activeCycle = match.cycles[0];
        const activeInnings =
          activeCycle?.innings.find((inn) => inn.inningsNumber === match.currentInnings) ??
          activeCycle?.innings.find((inn) => inn.status === 'LIVE') ??
          activeCycle?.innings[0] ??
          null;

        const teamsById = new Map([
          [match.teamA.id, match.teamA],
          [match.teamB.id, match.teamB],
        ]);

        const totalRuns = activeInnings?.totalRuns ?? 0;
        const wickets = activeInnings?.wickets ?? 0;
        const legalBalls = activeInnings?.legalBalls ?? 0;

        return {
          id: match.id,
          teamA: match.teamA,
          teamB: match.teamB,
          venue: match.venue,
          format: match.format,
          oversPerInnings: match.oversPerInnings,
          status: match.status,
          cycleNumber: activeCycle?.cycleNumber ?? 1,
          currentInnings: activeInnings?.inningsNumber ?? match.currentInnings,
          battingTeam: activeInnings ? (teamsById.get(activeInnings.battingTeamId) ?? null) : null,
          bowlingTeam: activeInnings ? (teamsById.get(activeInnings.bowlingTeamId) ?? null) : null,
          score: totalRuns,
          wickets,
          legalBalls,
          overs: formatOversFromLegalBalls(legalBalls),
          currentRunRate: calculateRunRate(totalRuns, legalBalls),
          target: activeInnings?.target ?? null,
          lastSequence: match.lastSequence,
          result: activeCycle?.result ?? null,
        };
      });
    },
  };
}
