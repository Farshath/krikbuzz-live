import { rateLimit } from 'express-rate-limit';
import { Router } from 'express';
import { createAskMatchController } from '../controllers/askMatch.controller';
import { createChatController } from '../controllers/chat.controller';
import { createCommentaryController } from '../controllers/commentary.controller';
import { createLeaderboardController } from '../controllers/leaderboard.controller';
import { createMatchController, type MatchControllerDeps } from '../controllers/match.controller';
import { createPredictionController } from '../controllers/prediction.controller';
import { createSimulatorController } from '../controllers/simulator.controller';
import { createRequireAuth } from '../middleware/auth.middleware';
import { RollingChatRateLimiter } from '../middleware/chatRateLimit.middleware';
import { requireRole } from '../middleware/role.middleware';
import { createAuthService, type AuthService } from '../services/auth.service';
import { createChatService, type ChatService } from '../services/chat.service';
import { InningsSummaryService } from '../services/inningsSummary.service';
import { createLeaderboardService, type LeaderboardService } from '../services/leaderboard.service';
import { createPredictionService, type PredictionService } from '../services/prediction.service';
import { PushNotificationService, pushSubscriptionSchema } from '../services/push.service';
import { createSimulatorService, type SimulatorService } from '../services/simulator.service';

export interface MatchRouterOptions extends MatchControllerDeps {
  simulatorService?: SimulatorService;
  leaderboardService?: LeaderboardService;
  predictionService?: PredictionService;
  chatService?: ChatService;
  chatRateLimiter?: RollingChatRateLimiter;
  authService?: AuthService;
}

export function createMatchRouter(options: MatchRouterOptions = {}): Router {
  const router = Router();
  const matchController = createMatchController(options);
  const leaderboardController = createLeaderboardController(
    options.leaderboardService ?? createLeaderboardService(),
  );
  const predictionController = createPredictionController(
    options.predictionService ?? createPredictionService(),
  );
  const chatController = createChatController(
    options.chatService ?? createChatService(),
    options.chatRateLimiter ?? new RollingChatRateLimiter(),
  );
  const commentaryController = createCommentaryController();
  const askMatchController = createAskMatchController();
  const askRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many questions. Please wait a moment before asking again.' },
  });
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

  // Required public live leaderboard endpoint (official M4 prediction game rankings by default).
  router.get(
    '/:id/leaderboard',
    (req, res, next) => void leaderboardController.getLeaderboard(req, res, next),
  );

  // Official M4 authenticated over prediction endpoints.
  router.get(
    '/:id/predictions/me',
    requireAuth,
    (req, res, next) => void predictionController.getMyPredictions(req, res, next),
  );
  router.post(
    '/:id/predictions',
    requireAuth,
    (req, res, next) => void predictionController.submitPrediction(req, res, next),
  );

  // Official M5 real-time fan chat endpoints (moderation + 5 msgs / 10s rate limit).
  router.get('/:id/chat', (req, res, next) => void chatController.getHistory(req, res, next));
  router.post(
    '/:id/chat',
    requireAuth,
    (req, res, next) => void chatController.postMessage(req, res, next),
  );

  // Official M6 grounded AI ball-by-ball commentary read endpoint (recovery without polling).
  router.get(
    '/:id/commentary',
    (req, res, next) => void commentaryController.listByMatch(req, res, next),
  );

  // G2 AI / Factual innings summaries with three highlights.
  const inningsSummaryService = new InningsSummaryService();
  router.get('/:id/summaries', async (req, res, next) => {
    try {
      const rawId = req.params.id;
      const matchId = typeof rawId === 'string' ? rawId.trim() : '';
      if (!matchId || matchId.length > 64) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }
      const rawLimit = Number(req.query.limit ?? 6);
      const limit = Number.isFinite(rawLimit) ? Math.min(20, Math.max(1, Math.floor(rawLimit))) : 6;
      const items = await inningsSummaryService.listByMatch(matchId, limit);
      res.status(200).json({ matchId, items });
    } catch (error) {
      next(error);
    }
  });

  // Phase 11F — Wicket Web Push subscription management (VAPID).
  const pushService = new PushNotificationService();
  const pushRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 15,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many notification requests. Please wait a moment.' },
  });
  router.get('/:id/push/key', (_req, res) => {
    res.status(200).json(pushService.getPublicConfig());
  });
  router.get('/:id/push/status', requireAuth, async (req, res, next) => {
    try {
      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      const userId = req.user?.id;
      if (!matchId || !userId) {
        res.status(400).json({ error: 'Invalid request' });
        return;
      }
      const status = await pushService.getStatus(userId, matchId);
      res.status(200).json(status);
    } catch (error) {
      next(error);
    }
  });
  // Device-specific status check: endpoint is passed in POST body (never query string/logs).
  router.post('/:id/push/status', pushRateLimiter, requireAuth, async (req, res, next) => {
    try {
      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      const userId = req.user?.id;
      const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
      if (!matchId || !userId || !endpoint) {
        res.status(400).json({ error: 'Invalid status request' });
        return;
      }
      const status = await pushService.getStatus(userId, matchId, endpoint);
      res.status(200).json(status);
    } catch (error) {
      next(error);
    }
  });
  router.post('/:id/push/subscribe', pushRateLimiter, requireAuth, async (req, res, next) => {
    try {
      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      const userId = req.user?.id;
      if (!matchId || matchId.length > 64 || !userId) {
        res.status(400).json({ error: 'Invalid match ID' });
        return;
      }
      const parsed = pushSubscriptionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid push subscription payload' });
        return;
      }
      const result = await pushService.subscribe(userId, matchId, parsed.data);
      if (!result.subscribed) {
        res.status(403).json({ error: 'This push subscription belongs to another account' });
        return;
      }
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });
  router.delete('/:id/push/subscribe', pushRateLimiter, requireAuth, async (req, res, next) => {
    try {
      const matchId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      const userId = req.user?.id;
      const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
      if (!matchId || !userId || !endpoint) {
        res.status(400).json({ error: 'Invalid unsubscribe request' });
        return;
      }
      const result = await pushService.unsubscribe(userId, matchId, endpoint);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  // Official M6 grounded Ask the Match AI endpoint (public so evaluation works cleanly).
  router.post(
    '/:id/ask',
    askRateLimiter,
    (req, res, next) => void askMatchController.ask(req, res, next),
  );

  // Authenticated optional Phase 7A free fan achievement participation endpoints.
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
