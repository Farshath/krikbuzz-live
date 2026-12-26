import { Router } from 'express';
import { createLeaderboardController } from '../controllers/leaderboard.controller';
import { createMatchController, type MatchControllerDeps } from '../controllers/match.controller';
import { createSimulatorController } from '../controllers/simulator.controller';
import { createRequireAuth } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/role.middleware';
import { createAuthService, type AuthService } from '../services/auth.service';
import { createLeaderboardService, type LeaderboardService } from '../services/leaderboard.service';
import { createSimulatorService, type SimulatorService } from '../services/simulator.service';

export interface MatchRouterOptions extends MatchControllerDeps {
  simulatorService?: SimulatorService;
  leaderboardService?: LeaderboardService;
  authService?: AuthService;
}

export function createMatchRouter(options: MatchRouterOptions = {}): Router {
  const router = Router();
  const matchController = createMatchController(options);
  const leaderboardController = createLeaderboardController(
    options.leaderboardService ?? createLeaderboardService(),
  );
  const simulatorController = createSimulatorController(
    options.simulatorService ?? createSimulatorService(),
  );
  const requireAuth = createRequireAuth(options.authService ?? createAuthService());

  router.get('/', (req, res, next) => void matchController.listMatches(req, res, next));
  router.get('/:id/balls', (req, res, next) => void matchController.getBalls(req, res, next));
  router.get(
    '/:id/scoreboard',
    (req, res, next) => void matchController.getScoreboard(req, res, next),
  );
  router.get(
    '/:id/scorecard',
    (req, res, next) => void matchController.getScorecard(req, res, next),
  );

  // Required public live leaderboard endpoint (never exposes private user details).
  router.get(
    '/:id/leaderboard',
    (req, res, next) => void leaderboardController.getLeaderboard(req, res, next),
  );

  // Authenticated free fan participation endpoints (server-assigned points only).
  router.get(
    '/:id/participation/me',
    requireAuth,
    (req, res, next) => void leaderboardController.getMyParticipation(req, res, next),
  );
  router.post(
    '/:id/participation',
    requireAuth,
    (req, res, next) => void leaderboardController.recordParticipation(req, res, next),
  );

  // Admin-only single-delivery simulation endpoint (uses the same transactional engine).
  router.post(
    '/:id/simulate',
    requireAuth,
    requireRole('admin'),
    (req, res, next) => void simulatorController.simulateOne(req, res, next),
  );

  return router;
}
