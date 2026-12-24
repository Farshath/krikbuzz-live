import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { PublicRole } from '../types/auth';

/**
 * Authorization middleware enforcing role-based access control on the server.
 * Always runs after requireAuth so req.user reflects the live database role.
 * Never trusts role claims from request bodies, query strings, or custom headers.
 */
export function requireRole(...allowedRoles: PublicRole[]): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'Forbidden: insufficient permissions' });
      return;
    }

    next();
  };
}
