import { EventEmitter } from 'node:events';
import type { BallEventDTO } from '../types/cricket';

export interface MatchStartEvent {
  type: 'match_start';
  matchId: string;
  cycleNumber: number;
  innings: number;
  timestamp: string;
}

export interface InningsEndEvent {
  type: 'innings_end';
  matchId: string;
  cycleNumber: number;
  innings: number;
  totalRuns: number;
  wickets: number;
  overs: string;
  target: number | null;
  timestamp: string;
}

export interface MatchEndEvent {
  type: 'match_end';
  matchId: string;
  cycleNumber: number;
  result: string;
  winnerTeamId: string | null;
  timestamp: string;
}

export interface LeaderboardEntryEvent {
  rank: number;
  userId: string;
  displayName: string;
  totalPoints: number;
  participationCount: number;
}

export interface LeaderboardUpdateEvent {
  type: 'leaderboard_update';
  matchId: string;
  cycleNumber: number;
  category?: 'predictions' | 'achievements';
  scope: 'current' | 'all';
  version: number;
  updatedAt: string;
  totalParticipants: number;
  entries: LeaderboardEntryEvent[];
}

export type MatchDomainEvent =
  | BallEventDTO
  | MatchStartEvent
  | InningsEndEvent
  | MatchEndEvent
  | LeaderboardUpdateEvent;

export type MatchEventListener = (event: MatchDomainEvent) => void;

/**
 * Internal post-commit event publisher prepared for native WebSocket (ws) in Phase 5.
 * In multi-instance deployments, this interface can be backed by Redis Pub/Sub or
 * PostgreSQL LISTEN/NOTIFY without altering simulator or transaction logic.
 */
export class MatchEventPublisher {
  private readonly emitter = new EventEmitter();

  publish(event: MatchDomainEvent): void {
    this.emitter.emit('match-event', event);
  }

  subscribe(listener: MatchEventListener): () => void {
    this.emitter.on('match-event', listener);
    return () => {
      this.emitter.off('match-event', listener);
    };
  }
}

export const matchEventPublisher = new MatchEventPublisher();
