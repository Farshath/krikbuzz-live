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

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  totalPoints: number;
  participationCount: number;
}

export type LeaderboardCategory = 'predictions' | 'achievements';

export interface LeaderboardResponse {
  matchId: string;
  cycleNumber: number;
  category?: LeaderboardCategory;
  scope: 'current' | 'all';
  version: number;
  updatedAt: string;
  totalParticipants: number;
  entries: LeaderboardEntry[];
}

export type PredictionBucketLabel = '0-5' | '6-10' | '11+';
export type PredictionStatus = 'PENDING' | 'SCORED' | 'VOID';

export interface PredictionItem {
  id: string;
  matchId: string;
  cycleNumber: number;
  innings: number;
  over: number;
  bucket: PredictionBucketLabel;
  status: PredictionStatus;
  actualRuns: number | null;
  actualBucket: PredictionBucketLabel | null;
  pointsAwarded: number;
  scoredAt: string | null;
  createdAt: string;
}

export interface MyPredictionsResponse {
  matchId: string;
  cycleNumber: number;
  oversPerInnings: number;
  matchStatus: 'SCHEDULED' | 'LIVE' | 'INNINGS_BREAK' | 'COMPLETED';
  currentInnings: number;
  currentOver: number | null;
  nextOpenOver: { innings: 1 | 2; over: number } | null;
  nextOpenPrediction: PredictionItem | null;
  rank: number | null;
  totalPoints: number;
  predictionCount: number;
  history: PredictionItem[];
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  displayName: string;
  text: string;
  createdAt: string;
}

export interface ChatHistoryResponse {
  matchId: string;
  messages: ChatMessage[];
  nextCursor: string | null;
  hasMore: boolean;
  moderationEnabled?: boolean;
}

export interface ChatMessageEvent {
  type: 'chat_message';
  matchId: string;
  message: ChatMessage;
}

export type CommentarySource = 'ai_fresh' | 'ai_template' | 'fallback';

export interface CommentaryItem {
  matchId: string;
  cycleNumber: number;
  innings: number;
  seq: number;
  content: string;
  provider: string;
  isAiGenerated: boolean;
  source?: CommentarySource;
  createdAt: string;
}

export interface CommentaryResponse {
  matchId: string;
  items: CommentaryItem[];
}

export interface CommentaryEvent {
  type: 'commentary';
  matchId: string;
  cycleNumber: number;
  innings: number;
  seq: number;
  commentary: {
    content: string;
    provider: string;
    isAiGenerated: boolean;
    source?: CommentarySource;
    createdAt: string;
  };
}

export interface AskMatchResponse {
  answer: string;
  cycleNumber: number;
  innings: number;
  lastSequence: number;
  intent: string;
  supported: boolean;
}

export type InningsSummarySource = 'ai_fresh' | 'fallback';

export interface InningsSummaryItem {
  id: string;
  matchId: string;
  cycleNumber: number;
  inningsNumber: number;
  battingTeamName: string;
  bowlingTeamName: string;
  totalRuns: number;
  wickets: number;
  overs: string;
  target: number | null;
  summary: string;
  highlights: [string, string, string];
  provider: string;
  source: InningsSummarySource;
  isAiGenerated: boolean;
  createdAt: string;
}

export interface InningsSummaryResponse {
  matchId: string;
  items: InningsSummaryItem[];
}

export interface InningsSummaryEvent {
  type: 'innings_summary';
  matchId: string;
  cycleNumber: number;
  inningsNumber: number;
  summary: InningsSummaryItem;
}

export interface LeaderboardUpdateEvent extends LeaderboardResponse {
  type: 'leaderboard_update';
}

export interface ParticipationActivity {
  type: 'MATCH_CHECK_IN' | 'INNINGS_ENGAGEMENT';
  inningsNumber?: 1 | 2;
  label: string;
  points: number;
  completed: boolean;
  available: boolean;
}

export interface ParticipationHistoryItem {
  id: string;
  type: 'MATCH_CHECK_IN' | 'INNINGS_ENGAGEMENT';
  cycleNumber: number;
  referenceKey: string;
  pointsAwarded: number;
  note: string | null;
  createdAt: string;
}

export interface MyParticipationResponse {
  matchId: string;
  cycleNumber: number;
  currentInnings: number;
  rank: number | null;
  totalPoints: number;
  participationCount: number;
  availableActivities: ParticipationActivity[];
  history: ParticipationHistoryItem[];
}
