import { env } from '../config/env';

export interface RateLimitReservation {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
  release: () => void;
}

/**
 * Synchronous, atomic rolling-window per-user rate limiter.
 * Default official AccioJob M5 rule: max 5 messages per authenticated user per 10 seconds.
 *
 * Because reservation happens synchronously before any async moderation/DB work,
 * concurrent requests and multiple browser tabs for the same user cannot bypass the limit.
 * Single-instance note: horizontal scaling requires backing this with Redis sorted sets.
 */
export class RollingChatRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly timestampsByUser = new Map<string, number[]>();

  constructor(options?: { maxRequests?: number; windowMs?: number }) {
    this.maxRequests = options?.maxRequests ?? env.chatRateLimitMax;
    this.windowMs = options?.windowMs ?? env.chatRateLimitWindowMs;
  }

  tryReserve(userId: string, nowMs: number = Date.now()): RateLimitReservation {
    const cutoff = nowMs - this.windowMs;
    const existing = this.timestampsByUser.get(userId) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      const oldest = active[0];
      const retryAfterMs = Math.max(1, oldest + this.windowMs - nowMs);
      this.timestampsByUser.set(userId, active);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        remaining: 0,
        release: () => undefined,
      };
    }

    active.push(nowMs);
    this.timestampsByUser.set(userId, active);
    let released = false;

    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, this.maxRequests - active.length),
      release: () => {
        if (released) {
          return;
        }
        released = true;
        const list = this.timestampsByUser.get(userId);
        if (!list) {
          return;
        }
        const idx = list.indexOf(nowMs);
        if (idx >= 0) {
          list.splice(idx, 1);
        }
        if (list.length === 0) {
          this.timestampsByUser.delete(userId);
        }
      },
    };
  }

  clear(): void {
    this.timestampsByUser.clear();
  }
}
