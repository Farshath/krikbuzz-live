import * as webPush from 'web-push';
import { z } from 'zod';
import { getPrismaClient } from '../config/database';
import { env } from '../config/env';
import type { BallEventDTO } from '../types/cricket';

/**
 * Trusted Web Push service host suffixes (SSRF prevention).
 * Only HTTPS endpoints hosted by established browser push services are accepted.
 */
const TRUSTED_PUSH_HOST_SUFFIXES = [
  '.googleapis.com', // Chrome / Chromium / Edge / Android FCM
  '.push.services.mozilla.com', // Firefox
  '.push.apple.com', // Safari / iOS
  '.notify.windows.com', // Legacy Edge WNS
];

export function isTrustedPushEndpoint(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) {
    return false;
  }
  return TRUSTED_PUSH_HOST_SUFFIXES.some(
    (suffix) => host === suffix.slice(1) || host.endsWith(suffix),
  );
}

export const pushSubscriptionSchema = z
  .object({
    endpoint: z
      .string()
      .trim()
      .min(20)
      .max(2048)
      .refine(isTrustedPushEndpoint, 'Untrusted or invalid push service endpoint'),
    keys: z
      .object({
        p256dh: z.string().trim().min(16).max(256),
        auth: z.string().trim().min(8).max(128),
      })
      .strict(),
  })
  .strict();

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export interface StoredPushSubscription {
  id: string;
  userId: string;
  matchId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushRepository {
  claimOrUpdateSubscription(input: {
    userId: string;
    matchId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
  }): Promise<{ id: string } | null>;
  removeSubscription(input: { userId: string; matchId: string; endpoint: string }): Promise<boolean>;
  hasSubscription(input: { userId: string; matchId: string; endpoint?: string }): Promise<boolean>;
  listByMatch(matchId: string): Promise<StoredPushSubscription[]>;
  deleteById(id: string): Promise<void>;
}

export function createPrismaPushRepository(): PushRepository {
  return {
    async claimOrUpdateSubscription({ userId, matchId, endpoint, p256dh, auth }) {
      const prisma = getPrismaClient();
      const newId = `push_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      // Single atomic conditional upsert: NEVER overwrites userId on conflict.
      // Returns null when another user already owns this endpoint (caller maps to HTTP 403).
      const rows = await prisma.$queryRaw<Array<{ id: string }>>`
        INSERT INTO "push_subscriptions" ("id", "userId", "matchId", "endpoint", "p256dh", "auth", "createdAt", "updatedAt")
        VALUES (${newId}, ${userId}, ${matchId}, ${endpoint}, ${p256dh}, ${auth}, NOW(), NOW())
        ON CONFLICT ("endpoint") DO UPDATE
          SET "matchId" = EXCLUDED."matchId",
              "p256dh" = EXCLUDED."p256dh",
              "auth" = EXCLUDED."auth",
              "updatedAt" = NOW()
        WHERE "push_subscriptions"."userId" = EXCLUDED."userId"
        RETURNING "id"
      `;
      return rows.length > 0 ? { id: rows[0].id } : null;
    },

    async removeSubscription({ userId, matchId, endpoint }) {
      const prisma = getPrismaClient();
      const deleted = await prisma.pushSubscription.deleteMany({
        where: { userId, matchId, endpoint },
      });
      return deleted.count > 0;
    },

    async hasSubscription({ userId, matchId, endpoint }) {
      const prisma = getPrismaClient();
      const row = await prisma.pushSubscription.findFirst({
        where: endpoint ? { userId, matchId, endpoint } : { userId, matchId },
        select: { id: true },
      });
      return row !== null;
    },

    async listByMatch(matchId) {
      const prisma = getPrismaClient();
      return prisma.pushSubscription.findMany({
        where: { matchId },
        select: { id: true, userId: true, matchId: true, endpoint: true, p256dh: true, auth: true },
      });
    },

    async deleteById(id) {
      const prisma = getPrismaClient();
      await prisma.pushSubscription.deleteMany({ where: { id } });
    },
  };
}

export interface WicketPushPayload {
  type: 'wicket';
  title: string;
  body: string;
  tag: string;
  url: string;
  seq: number;
  matchId: string;
  cycleNumber: number;
  innings: number;
}

export function buildWicketNotificationPayload(
  ball: BallEventDTO,
  battingTeamName = 'Batting Team',
): WicketPushPayload | null {
  if (!ball.isWicket) return null;
  const dismissed = ball.dismissedPlayer ?? ball.batter;
  const dismissalSuffix = ball.wicketType
    ? ` (${ball.wicketType.replace(/_/g, ' ').toLowerCase()})`
    : '';
  return {
    type: 'wicket',
    title: `WICKET! ${battingTeamName}`,
    body: `${dismissed} is out${dismissalSuffix}! ${battingTeamName} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} after ${ball.scoreAfter.overs} overs.`,
    tag: `wicket-${ball.matchId}-${ball.cycleNumber}-${ball.seq}`,
    url: `/match/${encodeURIComponent(ball.matchId)}`,
    seq: ball.seq,
    matchId: ball.matchId,
    cycleNumber: ball.cycleNumber,
    innings: ball.innings,
  };
}

export interface WebPushSender {
  send(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options: { TTL: number },
  ): Promise<void>;
}

export function isPushConfigured(): boolean {
  return (
    env.pushNotificationsEnabled &&
    Boolean(env.vapidPublicKey) &&
    Boolean(env.vapidPrivateKey) &&
    Boolean(env.vapidSubject)
  );
}

function createDefaultWebPushSender(): WebPushSender {
  let configured = false;
  return {
    async send(subscription, payload, options) {
      if (!configured) {
        webPush.setVapidDetails(env.vapidSubject, env.vapidPublicKey, env.vapidPrivateKey);
        configured = true;
      }
      await webPush.sendNotification(subscription, payload, options);
    },
  };
}

/**
 * Non-blocking, cooldown-guarded, bounded-concurrency Web Push dispatcher for wickets.
 * - Never blocks the simulator transaction or WebSocket fan-out.
 * - Never logs endpoints, encryption keys, or VAPID private keys.
 * - Automatically deletes expired subscriptions returning HTTP 404/410.
 */
export class PushNotificationService {
  private readonly repository: PushRepository;
  private readonly sender: WebPushSender;
  private readonly resolveBattingTeamName?: (ball: BallEventDTO) => Promise<string | null>;
  private readonly enabled: boolean;
  private readonly cooldownMs: number;
  private readonly maxConcurrent: number;
  private readonly ttlSeconds: number;
  private readonly nowFn: () => number;
  private readonly lastSentByMatch = new Map<string, number>();
  private readonly seenWicketSeqs = new Set<string>();
  private readonly maxSeenSeqs = 500;

  constructor(options: {
    repository?: PushRepository;
    sender?: WebPushSender;
    resolveBattingTeamName?: (ball: BallEventDTO) => Promise<string | null>;
    enabled?: boolean;
    cooldownMs?: number;
    maxConcurrent?: number;
    ttlSeconds?: number;
    nowFn?: () => number;
  } = {}) {
    this.repository = options.repository ?? createPrismaPushRepository();
    this.sender = options.sender ?? createDefaultWebPushSender();
    this.resolveBattingTeamName = options.resolveBattingTeamName;
    this.enabled = options.enabled ?? isPushConfigured();
    this.cooldownMs = Math.max(0, options.cooldownMs ?? env.pushNotificationCooldownMs);
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? 5);
    this.ttlSeconds = Math.max(10, Math.min(300, options.ttlSeconds ?? 60));
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  getPublicConfig(): { enabled: boolean; vapidPublicKey: string | null } {
    if (!this.enabled || !env.vapidPublicKey) {
      return { enabled: false, vapidPublicKey: null };
    }
    return { enabled: true, vapidPublicKey: env.vapidPublicKey };
  }

  async subscribe(
    userId: string,
    matchId: string,
    input: PushSubscriptionInput,
  ): Promise<{ subscribed: true } | { subscribed: false; reason: 'forbidden' }> {
    const saved = await this.repository.claimOrUpdateSubscription({
      userId,
      matchId,
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
    });
    if (!saved) {
      return { subscribed: false, reason: 'forbidden' };
    }
    return { subscribed: true };
  }

  async unsubscribe(userId: string, matchId: string, endpoint: string): Promise<{ removed: boolean }> {
    const removed = await this.repository.removeSubscription({ userId, matchId, endpoint });
    return { removed };
  }

  async getStatus(
    userId: string,
    matchId: string,
    endpoint?: string,
  ): Promise<{ enabled: boolean; subscribed: boolean }> {
    if (!this.enabled) return { enabled: false, subscribed: false };
    const subscribed = await this.repository.hasSubscription({ userId, matchId, endpoint });
    return { enabled: true, subscribed };
  }

  async notifyWicket(
    ball: BallEventDTO,
    battingTeamName = 'Batting Team',
  ): Promise<{ sent: number; removed: number; failed: number; skipped?: string }> {
    if (!this.enabled) return { sent: 0, removed: 0, failed: 0, skipped: 'disabled' };
    if (!ball.isWicket) return { sent: 0, removed: 0, failed: 0, skipped: 'not_wicket' };

    const seqKey = `${ball.matchId}:${ball.seq}`;
    if (this.seenWicketSeqs.has(seqKey)) {
      return { sent: 0, removed: 0, failed: 0, skipped: 'duplicate' };
    }

    const now = this.nowFn();
    const lastSent = this.lastSentByMatch.get(ball.matchId) ?? 0;
    if (this.cooldownMs > 0 && lastSent > 0 && now - lastSent < this.cooldownMs) {
      return { sent: 0, removed: 0, failed: 0, skipped: 'cooldown' };
    }

    this.seenWicketSeqs.add(seqKey);
    if (this.seenWicketSeqs.size > this.maxSeenSeqs) {
      const oldest = this.seenWicketSeqs.values().next().value;
      if (oldest) this.seenWicketSeqs.delete(oldest);
    }
    this.lastSentByMatch.set(ball.matchId, now);

    let resolvedTeamName = battingTeamName;
    if (this.resolveBattingTeamName) {
      try {
        const lookedUp = await this.resolveBattingTeamName(ball);
        if (lookedUp && lookedUp.trim().length > 0) {
          resolvedTeamName = lookedUp.trim();
        }
      } catch {
        // Keep safe fallback label if team lookup fails transiently.
      }
    }

    const payload = buildWicketNotificationPayload(ball, resolvedTeamName);
    if (!payload) return { sent: 0, removed: 0, failed: 0, skipped: 'not_wicket' };
    const serialized = JSON.stringify(payload);

    const subscriptions = await this.repository.listByMatch(ball.matchId);
    if (subscriptions.length === 0) return { sent: 0, removed: 0, failed: 0 };

    let sent = 0;
    let removed = 0;
    let failed = 0;

    // Bounded concurrency worker pool.
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < subscriptions.length) {
        const sub = subscriptions[cursor++];
        try {
          await this.sender.send(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            serialized,
            { TTL: this.ttlSeconds },
          );
          sent += 1;
        } catch (error) {
          const status = (error as { statusCode?: number })?.statusCode;
          if (status === 404 || status === 410) {
            await this.repository.deleteById(sub.id);
            removed += 1;
          } else {
            failed += 1;
          }
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(this.maxConcurrent, subscriptions.length) },
      () => worker(),
    );
    await Promise.all(workers);

    console.log(
      `[push] match=${ball.matchId} seq=${ball.seq} eligible=${subscriptions.length} sent=${sent} removed=${removed} failed=${failed}`,
    );

    return { sent, removed, failed };
  }
}
