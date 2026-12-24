import type { ClientConnection } from './websocket.types';

/**
 * Single-instance in-memory registry mapping matchId -> Set<ClientConnection>.
 * Removes empty match rooms automatically to prevent memory leaks.
 *
 * Horizontal scaling note:
 * In multi-instance deployments, replace the local MatchEventPublisher with
 * Redis Pub/Sub (or PostgreSQL LISTEN/NOTIFY) so every server instance broadcasts
 * committed deliveries to the sockets connected to that instance.
 */
export class MatchRoomManager {
  private readonly rooms = new Map<string, Set<ClientConnection>>();

  add(connection: ClientConnection): void {
    let room = this.rooms.get(connection.matchId);
    if (!room) {
      room = new Set<ClientConnection>();
      this.rooms.set(connection.matchId, room);
    }
    room.add(connection);
  }

  remove(connection: ClientConnection): void {
    const room = this.rooms.get(connection.matchId);
    if (!room) {
      return;
    }
    room.delete(connection);
    if (room.size === 0) {
      this.rooms.delete(connection.matchId);
    }
  }

  getRoom(matchId: string): ReadonlySet<ClientConnection> | undefined {
    return this.rooms.get(matchId);
  }

  getMatchConnectionCount(matchId: string): number {
    return this.rooms.get(matchId)?.size ?? 0;
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  getTotalConnections(): number {
    let total = 0;
    for (const room of this.rooms.values()) {
      total += room.size;
    }
    return total;
  }

  getAllConnections(): ClientConnection[] {
    const list: ClientConnection[] = [];
    for (const room of this.rooms.values()) {
      for (const connection of room) {
        list.push(connection);
      }
    }
    return list;
  }

  clear(): void {
    this.rooms.clear();
  }
}
