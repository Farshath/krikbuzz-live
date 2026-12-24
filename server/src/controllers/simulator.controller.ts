import type { NextFunction, Request, Response } from 'express';
import { createSimulatorService, type SimulatorService } from '../services/simulator.service';
import { AppError } from '../types/auth';

export function createSimulatorController(
  simulatorService: SimulatorService = createSimulatorService(),
) {
  return {
    async simulateOne(req: Request, res: Response, next: NextFunction): Promise<void> {
      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }

      // Reject callers attempting to inject arbitrary sequence numbers or score overrides.
      if (
        req.body &&
        typeof req.body === 'object' &&
        !Array.isArray(req.body) &&
        Object.keys(req.body as Record<string, unknown>).length > 0
      ) {
        res.status(400).json({
          error: 'Manual sequence numbers and score overrides are not permitted',
        });
        return;
      }

      try {
        const delivery = await simulatorService.simulateOneDelivery(matchId);
        res.status(201).json(delivery);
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
