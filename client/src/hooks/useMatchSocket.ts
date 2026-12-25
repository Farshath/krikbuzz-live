import { useCallback, useEffect, useRef, useState } from 'react';
import { buildMatchWebSocketUrl, fetchScoreboard } from '../services/match.service';
import type { BallEvent, MatchSocketStatus, ScoreboardSnapshot } from '../types/match';

const BACKOFF_STEPS_MS = [1000, 2000, 4000, 8000, 16000];
const MAX_RECENT_BALLS = 24;

export interface MatchSocketState {
  status: MatchSocketStatus;
  isSyncingReplay: boolean;
  snapshot: ScoreboardSnapshot | null;
  liveBalls: BallEvent[];
  lastSequence: number;
  lastEventAt: Date | null;
  recoveredCount: number;
  lastRecoveryBatchCount: number;
  sessionConnections: number;
  errorMessage: string | null;
  isLoading: boolean;
  disconnectManually: () => void;
  reconnectManually: () => void;
  simulateDrop: () => void;
  retryInitialLoad: () => void;
}

function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0 || runs <= 0) {
    return 0;
  }
  return Math.round(((runs * 6) / legalBalls) * 100) / 100;
}

/**
 * Pure helper classifying whether an incoming ball should count toward recoveredCount.
 * Exported for deterministic unit/regression testing.
 */
export function shouldCountAsRecovered(input: {
  isReconnectingReplayActive: boolean;
  ballSeq: number;
  lastAppliedSeq: number;
}): boolean {
  return input.isReconnectingReplayActive && input.ballSeq > input.lastAppliedSeq;
}

/**
 * Reusable native WebSocket hook for live match streaming and exact missed-ball recovery.
 * - Loads initial scoreboard snapshot, then connects to /ws?matchId=<id>&since=<snapshot.lastSequence>.
 * - Uses the explicit server `replay_complete` boundary so recoveredCount counts ONLY
 *   deliveries received during a reconnection replay (never ordinary live balls or initial load).
 * - Deduplicates strictly by numeric seq and guards against React StrictMode duplicate sockets.
 */
