import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { createAuthService, type AuthService } from '../services/auth.service';
import { AppError } from '../types/auth';
import {
  clearAuthCookies,
  parseCookies,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
} from '../utils/cookies';
import { loginSchema, signupSchema } from '../validators/auth.schema';

function formatZodError(issues: Array<{ path: (string | number)[]; message: string }>): string {
  const firstIssue = issues[0];
  if (!firstIssue) {
    return 'Invalid request payload';
  }
  const field = firstIssue.path.join('.');
  return field ? `${field}: ${firstIssue.message}` : firstIssue.message;
}

function getCookieSettings() {
  return {
    secure: env.isProduction,
    sameSite: env.cookieSameSite,
    maxAgeMs: env.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
  };
}

/**
 * Defense-in-depth CSRF check for cookie-authenticated endpoints (/refresh, /logout).
 * Allows requests with no Origin/Referer (CLI/server-to-server) and validates browser origins.
 */
function isOriginAllowed(req: Request): boolean {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim().length > 0) {
    return env.allowedOrigins.includes(origin.trim());
  }

  const referer = req.headers.referer;
  if (typeof referer === 'string' && referer.trim().length > 0) {
    try {
      const refOrigin = new URL(referer).origin;
      return env.allowedOrigins.includes(refOrigin);
    } catch {
      return false;
    }
  }

  return true;
}

export function createAuthController(authService: AuthService = createAuthService()) {
  return {
    async signup(req: Request, res: Response, next: NextFunction): Promise<void> {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: formatZodError(parsed.error.issues) });
        return;
      }

      try {
        const result = await authService.signupWithSession(parsed.data);
        setAuthCookies(res, result.refreshToken, getCookieSettings());
        res.status(201).json({ token: result.token, user: result.user });
      } catch (error) {
        if (error instanceof AppError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        next(error);
      }
    },

    async login(req: Request, res: Response, next: NextFunction): Promise<void> {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: formatZodError(parsed.error.issues) });
        return;
      }

      try {
        const result = await authService.loginWithSession(parsed.data);
        setAuthCookies(res, result.refreshToken, getCookieSettings());
        res.status(200).json({ token: result.token, user: result.user });
      } catch (error) {
        if (error instanceof AppError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        next(error);
      }
    },

    async refresh(req: Request, res: Response, next: NextFunction): Promise<void> {
      if (!isOriginAllowed(req)) {
        res.status(403).json({ error: 'Cross-site request rejected' });
        return;
      }

      const cookies = parseCookies(req.headers.cookie);
      const rawRefreshToken = cookies[REFRESH_COOKIE_NAME];
      if (!rawRefreshToken) {
        clearAuthCookies(res, getCookieSettings());
        res.status(401).json({ error: 'No active session found' });
        return;
      }

      try {
        const result = await authService.refreshSession(rawRefreshToken);
        setAuthCookies(res, result.refreshToken, getCookieSettings());
        res.status(200).json({ token: result.token, user: result.user });
      } catch (error) {
        if (error instanceof AppError) {
          clearAuthCookies(res, getCookieSettings());
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        next(error);
      }
    },

    async logout(req: Request, res: Response, next: NextFunction): Promise<void> {
      if (!isOriginAllowed(req)) {
        res.status(403).json({ error: 'Cross-site request rejected' });
        return;
      }

      const cookies = parseCookies(req.headers.cookie);
      const rawRefreshToken = cookies[REFRESH_COOKIE_NAME];

      try {
        await authService.logoutSession(rawRefreshToken);
        clearAuthCookies(res, getCookieSettings());
        res.status(200).json({ ok: true });
      } catch (error) {
        next(error);
      }
    },

    me(req: Request, res: Response): void {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      res.status(200).json({ user: req.user });
    },

    adminStatus(req: Request, res: Response): void {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      res.status(200).json({
        status: 'ok',
        message: 'Admin access verified',
        user: req.user,
      });
    },
  };
}
