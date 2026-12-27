import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { createAskMatchService, type AskMatchService } from '../services/askMatch.service';
import { AppError } from '../types/auth';

const askBodySchema = z
  .object({
    question: z
      .string({ required_error: 'question is required' })
      .trim()
      .min(1, 'question cannot be empty')
      .max(250, 'question must be 250 characters or fewer'),
  })
  .strict();

export function createAskMatchController(
  service: AskMatchService = createAskMatchService(),
) {
  return {
    async ask(req: Request, res: Response, next: NextFunction): Promise<void> {
      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }

      const parsed = askBodySchema.safeParse(req.body);
      if (!parsed.success) {
        const first = parsed.error.issues[0];
        res.status(400).json({ error: first?.message ?? 'Invalid question payload' });
        return;
      }

      try {
        const result = await service.ask(matchId, parsed.data.question);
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
