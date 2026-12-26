import { getPrismaClient } from '../config/database';
import {
  matchEventPublisher,
  type MatchEventPublisher,
  type PublicChatMessageEvent,
} from '../simulator/matchEvents';
import { AppError } from '../types/auth';
import {
  createDefaultModerationProvider,
  runModerationWithTimeout,
  type ModerationProvider,
} from './moderation.service';

export interface ChatHistoryResponseDTO {
  matchId: string;
  messages: PublicChatMessageEvent[];
  nextCursor: string | null;
  hasMore: boolean;
  /** Safe boolean indicating whether genuine AI moderation is configured (never exposes URL/model). */
  moderationEnabled: boolean;
}

export interface ChatRepository {
  matchExists(matchId: string): Promise<boolean>;
  createApprovedMessage(input: {
    matchId: string;
    userId: string;
    text: string;
  }): Promise<PublicChatMessageEvent>;
  getMessages(input: {
    matchId: string;
    beforeId?: string;
    limit: number;
  }): Promise<{ messages: PublicChatMessageEvent[]; nextCursor: string | null; hasMore: boolean }>;
}

export function createPrismaChatRepository(): ChatRepository {
  return {
    async matchExists(matchId) {
      const prisma = getPrismaClient();
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      return match !== null;
    },

    async createApprovedMessage({ matchId, userId, text }) {
      const prisma = getPrismaClient();
      const created = await prisma.chatMessage.create({
        data: {
          matchId,
          userId,
          text,
          moderationStatus: 'APPROVED',
        },
        select: {
          id: true,
          matchId: true,
          userId: true,
          text: true,
          createdAt: true,
          user: {
            select: { name: true },
          },
        },
      });
      return {
        id: created.id,
        matchId: created.matchId,
        userId: created.userId,
        displayName: created.user.name,
        text: created.text,
        createdAt: created.createdAt.toISOString(),
      };
    },

    async getMessages({ matchId, beforeId, limit }) {
      const prisma = getPrismaClient();
      let beforeFilter: { createdAt: Date; id: string } | null = null;
      if (beforeId) {
        const cursorRow = await prisma.chatMessage.findFirst({
          where: { id: beforeId, matchId, moderationStatus: 'APPROVED' },
          select: { id: true, createdAt: true },
        });
        if (!cursorRow) {
          return { messages: [], nextCursor: null, hasMore: false };
        }
        beforeFilter = cursorRow;
      }

      const rows = await prisma.chatMessage.findMany({
        where: {
          matchId,
          moderationStatus: 'APPROVED',
          ...(beforeFilter
            ? {
                OR: [
                  { createdAt: { lt: beforeFilter.createdAt } },
                  { createdAt: beforeFilter.createdAt, id: { lt: beforeFilter.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: {
          id: true,
          matchId: true,
          userId: true,
          text: true,
          createdAt: true,
          user: {
            select: { name: true },
          },
        },
      });

      const hasMore = rows.length > limit;
      const pageDesc = hasMore ? rows.slice(0, limit) : rows;
      const nextCursor = hasMore ? pageDesc[pageDesc.length - 1].id : null;
      const pageAsc = [...pageDesc].reverse();

      return {
        messages: pageAsc.map((row) => ({
          id: row.id,
          matchId: row.matchId,
          userId: row.userId,
          displayName: row.user.name,
          text: row.text,
          createdAt: row.createdAt.toISOString(),
        })),
        nextCursor,
        hasMore,
      };
    },
  };
}

export interface ChatService {
  postMessage(input: {
    userId: string;
    matchId: string;
    text: string;
  }): Promise<PublicChatMessageEvent>;
  getHistory(input: {
    matchId: string;
    before?: string;
    limit?: number;
  }): Promise<ChatHistoryResponseDTO>;
}

export function createChatService(
  repository: ChatRepository = createPrismaChatRepository(),
  moderationProvider: ModerationProvider = createDefaultModerationProvider(),
  eventPublisher: MatchEventPublisher = matchEventPublisher,
  options?: { moderationTimeoutMs?: number },
): ChatService {
  return {
    async postMessage({ userId, matchId, text }) {
      const exists = await repository.matchExists(matchId);
      if (!exists) {
        throw new AppError(404, 'Match not found');
      }

      // Moderate BEFORE persisting or broadcasting. Never publish unmoderated messages!
      const decision = await runModerationWithTimeout(
        moderationProvider,
        text,
        options?.moderationTimeoutMs,
      );

      if (decision.status === 'blocked') {
        throw new AppError(422, decision.reason || 'Message blocked by content moderation');
      }
      if (decision.status === 'unavailable') {
        throw new AppError(
          503,
          decision.reason || 'Content moderation is temporarily unavailable',
        );
      }

      // Persist approved message first, then publish strictly post-commit.
      const saved = await repository.createApprovedMessage({
        matchId,
        userId,
        text,
      });

      eventPublisher.publish({
        type: 'chat_message',
        matchId: saved.matchId,
        message: saved,
      });

      return saved;
    },

    async getHistory({ matchId, before, limit = 30 }) {
      const exists = await repository.matchExists(matchId);
      if (!exists) {
        throw new AppError(404, 'Match not found');
      }

      const page = await repository.getMessages({
        matchId,
        beforeId: before,
        limit,
      });

      return {
        matchId,
        messages: page.messages,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        moderationEnabled: moderationProvider.name !== 'unconfigured',
      };
    },
  };
}
