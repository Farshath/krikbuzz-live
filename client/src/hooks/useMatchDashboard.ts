import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchFullScorecard,
  fetchInningsSummaries,
  fetchMatchCommentary,
} from '../services/match.service';
import type {
  BallEvent,
  ChatMessageEvent,
  CommentaryItem,
  ConnectionUiStatus,
  FullScorecard,
  InningsSummaryItem,
  LeaderboardUpdateEvent,
  ScoreboardSnapshot,
} from '../types/match';
import {
  loadOfflineSnapshot,
  saveOfflineSnapshot,
  type OfflineScorecardRecord,
} from '../utils/offlineScorecard';
import { applyBallToScorecard } from '../utils/scorecardUpdater';
import { useMatchSocket } from './useMatchSocket';

const FEED_PAGE_SIZE = 18;
const MAX_COMMENTARY_ITEMS = 300;

export interface MatchDashboardState {
  connectionStatus: ConnectionUiStatus;
  snapshot: ScoreboardSnapshot | null;
  scorecard: FullScorecard | null;
  allCycleBalls: BallEvent[];
  visibleBalls: BallEvent[];
  totalAvailableBalls: number;
  hasEarlierBalls: boolean;
  loadEarlierBalls: () => void;
  lastSequence: number;
  lastRecoveryBatchCount: number;
  errorMessage: string | null;
  isLoading: boolean;
  retry: () => void;
  scoreBumpKey: number;
  latestBallSeq: number | null;
  commentaryBySeq: Record<number, CommentaryItem>;
  latestLeaderboard: LeaderboardUpdateEvent | null;
  latestChatMessage: ChatMessageEvent | null;
  inningsSummaries: InningsSummaryItem[];
  isOffline: boolean;
  isShowingOfflineSnapshot: boolean;
  offlineSavedAt: string | null;
}

/**
 * Single shared dashboard controller backed by ONE WebSocket connection.
 *
 * Performance architecture (Phase 6B):
 * - Initial mount fetches GET /scoreboard (inside useMatchSocket) and GET /scorecard ONCE.
 * - Live WebSocket `ball` deliveries update BOTH the hero scoreboard and the full
 *   active-cycle scorecard (batters, bowlers, maidens, extras, FoW, charts) incrementally
 *   in memory — ZERO REST calls per delivery per client!
 * - An authoritative REST scorecard refresh runs ONLY on initial mount, manual retry,
 *   or when a match cycle rolls over (`cycleNumber` changes).
 */
