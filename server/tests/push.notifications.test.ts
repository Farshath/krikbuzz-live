import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as realWebPush from 'web-push';
import {
  buildWicketNotificationPayload,
  isTrustedPushEndpoint,
  PushNotificationService,
  pushSubscriptionSchema,
  type PushRepository,
  type StoredPushSubscription,
  type WebPushSender,
} from '../src/services/push.service';
import type { BallEventDTO } from '../src/types/cricket';

function makeBall(overrides: Partial<BallEventDTO> = {}): BallEventDTO {
  return {
    type: 'ball',
    seq: 120,
    matchId: 'demo',
    cycleNumber: 5,
    innings: 1,
    over: 15,
    ball: 4,
    batter: 'Arjun Nair',
    nonStriker: 'Karthik Rao',
    bowler: 'Rohan Sharma',
    batterRuns: 0,
    extraRuns: 0,
    totalRuns: 0,
    extraType: 'NONE',
    isLegal: true,
    isFreeHit: false,
    isWicket: true,
    wicketType: 'CAUGHT',
    dismissedPlayer: 'Arjun Nair',
    scoreAfter: { runs: 142, wickets: 4, legalBalls: 94, overs: '15.4' },
    timestamp: '2026-12-27T12:00:00.000Z',
    ...overrides,
  };
}

function makeMemoryPushRepo() {
  const rows = new Map<string, StoredPushSubscription>();
  let nextId = 1;
  const repo: PushRepository = {
    async claimOrUpdateSubscription({ userId, matchId, endpoint, p256dh, auth }) {
      const existing = [...rows.values()].find((r) => r.endpoint === endpoint);
      if (existing) {
        if (existing.userId !== userId) return null;
        const updated = { ...existing, matchId, p256dh, auth };
        rows.set(existing.id, updated);
        return { id: existing.id };
      }
      const id = `sub-${nextId++}`;
      rows.set(id, { id, userId, matchId, endpoint, p256dh, auth });
      return { id };
    },
    async removeSubscription({ userId, matchId, endpoint }) {
      const existing = [...rows.values()].find(
        (r) => r.endpoint === endpoint && r.userId === userId && r.matchId === matchId,
      );
      if (!existing) return false;
      rows.delete(existing.id);
      return true;
    },
    async hasSubscription({ userId, matchId, endpoint }) {
      return [...rows.values()].some(
        (r) => r.userId === userId && r.matchId === matchId && (!endpoint || r.endpoint === endpoint),
      );
    },
    async listByMatch(matchId) {
      return [...rows.values()].filter((r) => r.matchId === matchId);
    },
    async deleteById(id) {
      rows.delete(id);
    },
  };
  return { repo, rows };
}

