import type { WebSocket } from 'ws';
import type { BallEventDTO } from '../types/cricket';

export const WEBSOCKET_PATH = '/ws';
export const HEARTBEAT_INTERVAL_MS = 25_000;
export const MAX_BUFFERED_BYTES = 1_048_576; // 1 MiB outgoing buffer cap per client
export const MAX_INCOMING_PAYLOAD_BYTES = 1024; // 1 KiB — clients do not publish deliveries
export const REPLAY_PAGE_SIZE = 100; // Paginated replay prevents unbounded memory spikes
export const MAX_LIVE_BUFFER_SIZE = 500; // Cap per-connection live buffer during replay
export const MAX_CONCURRENT_REPLAYS = 10; // Bounded concurrency for DB catch-up during reconnect storms

export const WS_CLOSE_SLOW_CLIENT = 1013;
export const WS_CLOSE_SHUTDOWN = 1001;

export type ConnectionMode = 'REPLAYING' | 'LIVE' | 'CLOSED';

export interface ClientConnection {
  readonly id: string;
  readonly matchId: string;
  readonly ws: WebSocket;
  readonly requestedSince: number;
  lastSentSeq: number;
  mode: ConnectionMode;
  liveBuffer: BallEventDTO[];
  isAlive: boolean;
  closed: boolean;
  gapRecoveryInFlight: boolean;
}

export interface ReplayRepository {
  matchExists(matchId: string): Promise<boolean>;
  getLatestSequence(matchId: string): Promise<number>;
  getBallsInRange(
    matchId: string,
    afterSeq: number,
    upToSeq: number,
    limit: number,
  ): Promise<BallEventDTO[]>;
}
