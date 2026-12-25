import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchFullScorecard, fetchScoreboard } from '../services/match.service';
import type { BallEvent, ConnectionUiStatus, FullScorecard, ScoreboardSnapshot } from '../types/match';
import { useMatchSocket } from './useMatchSocket';

const FEED_PAGE_SIZE = 18;

export interface MatchDashboardState {
  connectionStatus: ConnectionUiStatus;
  snapshot: ScoreboardSnapshot | null;
  scorecard: FullScorecard | null;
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
}

/**
 * Single shared dashboard controller backed by ONE WebSocket connection.
 * Prevents stale REST responses from overwriting newer WebSocket state,
 * keeps batter/bowler cards, full scorecard, and stats charts synchronized
 * strictly to the active match cycle.
 */
export function useMatchDashboard(matchId: string): MatchDashboardState {
  const socket = useMatchSocket(matchId);
  const [scorecard, setScorecard] = useState<FullScorecard | null>(null);
  const [freshSnapshot, setFreshSnapshot] = useState<ScoreboardSnapshot | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(FEED_PAGE_SIZE);
  const [scoreBumpKey, setScoreBumpKey] = useState(0);
  const [latestBallSeq, setLatestBallSeq] = useState<number | null>(null);

  const prevRunsRef = useRef<number | null>(null);
  const refreshInFlightRef = useRef(false);
  const lastSyncedCycleRef = useRef<string>('');
  const lastSyncedSeqRef = useRef<number>(0);

  const loadCycleDetails = useCallback(async (expectedSeq: number) => {
    if (refreshInFlightRef.current) {
      return;
    }
    refreshInFlightRef.current = true;
    try {
      const [sc, sb] = await Promise.all([
        fetchFullScorecard(matchId),
        fetchScoreboard(matchId),
      ]);
      // Guard against stale REST responses overwriting newer WebSocket deliveries.
      if (sc.lastSequence >= expectedSeq || lastSyncedSeqRef.current <= sc.lastSequence) {
        setScorecard(sc);
        lastSyncedSeqRef.current = Math.max(lastSyncedSeqRef.current, sc.lastSequence);
      }
      if (sb.lastSequence >= lastSyncedSeqRef.current) {
        setFreshSnapshot(sb);
      }
    } catch {
      // Keep last valid state visible during transient network hiccups.
    } finally {
      refreshInFlightRef.current = false;
    }
  }, [matchId]);

  // Trigger a single read refresh when the active sequence, innings, or cycle advances.
  useEffect(() => {
    if (!socket.snapshot) {
      return;
    }

    const cycleInningsKey = `${socket.snapshot.cycleNumber}:${socket.snapshot.inningsNumber}`;
    if (cycleInningsKey !== lastSyncedCycleRef.current) {
      lastSyncedCycleRef.current = cycleInningsKey;
      setVisibleLimit(FEED_PAGE_SIZE);
      void loadCycleDetails(socket.lastSequence);
      return;
    }

    if (socket.lastSequence > lastSyncedSeqRef.current) {
      lastSyncedSeqRef.current = socket.lastSequence;
      void loadCycleDetails(socket.lastSequence);
    }
  }, [socket.snapshot, socket.lastSequence, loadCycleDetails]);

  // Subtle score pulse whenever total runs increase.
  const activeSnapshot = useMemo<ScoreboardSnapshot | null>(() => {
    if (!socket.snapshot) {
      return freshSnapshot;
    }
    if (!freshSnapshot) {
      return socket.snapshot;
    }
    return freshSnapshot.lastSequence >= socket.snapshot.lastSequence
      ? freshSnapshot
      : socket.snapshot;
  }, [socket.snapshot, freshSnapshot]);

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
    lastSyncedCycleRef.current = '';
    lastSyncedSeqRef.current = 0;
    socket.retryInitialLoad();
  }, [socket]);

  return {
    connectionStatus,
    snapshot: activeSnapshot,
    scorecard,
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
  };
}
