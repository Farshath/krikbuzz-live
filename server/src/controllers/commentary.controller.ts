import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { getPrismaClient } from '../config/database';
import { createCommentaryControllerDeps } from '../services/commentary.service';

const querySchema = z.object({
  since: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export interface CommentaryControllerDeps {
  commentaryService?: ReturnType<typeof createCommentaryControllerDeps>;
  matchExists?: (matchId: string) => Promise<boolean>;
}

export function createCommentaryController(deps: CommentaryControllerDeps = {}) {
  const service = deps.commentaryService ?? createCommentaryControllerDeps();
  const checkMatchExists =
    deps.matchExists ??
    (async (matchId: string) => {
      const match = await getPrismaClient().match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      return match !== null;
    });

  return {
    async listByMatch(req: Request, res: Response, next: NextFunction): Promise<void> {
      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }

      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid query parameters' });
        return;
      }

      try {
        const exists = await checkMatchExists(matchId);
        if (!exists) {
          res.status(404).json({ error: 'Match not found' });
          return;
        }

        const items = await service.listByMatch(
          matchId,
          parsed.data.since,
          parsed.data.limit,
        );
        res.status(200).json({
          matchId,
          items,
        });
      } catch (error) {
        next(error);
      }
    },
  };
}
