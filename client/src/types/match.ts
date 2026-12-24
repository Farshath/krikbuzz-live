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
  lastSequence: number;
  recentBalls: BallEvent[];
  result: string | null;
}

export type MatchSocketStatus = 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'OFFLINE' | 'ERROR';
