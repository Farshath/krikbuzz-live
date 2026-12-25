import { Router } from 'express';
import { createMatchController, type MatchControllerDeps } from '../controllers/match.controller';
import { createSimulatorController } from '../controllers/simulator.controller';
import { createRequireAuth } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/role.middleware';
import { createAuthService, type AuthService } from '../services/auth.service';
import { createSimulatorService, type SimulatorService } from '../services/simulator.service';

export interface MatchRouterOptions extends MatchControllerDeps {
  simulatorService?: SimulatorService;
  authService?: AuthService;
}

export function createMatchRouter(options: MatchRouterOptions = {}): Router {
  const router = Router();
  const matchController = createMatchController(options);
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

  // Admin-only single-delivery simulation endpoint (uses the same transactional engine).
  router.post(
    '/:id/simulate',
    requireAuth,
    requireRole('admin'),
    (req, res, next) => void simulatorController.simulateOne(req, res, next),
  );

  return router;
}