export function useMatchDashboard(matchId: string): MatchDashboardState {
  const socket = useMatchSocket(matchId);
  const [scorecard, setScorecard] = useState<FullScorecard | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(FEED_PAGE_SIZE);
  const [scoreBumpKey, setScoreBumpKey] = useState(0);
  const [latestBallSeq, setLatestBallSeq] = useState<number | null>(null);
  const [commentaryBySeq, setCommentaryBySeq] = useState<Record<number, CommentaryItem>>({});
  const [inningsSummaries, setInningsSummaries] = useState<InningsSummaryItem[]>([]);
  const [isOffline, setIsOffline] = useState<boolean>(
    () => typeof navigator !== 'undefined' && navigator.onLine === false,
  );
  const [offlineRecord, setOfflineRecord] = useState<OfflineScorecardRecord | null>(null);

  const prevRunsRef = useRef<number | null>(null);
  const scorecardFetchInFlightRef = useRef(false);
  const loadedCycleRef = useRef<number | null>(null);
  const latestRequestedCycleRef = useRef<number | null>(null);
  const commentaryConnectedOnceRef = useRef(false);
  const commentaryDisconnectedRef = useRef(false);
  const mountedRef = useRef(true);

  const mergeCommentaryItems = useCallback((items: CommentaryItem[]) => {
    if (items.length === 0) return;
    setCommentaryBySeq((prev) => {
      const next: Record<number, CommentaryItem> = { ...prev };
      let changed = false;
      for (const item of items) {
        if (!next[item.seq]) {
          next[item.seq] = item;
          changed = true;
        }
      }
      if (!changed) return prev;
      const keys = Object.keys(next)
        .map(Number)
        .sort((a, b) => b - a);
      if (keys.length > MAX_COMMENTARY_ITEMS) {
        for (const oldKey of keys.slice(MAX_COMMENTARY_ITEMS)) {
          delete next[oldKey];
        }
      }
      return next;
    });
  }, []);

  const loadScorecardOnce = useCallback(
    async (expectedCycle: number | null) => {
      if (scorecardFetchInFlightRef.current) {
        return;
      }
      scorecardFetchInFlightRef.current = true;
      latestRequestedCycleRef.current = expectedCycle;
      try {
        const sc = await fetchFullScorecard(matchId);
        if (!mountedRef.current) {
          return;
        }
        // Never let an older cycle's REST response replace a newer cycle.
        if (
          latestRequestedCycleRef.current !== null &&
          sc.cycleNumber < latestRequestedCycleRef.current
        ) {
          return;
        }
        loadedCycleRef.current = sc.cycleNumber;
        setScorecard((prev) => {
          if (prev && prev.cycleNumber === sc.cycleNumber && prev.lastSequence > sc.lastSequence) {
            return prev;
          }
          return sc;
        });
      } catch {
        // Keep last valid scorecard visible during transient hiccups.
      } finally {
        scorecardFetchInFlightRef.current = false;
      }
    },
    [matchId],
  );

  // Reset per-match refs cleanly when switching match routes.
  useEffect(() => {
    mountedRef.current = true;
    loadedCycleRef.current = null;
    latestRequestedCycleRef.current = null;
    setScorecard(null);
    setVisibleLimit(FEED_PAGE_SIZE);
    prevRunsRef.current = null;
    setLatestBallSeq(null);
    setCommentaryBySeq({});
    commentaryConnectedOnceRef.current = false;
    commentaryDisconnectedRef.current = false;

    return () => {
      mountedRef.current = false;
    };
  }, [matchId]);

  // Hydrate persisted commentary ONCE on mount (zero per-ball REST polling).
  useEffect(() => {
    let cancelled = false;
    void fetchMatchCommentary(matchId, { limit: 120 })
      .then((res) => {
        if (!cancelled && mountedRef.current) {
          mergeCommentaryItems(res.items);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [matchId, mergeCommentaryItems]);

  // Recover missed commentary ONCE on true WebSocket reconnect.
  useEffect(() => {
    if (socket.status === 'CONNECTED' && !socket.isSyncingReplay) {
      if (commentaryConnectedOnceRef.current && commentaryDisconnectedRef.current) {
        commentaryDisconnectedRef.current = false;
        void fetchMatchCommentary(matchId, { limit: 120 })
          .then((res) => {
            if (mountedRef.current) {
              mergeCommentaryItems(res.items);
            }
          })
          .catch(() => undefined);
      }
      commentaryConnectedOnceRef.current = true;
      return;
    }
    if (commentaryConnectedOnceRef.current && socket.status !== 'CONNECTED') {
      commentaryDisconnectedRef.current = true;
    }
  }, [socket.status, socket.isSyncingReplay, matchId, mergeCommentaryItems]);

  // Apply real-time WebSocket commentary events deduplicated by sequence (out-of-order safe).
  useEffect(() => {
    const evt = socket.latestCommentary;
    if (!evt || evt.matchId !== matchId) {
      return;
    }
    mergeCommentaryItems([
      {
        matchId: evt.matchId,
        cycleNumber: evt.cycleNumber,
        innings: evt.innings,
        seq: evt.seq,
        content: evt.commentary.content,
        provider: evt.commentary.provider,
        isAiGenerated: evt.commentary.isAiGenerated,
        source: evt.commentary.source,
        createdAt: evt.commentary.createdAt,
      },
    ]);
  }, [socket.latestCommentary, matchId, mergeCommentaryItems]);

  // Fetch initial scorecard ONCE (and re-fetch ONLY when a new match cycle starts).
  useEffect(() => {
    const activeCycle = socket.snapshot?.cycleNumber;
    if (activeCycle === undefined) {
      return;
    }

    if (loadedCycleRef.current !== activeCycle) {
      if (loadedCycleRef.current !== null && activeCycle > loadedCycleRef.current) {
        setVisibleLimit(FEED_PAGE_SIZE);
      }
      void loadScorecardOnce(activeCycle);
    }
  }, [socket.snapshot?.cycleNumber, loadScorecardOnce]);

  // Incrementally apply incoming WebSocket deliveries to the active scorecard — ZERO REST calls!
  useEffect(() => {
    if (socket.liveBalls.length === 0) {
      return;
    }

    let needsCycleResync: number | null = null;

    setScorecard((prev) => {
      if (!prev) {
        return prev;
      }

      let current = prev;
      const ordered = [...socket.liveBalls].sort((a, b) => a.seq - b.seq);
      for (const ball of ordered) {
        if (ball.seq <= current.lastSequence) {
          continue;
        }
        const next = applyBallToScorecard(current, ball);
        if (next === null) {
          needsCycleResync = ball.cycleNumber;
          break;
        }
        current = next;
      }
      return current;
    });

    if (needsCycleResync !== null && loadedCycleRef.current !== needsCycleResync) {
      loadedCycleRef.current = null;
      setVisibleLimit(FEED_PAGE_SIZE);
      void loadScorecardOnce(needsCycleResync);
    }
  }, [socket.liveBalls, loadScorecardOnce]);

  // Derive live batting/bowling cards and extras from the incrementally updated scorecard
  // so BattingCard, BowlingCard, and Hero extras stay strictly in sync with zero REST calls.
  const activeSnapshot = useMemo<ScoreboardSnapshot | null>(() => {
    const base = socket.snapshot;
    if (!base) {
      return null;
    }
    if (!scorecard || scorecard.cycleNumber !== base.cycleNumber) {
      return base;
    }

    const activeInnings =
      scorecard.innings.find((inn) => inn.inningsNumber === base.inningsNumber) ??
      scorecard.innings[0];
    if (!activeInnings) {
      return base;
    }

    // Never merge stale previous-innings data while waiting for an innings update.
    if (activeInnings.inningsNumber !== base.inningsNumber) {
      return base;
    }

    const prevInnings =
      base.inningsNumber === 2
        ? scorecard.innings.find((inn) => inn.inningsNumber === 1)
        : undefined;

    const currentBowler =
      activeInnings.bowlers.find((b) => b.isCurrent) ?? base.currentBowler ?? null;

    return {
      ...base,
      batters: activeInnings.batters,
      bowlers: activeInnings.bowlers,
      currentBowler,
      extras: activeInnings.extras,
      previousInnings: prevInnings
        ? {
            inningsNumber: prevInnings.inningsNumber,
            battingTeam: prevInnings.battingTeam.name,
            totalRuns: prevInnings.totalRuns,
            wickets: prevInnings.wickets,
            legalBalls: prevInnings.legalBalls,
            overs: prevInnings.overs,
          }
        : base.inningsNumber === 1
          ? null
          : base.previousInnings,
    };
  }, [socket.snapshot, scorecard]);

  useEffect(() => {
    if (!activeSnapshot) {
      return;
    }
    if (prevRunsRef.current !== null && activeSnapshot.totalRuns !== prevRunsRef.current) {
      setScoreBumpKey((k) => k + 1);
    }
    prevRunsRef.current = activeSnapshot.totalRuns;
    if (socket.liveBalls.length > 0) {
      setLatestBallSeq(socket.liveBalls[socket.liveBalls.length - 1].seq);
    }
  }, [activeSnapshot, socket.liveBalls]);

  // Merge active-cycle scorecard deliveries with any newer WS deliveries, deduplicated by seq.
  const allCycleBalls = useMemo<BallEvent[]>(() => {
    const bySeq = new Map<number, BallEvent>();
    const activeCycle = activeSnapshot?.cycleNumber ?? scorecard?.cycleNumber;

    if (scorecard && activeCycle === scorecard.cycleNumber) {
      for (const inn of scorecard.innings) {
        for (const ball of inn.balls) {
          bySeq.set(ball.seq, ball);
        }
      }
    }

    for (const ball of socket.liveBalls) {
      if (!activeCycle || ball.cycleNumber === activeCycle) {
        bySeq.set(ball.seq, ball);
      }
    }

    return [...bySeq.values()].sort((a, b) => b.seq - a.seq);
  }, [scorecard, socket.liveBalls, activeSnapshot?.cycleNumber]);

  const visibleBalls = useMemo(
    () => allCycleBalls.slice(0, visibleLimit),
    [allCycleBalls, visibleLimit],
  );

  const loadEarlierBalls = useCallback(() => {
    setVisibleLimit((prev) => prev + FEED_PAGE_SIZE);
  }, []);

  const connectionStatus: ConnectionUiStatus = useMemo(() => {
    if (socket.status === 'OFFLINE') return 'OFFLINE';
    if (socket.status === 'ERROR') return 'ERROR';
    if (socket.status === 'RECONNECTING') return 'RECONNECTING';
    if (socket.status === 'CONNECTING' || socket.isSyncingReplay) return 'CATCHING_UP';
    return 'LIVE';
  }, [socket.status, socket.isSyncingReplay]);

  const retry = useCallback(() => {
    loadedCycleRef.current = null;
    latestRequestedCycleRef.current = null;
    socket.retryInitialLoad();
  }, [socket]);

  // Track browser connectivity changes and SW offline-cache hits deterministically.
  useEffect(() => {
    const handleOffline = () => setIsOffline(true);
    const handleOnline = () => {
      setIsOffline(false);
      retry();
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    window.addEventListener('krikbuzz:offline-cache-hit', handleOffline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('krikbuzz:offline-cache-hit', handleOffline);
    };
  }, [retry]);

  // Load any previously saved offline scorecard snapshot for this match.
  useEffect(() => {
    let active = true;
    void loadOfflineSnapshot(matchId).then((saved) => {
      if (active && saved) {
        setOfflineRecord(saved);
      }
    });
    return () => {
      active = false;
    };
  }, [matchId]);

  // Persist newer live snapshots to IndexedDB (never overwriting newer with older).
  useEffect(() => {
    if (!activeSnapshot || isOffline) return;
    const record: OfflineScorecardRecord = {
      matchId,
      cycleNumber: activeSnapshot.cycleNumber,
      lastSequence: Math.max(activeSnapshot.lastSequence, socket.lastSequence),
      savedAt: new Date().toISOString(),
      snapshot: activeSnapshot,
      scorecard: scorecard && scorecard.cycleNumber === activeSnapshot.cycleNumber ? scorecard : null,
    };
    setOfflineRecord((prev) => {
      if (
        prev &&
        (record.cycleNumber < prev.cycleNumber ||
          (record.cycleNumber === prev.cycleNumber && record.lastSequence < prev.lastSequence))
      ) {
        return prev;
      }
      return record;
    });
    void saveOfflineSnapshot(record);
  }, [activeSnapshot, scorecard, socket.lastSequence, matchId, isOffline]);

  const isShowingOfflineSnapshot = Boolean(
    isOffline && !activeSnapshot && offlineRecord !== null,
  );
  const displaySnapshot = activeSnapshot ?? (isOffline ? offlineRecord?.snapshot ?? null : null);
  const displayScorecard = scorecard ?? (isOffline ? offlineRecord?.scorecard ?? null : null);

  // Hydrate completed innings summaries once on mount / match switch.
  useEffect(() => {
    let active = true;
    void fetchInningsSummaries(matchId, 6)
      .then((res) => {
        if (active && Array.isArray(res.items)) {
          setInningsSummaries(res.items);
        }
      })
      .catch(() => {
        // Summaries are progressive enhancement; keep dashboard functional if unavailable.
      });
    return () => {
      active = false;
    };
  }, [matchId]);

  // Merge live WebSocket innings_summary events cleanly without duplicates.
  useEffect(() => {
    const incoming = socket.latestInningsSummary?.summary;
    if (!incoming || incoming.matchId !== matchId) return;
    setInningsSummaries((prev) => {
      const filtered = prev.filter((item) => item.id !== incoming.id);
      return [incoming, ...filtered]
        .sort((a, b) => b.cycleNumber - a.cycleNumber || b.inningsNumber - a.inningsNumber)
        .slice(0, 6);
    });
  }, [socket.latestInningsSummary, matchId]);

  return {
    connectionStatus: isOffline ? 'OFFLINE' : connectionStatus,
    snapshot: displaySnapshot,
    scorecard: displayScorecard,
    allCycleBalls,
    visibleBalls,
    totalAvailableBalls: allCycleBalls.length,
    hasEarlierBalls: visibleBalls.length < allCycleBalls.length,
    loadEarlierBalls,
    lastSequence: Math.max(socket.lastSequence, displaySnapshot?.lastSequence ?? 0),
    lastRecoveryBatchCount: socket.lastRecoveryBatchCount,
    errorMessage: socket.errorMessage,
    isLoading: isOffline && offlineRecord ? false : socket.isLoading,
    retry,
    scoreBumpKey,
    latestBallSeq,
    commentaryBySeq,
    latestLeaderboard: socket.latestLeaderboard,
    latestChatMessage: socket.latestChatMessage,
    inningsSummaries,
    isOffline,
    isShowingOfflineSnapshot: Boolean(isShowingOfflineSnapshot || (isOffline && displaySnapshot)),
    offlineSavedAt: offlineRecord?.savedAt ?? null,
  };
}
