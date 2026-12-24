import type { NextFunction, Request, Response } from 'express';
import { createAuthService, type AuthService } from '../services/auth.service';
import { AppError } from '../types/auth';
import { loginSchema, signupSchema } from '../validators/auth.schema';

function formatZodError(issues: Array<{ path: (string | number)[]; message: string }>): string {
  const firstIssue = issues[0];
  if (!firstIssue) {
    return 'Invalid request payload';
  }
  const field = firstIssue.path.join('.');
  return field ? `${field}: ${firstIssue.message}` : firstIssue.message;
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
        const result = await authService.signup(parsed.data);
        res.status(201).json(result);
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
        const result = await authService.login(parsed.data);
        res.status(200).json(result);
      } catch (error) {
        if (error instanceof AppError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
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
