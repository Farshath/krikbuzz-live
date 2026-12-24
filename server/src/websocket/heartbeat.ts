import type { MatchRoomManager } from './matchRoomManager';
import { HEARTBEAT_INTERVAL_MS } from './websocket.types';

/**
 * Single shared ping/pong heartbeat timer detecting unresponsive WebSocket clients.
 * Never creates a timer per connection or per delivery.
 */
export class WebSocketHeartbeat {
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly roomManager: MatchRoomManager,
    private readonly intervalMs: number = HEARTBEAT_INTERVAL_MS,
    private readonly onDeadConnection?: (matchId: string, connectionId: string) => void,
  ) {}

  start(): void {
    if (this.timer !== null) {
      return;
    }

    this.timer = setInterval(() => {
      const connections = this.roomManager.getAllConnections();
      for (const connection of connections) {
        if (connection.closed) {
          this.roomManager.remove(connection);
          continue;
        }

        if (!connection.isAlive) {
          connection.closed = true;
          connection.mode = 'CLOSED';
          connection.liveBuffer = [];
          this.roomManager.remove(connection);
          connection.ws.terminate();
          this.onDeadConnection?.(connection.matchId, connection.id);
          continue;
        }

        connection.isAlive = false;
        connection.ws.ping();
      }
    }, this.intervalMs);

    // Avoid keeping the Node.js event loop alive during shutdown or unit tests.
    this.timer.unref();
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isRunning(): boolean {
    return this.timer !== null;
  }
}
