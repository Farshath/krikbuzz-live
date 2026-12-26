import type { NextFunction, Request, Response } from 'express';
import { createPredictionService, type PredictionService } from '../services/prediction.service';
import { AppError } from '../types/auth';
import { createPredictionSchema } from '../validators/prediction.schema';

function formatZodError(issues: Array<{ path: (string | number)[]; message: string }>): string {
  const first = issues[0];
  if (!first) {
    return 'Invalid request payload';
  }
  const field = first.path.join('.');
  return field ? `${field}: ${first.message}` : first.message;
}

export function createPredictionController(
  predictionService: PredictionService = createPredictionService(),
) {
  return {
    async submitPrediction(req: Request, res: Response, next: NextFunction): Promise<void> {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }

      const parsed = createPredictionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: formatZodError(parsed.error.issues) });
        return;
      }

      try {
        // User identity is ALWAYS derived from req.user.id.
        const prediction = await predictionService.submitPrediction(
          req.user.id,
          matchId,
          parsed.data,
        );
        res.status(201).json({ prediction });
      } catch (error) {
        if (error instanceof AppError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        next(error);
      }
    },

    async getMyPredictions(req: Request, res: Response, next: NextFunction): Promise<void> {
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
        const result = await predictionService.getMyPredictions(req.user.id, matchId);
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
