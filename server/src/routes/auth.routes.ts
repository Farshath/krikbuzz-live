import { Router, type RequestHandler } from 'express';
import { createAuthController } from '../controllers/auth.controller';
import { createRequireAuth } from '../middleware/auth.middleware';
import { createAuthRateLimiter, type AuthRateLimitOptions } from '../middleware/rateLimit.middleware';
import { requireRole } from '../middleware/role.middleware';
import { createAuthService, type AuthService } from '../services/auth.service';

export interface AuthRouterOptions {
  authService?: AuthService;
  rateLimitOptions?: AuthRateLimitOptions;
  rateLimiter?: RequestHandler;
}

export function createAuthRouter(options: AuthRouterOptions = {}): Router {
  const router = Router();
  const authService = options.authService ?? createAuthService();
  const controller = createAuthController(authService);
  const requireAuth = createRequireAuth(authService);
  const rateLimiter = options.rateLimiter ?? createAuthRateLimiter(options.rateLimitOptions);

  router.post('/signup', rateLimiter, (req, res, next) => void controller.signup(req, res, next));
  router.post('/login', rateLimiter, (req, res, next) => void controller.login(req, res, next));
  router.post('/refresh', rateLimiter, (req, res, next) => void controller.refresh(req, res, next));
  router.post('/logout', (req, res, next) => void controller.logout(req, res, next));
  router.get('/me', requireAuth, (req, res) => controller.me(req, res));

  return router;
}

export function createAdminRouter(options: AuthRouterOptions = {}): Router {
  const router = Router();
  const authService = options.authService ?? createAuthService();
  const controller = createAuthController(authService);
  const requireAuth = createRequireAuth(authService);

  // Admin verification endpoint. Reusable pattern for future POST /api/matches/:id/simulate.
  router.get('/status', requireAuth, requireRole('admin'), (req, res) =>
    controller.adminStatus(req, res),
  );

  return router;
}
