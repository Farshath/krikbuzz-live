import type { ExtraType, PlayerRole, WicketType } from '../generated/prisma/client';

export type RandomFn = () => number;

export type SupportedWicketType = Extract<WicketType, 'BOWLED' | 'CAUGHT' | 'LBW' | 'RUN_OUT'>;

export interface PlayerInfo {
  id: string;
  name: string;
  teamId: string;
  role: PlayerRole;
  battingStyle: string;
  bowlingStyle: string;
}

export interface GeneratedDelivery {
  batterRuns: number;
  extraRuns: number;
  extraType: ExtraType;
  totalRuns: number;
  /** Physical runs completed by running between the wickets (excludes wide/no-ball penalty runs). */
  runningRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: SupportedWicketType | null;
  dismissedEnd: 'STRIKER' | 'NON_STRIKER' | null;
  /** Label describing the outcome for logging and future AI commentary. */
  outcome:
    | 'DOT'
    | 'SINGLE'
    | 'DOUBLE'
    | 'TRIPLE'
    | 'FOUR'
    | 'SIX'
    | 'WICKET'
    | 'WIDE'
    | 'NO_BALL'
    | 'BYE'
    | 'LEG_BYE';
}

export interface ScoreSnapshot {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
}

export interface BallEventDTO {
  type: 'ball';
  seq: number;
  matchId: string;
  cycleNumber: number;
  innings: number;
  over: number;
  ball: number;
  batter: string;
  nonStriker: string;
  bowler: string;
  batterRuns: number;
  extraRuns: number;
  totalRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isFreeHit: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  scoreAfter: ScoreSnapshot;
  timestamp: string;
}

export interface BatterStats {
  playerId: string;
  name: string;
  role: PlayerRole;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissalType: WicketType | null;
  isOnStrike: boolean;
  isNonStriker: boolean;
}

export interface BowlerStats {
  playerId: string;
  name: string;
  role: PlayerRole;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
  isCurrent: boolean;
}

export interface ExtrasBreakdown {
  total: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
}

export interface EngineBallHistoryEntry {
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  batterRuns: number;
  extraRuns: number;
  extraType: ExtraType;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayerId: string | null;
  overNumber: number;
}

export interface EngineInningsState {
  inningsId: string;
  inningsNumber: 1 | 2;
  battingTeamId: string;
  bowlingTeamId: string;
  battingSquad: readonly PlayerInfo[];
  bowlingSquad: readonly PlayerInfo[];
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  oversPerInnings: number;
  strikerId: string;
  nonStrikerId: string;
  currentBowlerId: string;
  isFreeHit: boolean;
  history: readonly EngineBallHistoryEntry[];
}

export interface DeliveryComputationResult {
  delivery: GeneratedDelivery;
  overNumber: number;
  ballNumber: number;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  dismissedPlayerId: string | null;
  isFreeHitDelivery: boolean;
  nextFreeHit: boolean;
  scoreAfter: ScoreSnapshot;
  nextStrikerId: string;
  nextNonStrikerId: string;
  nextBowlerId: string;
  inningsEnded: boolean;
  inningsEndReason: 'ALL_OUT' | 'OVERS_COMPLETE' | 'TARGET_REACHED' | null;
}

export type MatchLifecycleOutcome =
  | { kind: 'IN_PROGRESS' }
  | { kind: 'INNINGS_BREAK'; target: number }
  | { kind: 'MATCH_COMPLETE'; result: string; winnerTeamId: string | null };

export const ROLE_BATTING_PRIORITY: Readonly<Record<PlayerRole, number>> = {
  BATTER: 0,
  WICKET_KEEPER: 1,
  ALL_ROUNDER: 2,
  BOWLER: 3,
};

export function sortBattingOrder(players: readonly PlayerInfo[]): PlayerInfo[] {
  return [...players].sort((a, b) => {
    const priorityDiff = ROLE_BATTING_PRIORITY[a.role] - ROLE_BATTING_PRIORITY[b.role];
    if (priorityDiff !== 0) {
      return priorityDiff;
    }
    return a.name.localeCompare(b.name);
  });
}
