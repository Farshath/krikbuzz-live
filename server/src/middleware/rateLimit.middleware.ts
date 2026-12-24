import { rateLimit } from 'express-rate-limit';

export interface AuthRateLimitOptions {
  windowMs?: number;
  limit?: number;
}

/**
 * Creates a rate limiter for public authentication endpoints (signup/login).
 * Helps mitigate credential stuffing and brute-force attacks.
 */
export function createAuthRateLimiter(options: AuthRateLimitOptions = {}) {
  return rateLimit({
    windowMs: options.windowMs ?? 15 * 60 * 1000,
    limit: options.limit ?? 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again later.' },
  });
}

export const authRateLimiter = createAuthRateLimiter();
