import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formatOfflineTimestamp,
  isCacheablePublicRequest,
  isSensitiveApiPath,
  parseStoredOfflineSnapshot,
  shouldReplaceOfflineSnapshot,
} from '../../client/src/utils/offlineScorecard';

const CLIENT_PUBLIC_DIR = path.resolve(__dirname, '../../client/public');

function makeValidRecord(overrides: Record<string, unknown> = {}) {
  return {
    matchId: 'demo',
    cycleNumber: 12,
    lastSequence: 145,
    savedAt: '2026-12-27T10:30:00.000Z',
    snapshot: {
      matchId: 'demo',
      totalRuns: 112,
      wickets: 3,
      overs: '12.4',
    },
    scorecard: null,
    ...overrides,
  };
}

describe('Phase 11C — Offline Scorecard PWA', () => {
  it('enforces monotonic snapshot replacement across sequence numbers and match cycle rollovers', () => {
    expect(shouldReplaceOfflineSnapshot(null, { cycleNumber: 1, lastSequence: 1 })).toBe(true);
    // Same cycle, newer seq -> replace.
    expect(
      shouldReplaceOfflineSnapshot(
        { cycleNumber: 12, lastSequence: 100 },
        { cycleNumber: 12, lastSequence: 101 },
      ),
    ).toBe(true);
    // Same cycle, equal seq -> allow updating metadata/scorecard.
    expect(
      shouldReplaceOfflineSnapshot(
        { cycleNumber: 12, lastSequence: 100 },
        { cycleNumber: 12, lastSequence: 100 },
      ),
    ).toBe(true);
    // Same cycle, older seq -> reject stale overwrite.
    expect(
      shouldReplaceOfflineSnapshot(
        { cycleNumber: 12, lastSequence: 100 },
        { cycleNumber: 12, lastSequence: 99 },
      ),
    ).toBe(false);
    // Match cycle rollover (higher cycle) -> always replace even if sequence reset (defensive).
    expect(
      shouldReplaceOfflineSnapshot(
        { cycleNumber: 12, lastSequence: 1000 },
        { cycleNumber: 13, lastSequence: 5 },
      ),
    ).toBe(true);
    // Older cycle -> never overwrite newer cycle.
    expect(
      shouldReplaceOfflineSnapshot(
        { cycleNumber: 13, lastSequence: 5 },
        { cycleNumber: 12, lastSequence: 9999 },
      ),
    ).toBe(false);
  });

  it('validates stored snapshots strictly and rejects missing or corrupted data', () => {
    expect(parseStoredOfflineSnapshot(null)).toBeNull();
    expect(parseStoredOfflineSnapshot('corrupt-string')).toBeNull();
    expect(parseStoredOfflineSnapshot({})).toBeNull();
    expect(parseStoredOfflineSnapshot(makeValidRecord({ savedAt: 'not-a-date' }))).toBeNull();
    expect(parseStoredOfflineSnapshot(makeValidRecord({ lastSequence: Number.NaN }))).toBeNull();
    expect(parseStoredOfflineSnapshot(makeValidRecord({ snapshot: { totalRuns: 'bad' } }))).toBeNull();

    const valid = parseStoredOfflineSnapshot(makeValidRecord());
    expect(valid).not.toBeNull();
    expect(valid!.matchId).toBe('demo');
    expect(valid!.cycleNumber).toBe(12);
    expect(valid!.lastSequence).toBe(145);
    expect(formatOfflineTimestamp(valid!.savedAt).length).toBeGreaterThan(5);
  });

  it('enforces strict privacy & cache safety rules for public vs sensitive routes', () => {
    // Approved public GET requests.
    expect(isCacheablePublicRequest('GET', '/')).toBe(true);
    expect(isCacheablePublicRequest('GET', '/manifest.webmanifest')).toBe(true);
    expect(isCacheablePublicRequest('GET', '/assets/index-abc123.js')).toBe(true);
    expect(isCacheablePublicRequest('GET', '/icons/icon-192.png')).toBe(true);
    expect(isCacheablePublicRequest('GET', '/api/matches/demo/scoreboard')).toBe(true);
    expect(isCacheablePublicRequest('GET', '/api/matches/demo/scorecard')).toBe(true);

    // Mutations must NEVER be cached.
    expect(isCacheablePublicRequest('POST', '/api/matches/demo/scoreboard')).toBe(false);
    expect(isCacheablePublicRequest('PUT', '/api/matches/demo/scorecard')).toBe(false);
    expect(isCacheablePublicRequest('PATCH', '/')).toBe(false);
    expect(isCacheablePublicRequest('DELETE', '/assets/index.js')).toBe(false);

    // Sensitive & dynamic endpoints must NEVER be cached.
    for (const denied of [
      '/api/auth/login',
      '/api/auth/refresh',
      '/api/auth/me',
      '/api/admin/status',
      '/ws',
      '/api/matches/demo/chat',
      '/api/matches/demo/ask',
      '/api/matches/demo/predictions',
      '/api/matches/demo/participation',
      '/api/matches/demo/simulate',
    ]) {
      expect(isSensitiveApiPath(denied), `Expected sensitive path: ${denied}`).toBe(true);
      expect(isCacheablePublicRequest('GET', denied), `Must not cache: ${denied}`).toBe(false);
    }
  });

  it('ships a valid Web App Manifest and real PNG icons (192x192, 512x512, maskable)', () => {
    const manifestPath = path.join(CLIENT_PUBLIC_DIR, 'manifest.webmanifest');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      name: string;
      short_name: string;
      start_url: string;
      display: string;
      theme_color: string;
      background_color: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };

    expect(manifest.name).toContain('Krikbuzz Live');
    expect(manifest.short_name).toBe('Krikbuzz');
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toBe('#10B981');
    expect(manifest.background_color).toBe('#070D18');

    const has192 = manifest.icons.some((i) => i.sizes === '192x192' && i.type === 'image/png');
    const has512 = manifest.icons.some((i) => i.sizes === '512x512' && i.type === 'image/png');
    const hasMaskable = manifest.icons.some((i) => i.purpose === 'maskable');
    expect(has192).toBe(true);
    expect(has512).toBe(true);
    expect(hasMaskable).toBe(true);

    for (const icon of manifest.icons) {
      const iconPath = path.join(CLIENT_PUBLIC_DIR, icon.src.replace(/^\//, ''));
      expect(fs.existsSync(iconPath), `Missing icon file: ${iconPath}`).toBe(true);
      const header = fs.readFileSync(iconPath).subarray(0, 8);
      // Verify PNG magic signature.
      expect([...header]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    }
  });

  it('keeps service worker privacy rules and cache cleanup intact', () => {
    const swSource = fs.readFileSync(path.join(CLIENT_PUBLIC_DIR, 'sw.js'), 'utf8');
    expect(swSource).toContain("if (request.method !== 'GET') return;");
    expect(swSource).toContain("url.origin !== self.location.origin");
    expect(swSource).toContain('/api/auth');
    expect(swSource).toContain('/api/admin');
    expect(swSource).toContain('caches.delete');
    expect(swSource).toContain('clients.claim');
  });
});
