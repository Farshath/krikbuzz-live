import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';

interface HttpError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

function isJsonSyntaxError(err: HttpError): boolean {
  return err instanceof SyntaxError && err.status === 400 && 'body' in err;
}

export function errorHandler(
  err: HttpError,
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (isJsonSyntaxError(err)) {
    res.status(400).json({ error: 'Invalid JSON payload' });
    return;
  }

  const rawStatus = err.statusCode ?? err.status;
  const statusCode =
    typeof rawStatus === 'number' && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;

  if (!env.isTest) {
    console.error(`[error] ${statusCode}: ${err.message}`);
  }

  const message = statusCode >= 500 ? 'Internal server error' : err.message || 'Request failed';
  res.status(statusCode).json({ error: message });
}
