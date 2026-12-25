export type ExtraType = 'NONE' | 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';

export interface ScoreAfterSnapshot {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
}

export interface BallEvent {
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
  wicketType: string | null;
  dismissedPlayer: string | null;
  scoreAfter: ScoreAfterSnapshot;
  timestamp: string;
}

export interface TeamRef {
  id: string;
  name: string;
  shortName: string;
}

export interface SquadPlayer {
  id: string;
  name: string;
  role: 'BATTER' | 'BOWLER' | 'ALL_ROUNDER' | 'WICKET_KEEPER';
  battingStyle: string;
  bowlingStyle: string;
}

export interface BatterStat {
  playerId: string;
  name: string;
  role: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissalType: string | null;
  isOnStrike: boolean;
  isNonStriker: boolean;
}

export interface BowlerStat {
  playerId: string;
  name: string;
  role: string;
  legalBalls: number;
  overs: string;
  maidens?: number;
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

export interface FallOfWicket {
  wicketNumber: number;
  score: number;
  overs: string;
  batterName: string;
  wicketType: string | null;
}

export interface FullInningsScorecard {
  inningsNumber: number;
  status: 'NOT_STARTED' | 'LIVE' | 'COMPLETED';
  battingTeam: TeamRef;
  bowlingTeam: TeamRef;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  batters: BatterStat[];
  didNotBat: Array<{ playerId: string; name: string; role: string }>;
  bowlers: BowlerStat[];
  extras: ExtrasBreakdown;
  fallOfWickets: FallOfWicket[];
  balls: BallEvent[];
}

export interface FullScorecard {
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
    teamA: TeamRef & { squad: SquadPlayer[] };
    teamB: TeamRef & { squad: SquadPlayer[] };
  };
  innings: FullInningsScorecard[];
}

export interface ScoreboardSnapshot {
  matchId: string;
  teams: { teamA: TeamRef; teamB: TeamRef };
  venue: string;
  format: string;
  oversPerInnings: number;
  status: 'SCHEDULED' | 'LIVE' | 'INNINGS_BREAK' | 'COMPLETED';
  cycleNumber: number;
  inningsNumber: number;
  battingTeam: TeamRef;
  bowlingTeam: TeamRef;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  currentRunRate: number;
  target: number | null;
  runsRequired?: number | null;
  ballsRemaining?: number;
  requiredRunRate?: number | null;
  isFreeHit?: boolean;
  striker?: BatterStat | null;
  nonStriker?: BatterStat | null;
  currentBowler?: BowlerStat | null;
  batters?: BatterStat[];
  bowlers?: BowlerStat[];
  extras?: ExtrasBreakdown;
  recentBalls: BallEvent[];
  previousInnings?: {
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

export type MatchSocketStatus = 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'OFFLINE' | 'ERROR';
export type ConnectionUiStatus = 'LIVE' | 'CATCHING_UP' | 'RECONNECTING' | 'OFFLINE' | 'ERROR';
