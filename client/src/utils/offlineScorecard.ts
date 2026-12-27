import type { FullScorecard, ScoreboardSnapshot } from '../types/match';

export interface OfflineScorecardRecord {
  matchId: string;
  cycleNumber: number;
  lastSequence: number;
  savedAt: string; // ISO-8601 timestamp
  snapshot: ScoreboardSnapshot;
  scorecard: FullScorecard | null;
}

const DB_NAME = 'krikbuzz-offline';
const DB_VERSION = 1;
const STORE_NAME = 'scorecards';

/**
 * Pure monotonic comparison: returns true only when `incoming` is newer than
 * (or identical sequence to) `existing`. Prevents stale responses from
 * overwriting newer live snapshots across cycle rollovers or out-of-order loads.
 */
export function shouldReplaceOfflineSnapshot(
  existing: Pick<OfflineScorecardRecord, 'cycleNumber' | 'lastSequence'> | null,
  incoming: Pick<OfflineScorecardRecord, 'cycleNumber' | 'lastSequence'>,
): boolean {
  if (!existing) return true;
  if (incoming.cycleNumber > existing.cycleNumber) return true;
  if (incoming.cycleNumber < existing.cycleNumber) return false;
  return incoming.lastSequence >= existing.lastSequence;
}

/**
 * Strictly validates a persisted offline snapshot record. Returns `null` if
 * missing, corrupted, or structurally invalid.
 */
export function parseStoredOfflineSnapshot(raw: unknown): OfflineScorecardRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.matchId !== 'string' ||
    obj.matchId.trim().length === 0 ||
    typeof obj.cycleNumber !== 'number' ||
    !Number.isFinite(obj.cycleNumber) ||
    typeof obj.lastSequence !== 'number' ||
    !Number.isFinite(obj.lastSequence) ||
    typeof obj.savedAt !== 'string' ||
    Number.isNaN(Date.parse(obj.savedAt)) ||
    !obj.snapshot ||
    typeof obj.snapshot !== 'object'
  ) {
    return null;
  }

  const snap = obj.snapshot as Partial<ScoreboardSnapshot>;
  if (
    typeof snap.matchId !== 'string' ||
    typeof snap.totalRuns !== 'number' ||
    typeof snap.wickets !== 'number' ||
    typeof snap.overs !== 'string'
  ) {
    return null;
  }

  return {
    matchId: obj.matchId,
    cycleNumber: obj.cycleNumber,
    lastSequence: obj.lastSequence,
    savedAt: obj.savedAt,
    snapshot: obj.snapshot as ScoreboardSnapshot,
    scorecard:
      obj.scorecard && typeof obj.scorecard === 'object' ? (obj.scorecard as FullScorecard) : null,
  };
}

/**
 * Pure mirror of the service worker's privacy/cache rules (unit-tested).
 */
export function isSensitiveApiPath(pathname: string): boolean {
  return (
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api/admin') ||
    pathname.startsWith('/ws') ||
    /^\/api\/matches\/[^/]+\/(chat|ask|predictions|participation|simulate|push)/.test(pathname)
  );
}

export function isCacheablePublicRequest(method: string, pathname: string): boolean {
  if (method.toUpperCase() !== 'GET') return false;
  if (isSensitiveApiPath(pathname)) return false;
  return (
    pathname === '/' ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/favicon.svg' ||
    pathname === '/favicon.ico' ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/icons/') ||
    /^\/api\/matches\/[^/]+\/(scoreboard|scorecard)$/.test(pathname)
  );
}

export function formatOfflineTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'matchId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadOfflineSnapshot(matchId: string): Promise<OfflineScorecardRecord | null> {
  const db = await openOfflineDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(matchId);
      req.onsuccess = () => {
        resolve(parseStoredOfflineSnapshot(req.result));
        db.close();
      };
      req.onerror = () => {
        resolve(null);
        db.close();
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function saveOfflineSnapshot(record: OfflineScorecardRecord): Promise<boolean> {
  const db = await openOfflineDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(record.matchId);
      getReq.onsuccess = () => {
        const existing = parseStoredOfflineSnapshot(getReq.result);
        if (!shouldReplaceOfflineSnapshot(existing, record)) {
          resolve(false);
          return;
        }
        store.put(record);
      };
      tx.oncomplete = () => {
        resolve(true);
        db.close();
      };
      tx.onerror = () => {
        resolve(false);
        db.close();
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}
