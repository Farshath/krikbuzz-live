import type { NextFunction, Request, Response } from 'express';
import { RollingChatRateLimiter } from '../middleware/chatRateLimit.middleware';
import { createChatService, type ChatService } from '../services/chat.service';
import { AppError } from '../types/auth';
import { chatHistoryQuerySchema, createChatMessageSchema } from '../validators/chat.schema';

function formatZodError(issues: Array<{ path: (string | number)[]; message: string }>): string {
  const first = issues[0];
  if (!first) {
    return 'Invalid request payload';
  }
  const field = first.path.join('.');
  return field ? `${field}: ${first.message}` : first.message;
}

export function createChatController(
  chatService: ChatService = createChatService(),
  rateLimiter: RollingChatRateLimiter = new RollingChatRateLimiter(),
) {
  const messageSchema = createChatMessageSchema();

  return {
    async postMessage(req: Request, res: Response, next: NextFunction): Promise<void> {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }

      const parsed = messageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: formatZodError(parsed.error.issues) });
        return;
      }

      // Synchronous atomic reservation prevents concurrent/multi-tab bypass of 5 msgs / 10s.
      const reservation = rateLimiter.tryReserve(req.user.id);
      if (!reservation.allowed) {
        res.setHeader('Retry-After', String(reservation.retryAfterSeconds));
        res.status(429).json({
          error: `Rate limit exceeded. Please wait ${reservation.retryAfterSeconds}s before sending another message.`,
          retryAfterSeconds: reservation.retryAfterSeconds,
        });
        return;
      }

      try {
        const message = await chatService.postMessage({
          userId: req.user.id,
          matchId,
          text: parsed.data.text,
        });
        res.status(201).json({ message });
      } catch (error) {
        if (error instanceof AppError) {
          // Release quota on 404 or 503 (provider outage isn't user spam).
          // Keep quota reserved on 422 (blocked abuse still consumes user's slot).
          if (error.statusCode === 404 || error.statusCode === 503) {
            reservation.release();
          }
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        reservation.release();
        next(error);
      }
    },

    async getHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }

      const parsedQuery = chatHistoryQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        res.status(400).json({ error: formatZodError(parsedQuery.error.issues) });
        return;
      }

      try {
        const result = await chatService.getHistory({
          matchId,
          before: parsedQuery.data.before,
          limit: parsedQuery.data.limit,
        });
        res.status(200).json(result);
      } catch (error) {
        if (error instanceof AppError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        next(error);
      }
    },
  };
}