describe('Phase 11F — Wicket Web Push Notifications', () => {
  it('allows only trusted HTTPS push provider endpoints and blocks SSRF targets', () => {
    expect(isTrustedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc123def456')).toBe(true);
    expect(isTrustedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/xyz')).toBe(true);
    expect(isTrustedPushEndpoint('https://web.push.apple.com/abc123')).toBe(true);

    expect(isTrustedPushEndpoint('http://fcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isTrustedPushEndpoint('https://localhost:5000/internal')).toBe(false);
    expect(isTrustedPushEndpoint('https://127.0.0.1/admin')).toBe(false);
    expect(isTrustedPushEndpoint('https://evil.example.com/hook')).toBe(false);
    expect(isTrustedPushEndpoint('https://user:pass@fcm.googleapis.com/send')).toBe(false);

    expect(
      pushSubscriptionSchema.safeParse({
        endpoint: 'https://fcm.googleapis.com/fcm/send/valid-endpoint-token',
        keys: { p256dh: 'valid-p256dh-key-material-1234', auth: 'valid-auth-1234' },
      }).success,
    ).toBe(true);
    expect(
      pushSubscriptionSchema.safeParse({
        endpoint: 'https://evil.example.com/hook',
        keys: { p256dh: 'valid-p256dh-key-material-1234', auth: 'valid-auth-1234' },
      }).success,
    ).toBe(false);
  });

  it('builds accurate wicket payloads including non-striker run-outs and ignores non-wickets', () => {
    expect(buildWicketNotificationPayload(makeBall({ isWicket: false }))).toBeNull();

    const runOut = buildWicketNotificationPayload(
      makeBall({
        batter: 'Arjun Nair',
        nonStriker: 'Karthik Rao',
        dismissedPlayer: 'Karthik Rao',
        wicketType: 'RUN_OUT',
      }),
      'Chennai Strikers',
    );
    expect(runOut).not.toBeNull();
    expect(runOut!.title).toBe('WICKET! Chennai Strikers');
    expect(runOut!.body).toContain('Karthik Rao is out (run out)!');
    expect(runOut!.body).toContain('142/4 after 15.4 overs.');
    expect(runOut!.tag).toBe('wicket-demo-5-120');
  });

  it('enforces subscription ownership, duplicate prevention, cooldown, dedup, and 404/410 cleanup', async () => {
    const { repo, rows } = makeMemoryPushRepo();
    let nowMs = 1_000_000;

    const sendMock = vi.fn<WebPushSender['send']>(async (sub) => {
      if (sub.endpoint.includes('expired')) {
        const err = new Error('Gone') as Error & { statusCode?: number };
        err.statusCode = 410;
        throw err;
      }
      if (sub.endpoint.includes('transient-fail')) {
        const err = new Error('Server error') as Error & { statusCode?: number };
        err.statusCode = 500;
        throw err;
      }
    });

    const service = new PushNotificationService({
      repository: repo,
      sender: { send: sendMock },
      enabled: true,
      cooldownMs: 60_000,
      nowFn: () => nowMs,
    });

    await service.subscribe('user-1', 'demo', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/active-sub-12345',
      keys: { p256dh: 'p256dh-key-1234567890', auth: 'auth-123456' },
    });
    // Duplicate endpoint updates in place instead of creating a second row.
    await service.subscribe('user-1', 'demo', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/active-sub-12345',
      keys: { p256dh: 'p256dh-key-updated123', auth: 'auth-123456' },
    });
    await service.subscribe('user-2', 'demo', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/expired-sub-12345',
      keys: { p256dh: 'p256dh-key-2234567890', auth: 'auth-223456' },
    });
    await service.subscribe('user-3', 'demo', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/transient-fail-sub',
      keys: { p256dh: 'p256dh-key-3234567890', auth: 'auth-323456' },
    });
    expect(rows.size).toBe(3);

    // Ownership check: user-2 cannot remove or take over user-1's subscription.
    expect(
      await service.unsubscribe('user-2', 'demo', 'https://fcm.googleapis.com/fcm/send/active-sub-12345'),
    ).toEqual({ removed: false });
    expect(
      await service.subscribe('user-2', 'demo', {
        endpoint: 'https://fcm.googleapis.com/fcm/send/active-sub-12345',
        keys: { p256dh: 'hijack-attempt-123456', auth: 'auth-hijack' },
      }),
    ).toEqual({ subscribed: false, reason: 'forbidden' });

    // Concurrent race on a fresh endpoint: exactly ONE user succeeds, the other gets forbidden.
    const sharedEndpoint = 'https://fcm.googleapis.com/fcm/send/race-endpoint-99999';
    const [raceA, raceB] = await Promise.all([
      service.subscribe('user-10', 'demo', {
        endpoint: sharedEndpoint,
        keys: { p256dh: 'p256dh-race-10000000', auth: 'auth-10000' },
      }),
      service.subscribe('user-20', 'demo', {
        endpoint: sharedEndpoint,
        keys: { p256dh: 'p256dh-race-20000000', auth: 'auth-20000' },
      }),
    ]);
    expect([raceA.subscribed, raceB.subscribed].sort()).toEqual([false, true]);

    // First wicket sends to 4 (active + race winner + expired + transient-fail):
    // 2 ok, 1 removed (410), 1 failed (500).
    const r1 = await service.notifyWicket(makeBall({ seq: 100 }), 'Chennai Strikers');
    expect(r1).toEqual({ sent: 2, removed: 1, failed: 1 });
    expect(rows.size).toBe(3);

    // Duplicate seq skipped.
    expect((await service.notifyWicket(makeBall({ seq: 100 }))).skipped).toBe('duplicate');

    // Cooldown skips rapid consecutive wickets.
    nowMs += 5_000;
    expect((await service.notifyWicket(makeBall({ seq: 101 }))).skipped).toBe('cooldown');

    // After cooldown passes, next wicket delivers cleanly (2 active subs).
    nowMs += 65_000;
    const r2 = await service.notifyWicket(makeBall({ seq: 102 }), 'Chennai Strikers');
    expect(r2.sent).toBe(2);
  });

  it('resolves the actual batting team name once per wicket (never per subscriber)', async () => {
    const { repo } = makeMemoryPushRepo();
    const resolveTeam = vi.fn(async () => 'Mumbai Titans');
    const sentPayloads: string[] = [];
    const service = new PushNotificationService({
      repository: repo,
      sender: {
        async send(_sub, payload) {
          sentPayloads.push(payload);
        },
      },
      resolveBattingTeamName: resolveTeam,
      enabled: true,
      cooldownMs: 0,
    });

    await service.subscribe('user-1', 'demo', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/team-sub-11111',
      keys: { p256dh: 'p256dh-team-111111111', auth: 'auth-11111' },
    });
    await service.subscribe('user-2', 'demo', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/team-sub-22222',
      keys: { p256dh: 'p256dh-team-222222222', auth: 'auth-22222' },
    });

    await service.notifyWicket(
      makeBall({ seq: 200, dismissedPlayer: 'Aryan Kulkarni', wicketType: 'CAUGHT' }),
    );
    expect(resolveTeam).toHaveBeenCalledTimes(1);
    expect(sentPayloads).toHaveLength(2);
    const parsed = JSON.parse(sentPayloads[0]) as { title: string; body: string };
    expect(parsed.title).toBe('WICKET! Mumbai Titans');
    expect(parsed.body).toContain('Aryan Kulkarni is out (caught)! Mumbai Titans 142/4 after 15.4 overs.');
  });

  it('skips delivery cleanly when push notifications are disabled', async () => {
    const { repo } = makeMemoryPushRepo();
    const sendMock = vi.fn<WebPushSender['send']>();
    const service = new PushNotificationService({
      repository: repo,
      sender: { send: sendMock },
      enabled: false,
    });
    expect((await service.notifyWicket(makeBall())).skipped).toBe('disabled');
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('extends existing Service Worker v5 with push/notificationclick and /push cache exclusion', () => {
    const sw = fs.readFileSync(path.resolve(__dirname, '../../client/public/sw.js'), 'utf8');
    expect(sw).toContain("const CACHE_VERSION = 'v5';");
    expect(sw).toContain("addEventListener('push'");
    expect(sw).toContain("addEventListener('notificationclick'");
    expect(sw).toContain('|push)');
    expect(sw).toContain('showNotification');
  });

  it('supports one user with two independent devices (laptop + mobile) for status, delivery, and unsubscribe', async () => {
    const { repo, rows } = makeMemoryPushRepo();
    const delivered: string[] = [];
    const service = new PushNotificationService({
      repository: repo,
      sender: {
        async send(sub) {
          delivered.push(sub.endpoint);
        },
      },
      resolveBattingTeamName: async () => 'Mumbai Titans',
      enabled: true,
      cooldownMs: 0,
    });

    const laptopEndpoint = 'https://fcm.googleapis.com/fcm/send/laptop-device-111';
    const mobileEndpoint = 'https://fcm.googleapis.com/fcm/send/mobile-device-222';

    // Subscribe laptop only.
    await service.subscribe('user-1', 'demo', {
      endpoint: laptopEndpoint,
      keys: { p256dh: 'p256dh-laptop-11111111', auth: 'auth-laptop' },
    });

    // Device-specific status: laptop=true, mobile=false (same account!).
    expect(await service.getStatus('user-1', 'demo', laptopEndpoint)).toEqual({
      enabled: true,
      subscribed: true,
    });
    expect(await service.getStatus('user-1', 'demo', mobileEndpoint)).toEqual({
      enabled: true,
      subscribed: false,
    });

    // Subscribe mobile too — must NOT overwrite laptop row.
    await service.subscribe('user-1', 'demo', {
      endpoint: mobileEndpoint,
      keys: { p256dh: 'p256dh-mobile-22222222', auth: 'auth-mobile' },
    });
    expect(rows.size).toBe(2);

    // Same wicket reaches BOTH devices.
    const delivery = await service.notifyWicket(makeBall({ seq: 300 }));
    expect(delivery).toEqual({ sent: 2, removed: 0, failed: 0 });
    expect(delivered).toContain(laptopEndpoint);
    expect(delivered).toContain(mobileEndpoint);

    // Unsubscribing mobile preserves laptop subscription.
    expect(await service.unsubscribe('user-1', 'demo', mobileEndpoint)).toEqual({ removed: true });
    expect(await service.getStatus('user-1', 'demo', laptopEndpoint)).toEqual({
      enabled: true,
      subscribed: true,
    });
    expect(await service.getStatus('user-1', 'demo', mobileEndpoint)).toEqual({
      enabled: true,
      subscribed: false,
    });
  });

  it('exposes real web-push named runtime functions without default-import interop failure', () => {
    expect(typeof realWebPush.generateVAPIDKeys).toBe('function');
    expect(typeof realWebPush.setVapidDetails).toBe('function');
    expect(typeof realWebPush.sendNotification).toBe('function');
  });
});
