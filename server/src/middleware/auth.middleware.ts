import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { createAuthService, type AuthService } from '../services/auth.service';
import { verifyAuthToken } from '../utils/jwt';

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }

  const parts = authorizationHeader.split(' ');
  if (parts.length !== 2) {
    return null;
  }

  const [scheme, token] = parts;
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token || token.trim().length === 0) {
    return null;
  }

  return token.trim();
}

/**
 * Factory creating Express authentication middleware backed by the given AuthService.
 * Verifies the Bearer JWT strictly and fetches the live user & role from PostgreSQL.
 */
export function createRequireAuth(authService: AuthService = createAuthService()): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    let userId: string;
    try {
      const payload = verifyAuthToken(token);
      userId = payload.sub;
    } catch {
      res.status(401).json({ error: 'Invalid or expired token' });
      return;
    }

    try {
      const user = await authService.getCurrentUser(userId);
      if (!user) {
        res.status(401).json({ error: 'Invalid or expired token' });
        return;
      }

      req.user = user;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const requireAuth = createRequireAuth();
