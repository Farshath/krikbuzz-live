import type { NextFunction, Request, Response } from 'express';
import { createLeaderboardService, type LeaderboardService } from '../services/leaderboard.service';
import { AppError } from '../types/auth';
import { leaderboardQuerySchema, participationSchema } from '../validators/leaderboard.schema';

function formatZodError(issues: Array<{ path: (string | number)[]; message: string }>): string {
  const first = issues[0];
  if (!first) {
    return 'Invalid request payload';
  }
  const field = first.path.join('.');
  return field ? `${field}: ${first.message}` : first.message;
}

export function createLeaderboardController(
  leaderboardService: LeaderboardService = createLeaderboardService(),
) {
  return {
    async getLeaderboard(req: Request, res: Response, next: NextFunction): Promise<void> {
      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }

      const parsedQuery = leaderboardQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        res.status(400).json({ error: formatZodError(parsedQuery.error.issues) });
        return;
      }

      try {
        const leaderboard = await leaderboardService.getLeaderboard(matchId, parsedQuery.data);
        res.status(200).json(leaderboard);
      } catch (error) {
        if (error instanceof AppError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        next(error);
      }
    },

    async getMyParticipation(req: Request, res: Response, next: NextFunction): Promise<void> {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }

      try {
        const result = await leaderboardService.getMyParticipation(req.user.id, matchId);
        res.status(200).json(result);
      } catch (error) {
        if (error instanceof AppError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        next(error);
      }
    },

    async recordParticipation(req: Request, res: Response, next: NextFunction): Promise<void> {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }

      const parsed = participationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: formatZodError(parsed.error.issues) });
        return;
      }

      try {
        // User identity is ALWAYS derived from req.user.id (never from request body).
        const result = await leaderboardService.recordParticipation(
          req.user.id,
          matchId,
          parsed.data,
        );
        res.status(201).json(result);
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
