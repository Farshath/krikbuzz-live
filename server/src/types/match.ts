import { z } from 'zod';
import type { MatchStatus } from '../generated/prisma/client';
import type {
  BallEventDTO,
  BatterStats,
  BowlerStats,
  ExtrasBreakdown,
} from './cricket';

export const sinceQuerySchema = z.object({
  since: z
    .string()
    .trim()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined || value === '') {
        return 0;
      }
      if (!/^\d+$/.test(value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'since must be a non-negative safe integer',
        });
        return z.NEVER;
      }
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed) || parsed < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'since must be a non-negative safe integer',
        });
        return z.NEVER;
      }
      return parsed;
    }),
});

export interface MatchSummaryDTO {
  id: string;
  teamA: { id: string; name: string; shortName: string };
  teamB: { id: string; name: string; shortName: string };
  venue: string;
  format: string;
  oversPerInnings: number;
  status: MatchStatus;
  cycleNumber: number;
  currentInnings: number;
  battingTeam: { id: string; name: string; shortName: string } | null;
  bowlingTeam: { id: string; name: string; shortName: string } | null;
  score: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  currentRunRate: number;
  target: number | null;
  lastSequence: number;
  result: string | null;
}

export interface ScoreboardDTO {
  matchId: string;
  teams: {
    teamA: { id: string; name: string; shortName: string };
    teamB: { id: string; name: string; shortName: string };
  };
  venue: string;
  format: string;
  oversPerInnings: number;
  status: MatchStatus;
  cycleNumber: number;
  inningsNumber: number;
  battingTeam: { id: string; name: string; shortName: string };
  bowlingTeam: { id: string; name: string; shortName: string };
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  currentRunRate: number;
  target: number | null;
  runsRequired: number | null;
  ballsRemaining: number;
  requiredRunRate: number | null;
  isFreeHit: boolean;
  striker: BatterStats | null;
  nonStriker: BatterStats | null;
  currentBowler: BowlerStats | null;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  extras: ExtrasBreakdown;
  recentBalls: BallEventDTO[];
  previousInnings: {
    inningsNumber: number;
    battingTeam: string;
    totalRuns: number;
    wickets: number;
    legalBalls: number;
    overs: string;
  } | null;
  lastSequence: number;
  result: string | null;
}
