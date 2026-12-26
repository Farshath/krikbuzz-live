import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchFullScorecard } from '../services/match.service';
import type {
  BallEvent,
  ChatMessageEvent,
  ConnectionUiStatus,
  FullScorecard,
  LeaderboardUpdateEvent,
  ScoreboardSnapshot,
} from '../types/match';
import { applyBallToScorecard } from '../utils/scorecardUpdater';
import { useMatchSocket } from './useMatchSocket';

const FEED_PAGE_SIZE = 18;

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
  latestLeaderboard: LeaderboardUpdateEvent | null;
  latestChatMessage: ChatMessageEvent | null;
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

  const prevRunsRef = useRef<number | null>(null);
  const scorecardFetchInFlightRef = useRef(false);
  const loadedCycleRef = useRef<number | null>(null);
  const latestRequestedCycleRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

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

    return () => {
      mountedRef.current = false;
    };
  }, [matchId]);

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

  return {
    connectionStatus,
    snapshot: activeSnapshot,
    scorecard,
    allCycleBalls,
    visibleBalls,
    totalAvailableBalls: allCycleBalls.length,
    hasEarlierBalls: visibleBalls.length < allCycleBalls.length,
    loadEarlierBalls,
    lastSequence: socket.lastSequence,
    lastRecoveryBatchCount: socket.lastRecoveryBatchCount,
    errorMessage: socket.errorMessage,
    isLoading: socket.isLoading,
    retry,
    scoreBumpKey,
    latestBallSeq,
    latestLeaderboard: socket.latestLeaderboard,
    latestChatMessage: socket.latestChatMessage,
  };
}
