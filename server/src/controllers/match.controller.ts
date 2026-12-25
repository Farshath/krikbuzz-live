import type { NextFunction, Request, Response } from 'express';
import { createBallService, type BallService } from '../services/ball.service';
import { createMatchService, type MatchService } from '../services/match.service';
import { createScoreboardService, type ScoreboardService } from '../services/scoreboard.service';
import { createScorecardService, type ScorecardService } from '../services/scorecard.service';
import { AppError } from '../types/auth';
import { sinceQuerySchema } from '../types/match';

export interface MatchControllerDeps {
  matchService?: MatchService;
  ballService?: BallService;
  scoreboardService?: ScoreboardService;
  scorecardService?: ScorecardService;
}

export function createMatchController(deps: MatchControllerDeps = {}) {
  const matchService = deps.matchService ?? createMatchService();
  const ballService = deps.ballService ?? createBallService();
  const scoreboardService = deps.scoreboardService ?? createScoreboardService();
  const scorecardService = deps.scorecardService ?? createScorecardService();

  return {
    async listMatches(_req: Request, res: Response, next: NextFunction): Promise<void> {
      try {
        const matches = await matchService.listMatches();
        res.status(200).json({ matches });
      } catch (error) {
        next(error);
      }
    },

    async getBalls(req: Request, res: Response, next: NextFunction): Promise<void> {
      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }

      const parsedQuery = sinceQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        res.status(400).json({ error: 'since must be a non-negative safe integer' });
        return;
      }

      try {
        const result = await ballService.getBallsSince(matchId, parsedQuery.data.since);
        res.status(200).json(result);
      } catch (error) {
        if (error instanceof AppError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        next(error);
      }
    },

    async getScoreboard(req: Request, res: Response, next: NextFunction): Promise<void> {
      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }

      try {
        const scoreboard = await scoreboardService.getScoreboard(matchId);
        res.status(200).json(scoreboard);
      } catch (error) {
        if (error instanceof AppError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        next(error);
      }
    },

    async getScorecard(req: Request, res: Response, next: NextFunction): Promise<void> {
      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }

      try {
        const scorecard = await scorecardService.getFullScorecard(matchId);
        res.status(200).json(scorecard);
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