export function useMatchSocket(matchId: string): MatchSocketState {
  const [status, setStatus] = useState<MatchSocketStatus>('CONNECTING');
  const [isSyncingReplay, setIsSyncingReplay] = useState(false);
  const [snapshot, setSnapshot] = useState<ScoreboardSnapshot | null>(null);
  const [liveBalls, setLiveBalls] = useState<BallEvent[]>([]);
  const [lastSequence, setLastSequence] = useState(0);
  const [lastEventAt, setLastEventAt] = useState<Date | null>(null);
  const [recoveredCount, setRecoveredCount] = useState(0);
  const [lastRecoveryBatchCount, setLastRecoveryBatchCount] = useState(0);
  const [sessionConnections, setSessionConnections] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);

  const socketRef = useRef<WebSocket | null>(null);
  const socketGenerationRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const attemptRef = useRef(0);
  const manualDisconnectRef = useRef(false);
  const lastSeqRef = useRef(0);
  const isReconnectingReplayActiveRef = useRef(false);
  const currentBatchRecoveredRef = useRef(0);
  const mountedRef = useRef(true);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const closeCurrentSocket = useCallback(() => {
    socketGenerationRef.current += 1;
    const current = socketRef.current;
    socketRef.current = null;
    if (current && (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING)) {
      current.close(1000, 'Client closed connection');
    }
  }, []);

  const connectSocket = useCallback(
    (sinceSeq: number, isReconnect: boolean) => {
      if (!mountedRef.current || manualDisconnectRef.current) {
        return;
      }

      if (!navigator.onLine) {
        setStatus('OFFLINE');
        setIsSyncingReplay(false);
        return;
      }

      clearReconnectTimer();
      closeCurrentSocket();

      const generation = socketGenerationRef.current;
      const wsUrl = buildMatchWebSocketUrl(matchId, sinceSeq);
      isReconnectingReplayActiveRef.current = isReconnect;
      currentBatchRecoveredRef.current = 0;
      setStatus(isReconnect ? 'RECONNECTING' : 'CONNECTING');
      setIsSyncingReplay(isReconnect);
      setErrorMessage(null);

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        setStatus('ERROR');
        setIsSyncingReplay(false);
        setErrorMessage('Unable to connect to the live feed right now.');
        return;
      }

      socketRef.current = ws;

      ws.onopen = () => {
        if (generation !== socketGenerationRef.current || !mountedRef.current) {
          ws.close();
          return;
        }
        attemptRef.current = 0;
        setStatus('CONNECTED');
        setSessionConnections((count) => count + 1);
      };

      ws.onmessage = (event) => {
        if (generation !== socketGenerationRef.current || !mountedRef.current) {
          return;
        }

        let parsed:
          | BallEvent
          | { type?: string; error?: string; latestSeq?: number; replayedCount?: number };
        try {
          parsed = JSON.parse(String(event.data)) as BallEvent;
        } catch {
          return;
        }

        if (parsed.type === 'replay_complete') {
          // Exact server boundary: stop counting subsequent balls as recovered!
          if (isReconnectingReplayActiveRef.current && currentBatchRecoveredRef.current > 0) {
            setLastRecoveryBatchCount(currentBatchRecoveredRef.current);
          }
          isReconnectingReplayActiveRef.current = false;
          setIsSyncingReplay(false);
          return;
        }

        if (parsed.type === 'error' && 'error' in parsed && typeof parsed.error === 'string') {
          setErrorMessage(parsed.error);
          return;
        }

        if (parsed.type !== 'ball' || typeof (parsed as BallEvent).seq !== 'number') {
          return;
        }

        const ball = parsed as BallEvent;

        const countAsRecovered = shouldCountAsRecovered({
          isReconnectingReplayActive: isReconnectingReplayActiveRef.current,
          ballSeq: ball.seq,
          lastAppliedSeq: lastSeqRef.current,
        });

        // Deduplicate strictly by numeric sequence.
        if (ball.seq <= lastSeqRef.current) {
          return;
        }

        lastSeqRef.current = ball.seq;
        setLastSequence(ball.seq);
        setLastEventAt(new Date());

        if (countAsRecovered) {
          currentBatchRecoveredRef.current += 1;
          setRecoveredCount((count) => count + 1);
        }

        setLiveBalls((prev) => {
          if (prev.some((existing) => existing.seq === ball.seq)) {
            return prev;
          }
          return [...prev, ball].sort((a, b) => a.seq - b.seq).slice(-MAX_RECENT_BALLS);
        });

        setSnapshot((prev) => {
          if (!prev) {
            return prev;
          }
          const inningsChanged =
            ball.cycleNumber !== prev.cycleNumber || ball.innings !== prev.inningsNumber;
          const battingTeam = inningsChanged
            ? ball.innings === 1
              ? prev.teams.teamA
              : prev.teams.teamB
            : prev.battingTeam;
          const bowlingTeam = inningsChanged
            ? ball.innings === 1
              ? prev.teams.teamB
              : prev.teams.teamA
            : prev.bowlingTeam;
          const nextTarget =
            ball.cycleNumber !== prev.cycleNumber
              ? null
              : ball.innings === 2 && inningsChanged
                ? prev.totalRuns + 1
                : prev.target;
          const ballsRemaining = Math.max(0, prev.oversPerInnings * 6 - ball.scoreAfter.legalBalls);
          const runsRequired =
            nextTarget !== null ? Math.max(0, nextTarget - ball.scoreAfter.runs) : null;

          return {
            ...prev,
            status: 'LIVE',
            cycleNumber: ball.cycleNumber,
            inningsNumber: ball.innings,
            battingTeam,
            bowlingTeam,
            totalRuns: ball.scoreAfter.runs,
            wickets: ball.scoreAfter.wickets,
            legalBalls: ball.scoreAfter.legalBalls,
            overs: ball.scoreAfter.overs,
            currentRunRate: computeRunRate(ball.scoreAfter.runs, ball.scoreAfter.legalBalls),
            target: nextTarget,
            runsRequired,
            ballsRemaining,
            isFreeHit: ball.extraType === 'NO_BALL' ? true : ball.isLegal ? false : prev.isFreeHit,
            lastSequence: ball.seq,
            result: ball.cycleNumber !== prev.cycleNumber ? null : prev.result,
          };
        });
      };

      ws.onerror = () => {
        if (generation !== socketGenerationRef.current || !mountedRef.current) {
          return;
        }
        setErrorMessage('Live connection interrupted. Retrying automatically.');
      };

      ws.onclose = () => {
        if (generation !== socketGenerationRef.current || !mountedRef.current) {
          return;
        }
        socketRef.current = null;
        isReconnectingReplayActiveRef.current = false;
        setIsSyncingReplay(false);

        if (manualDisconnectRef.current || !navigator.onLine) {
          setStatus('OFFLINE');
          return;
        }

        const stepIdx = Math.min(attemptRef.current, BACKOFF_STEPS_MS.length - 1);
        const baseDelay = BACKOFF_STEPS_MS[stepIdx];
        const jitter = Math.floor(Math.random() * 400);
        attemptRef.current += 1;
        setStatus('RECONNECTING');

        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          connectSocket(lastSeqRef.current, true);
        }, baseDelay + jitter);
      };
    },
    [matchId, clearReconnectTimer, closeCurrentSocket],
  );

  useEffect(() => {
    mountedRef.current = true;
    manualDisconnectRef.current = false;
    let cancelled = false;

    async function bootstrap(): Promise<void> {
      setIsLoading(true);
      setErrorMessage(null);
      setRecoveredCount(0);
      setLastRecoveryBatchCount(0);

      try {
        const initial = await fetchScoreboard(matchId);
        if (cancelled || !mountedRef.current) {
          return;
        }
        setSnapshot(initial);
        setLiveBalls(initial.recentBalls.slice(-MAX_RECENT_BALLS));
        setLastSequence(initial.lastSequence);
        lastSeqRef.current = initial.lastSequence;
        setIsLoading(false);
        connectSocket(initial.lastSequence, false);
      } catch {
        if (cancelled || !mountedRef.current) {
          return;
        }
        setIsLoading(false);
        setStatus('ERROR');
        setErrorMessage('Could not load the live match right now. Please try again.');
      }
    }

    void bootstrap();

    const handleOffline = () => {
      clearReconnectTimer();
      closeCurrentSocket();
      setStatus('OFFLINE');
      setIsSyncingReplay(false);
    };

    const handleOnline = () => {
      if (!manualDisconnectRef.current) {
        connectSocket(lastSeqRef.current, true);
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      cancelled = true;
      mountedRef.current = false;
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      clearReconnectTimer();
      closeCurrentSocket();
    };
  }, [matchId, reloadNonce, connectSocket, clearReconnectTimer, closeCurrentSocket]);

  const disconnectManually = useCallback(() => {
    manualDisconnectRef.current = true;
    isReconnectingReplayActiveRef.current = false;
    clearReconnectTimer();
    closeCurrentSocket();
    setIsSyncingReplay(false);
    setStatus('OFFLINE');
  }, [clearReconnectTimer, closeCurrentSocket]);

  const reconnectManually = useCallback(() => {
    manualDisconnectRef.current = false;
    connectSocket(lastSeqRef.current, true);
  }, [connectSocket]);

  const simulateDrop = useCallback(() => {
    const current = socketRef.current;
    if (current && current.readyState === WebSocket.OPEN) {
      manualDisconnectRef.current = false;
      current.close(4000, 'Simulated temporary client disconnect');
    }
  }, []);

  const retryInitialLoad = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  return {
    status,
    isSyncingReplay,
    snapshot,
    liveBalls,
    lastSequence,
    lastEventAt,
    recoveredCount,
    lastRecoveryBatchCount,
    sessionConnections,
    errorMessage,
    isLoading,
    disconnectManually,
    reconnectManually,
    simulateDrop,
    retryInitialLoad,
  };
}
