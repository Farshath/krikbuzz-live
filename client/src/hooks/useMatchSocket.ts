import { useCallback, useEffect, useRef, useState } from 'react';
import { buildMatchWebSocketUrl, fetchScoreboard } from '../services/match.service';
import type { BallEvent, MatchSocketStatus, ScoreboardSnapshot } from '../types/match';

const BACKOFF_STEPS_MS = [1000, 2000, 4000, 8000, 16000];
const MAX_RECENT_BALLS = 12;

export interface MatchSocketState {
  status: MatchSocketStatus;
  snapshot: ScoreboardSnapshot | null;
  liveBalls: BallEvent[];
  lastSequence: number;
  lastEventAt: Date | null;
  recoveredCount: number;
  sessionConnections: number;
  errorMessage: string | null;
  isLoading: boolean;
  disconnectManually: () => void;
  reconnectManually: () => void;
  simulateDrop: () => void;
}

function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0 || runs <= 0) {
    return 0;
  }
  return Math.round(((runs * 6) / legalBalls) * 100) / 100;
}

/**
 * Reusable native WebSocket hook for live match streaming and missed-ball recovery.
 * - Loads initial scoreboard snapshot, then connects to /ws?matchId=<id>&since=<snapshot.lastSequence>.
 * - Deduplicates deliveries strictly by numeric seq.
 * - Reconnects automatically with exponential backoff + jitter.
 * - Guards against stale socket instances (React StrictMode safe).
 */
export function useMatchSocket(matchId: string): MatchSocketState {
  const [status, setStatus] = useState<MatchSocketStatus>('CONNECTING');
  const [snapshot, setSnapshot] = useState<ScoreboardSnapshot | null>(null);
  const [liveBalls, setLiveBalls] = useState<BallEvent[]>([]);
  const [lastSequence, setLastSequence] = useState(0);
  const [lastEventAt, setLastEventAt] = useState<Date | null>(null);
  const [recoveredCount, setRecoveredCount] = useState(0);
  const [sessionConnections, setSessionConnections] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const socketRef = useRef<WebSocket | null>(null);
  const socketGenerationRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const attemptRef = useRef(0);
  const manualDisconnectRef = useRef(false);
  const lastSeqRef = useRef(0);
  const recoveringFromDisconnectRef = useRef(false);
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
        return;
      }

      clearReconnectTimer();
      closeCurrentSocket();

      const generation = socketGenerationRef.current;
      const wsUrl = buildMatchWebSocketUrl(matchId, sinceSeq);
      recoveringFromDisconnectRef.current = isReconnect;
      setStatus(isReconnect ? 'RECONNECTING' : 'CONNECTING');
      setErrorMessage(null);

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        setStatus('ERROR');
        setErrorMessage('Failed to initialize WebSocket connection.');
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

        let parsed: BallEvent | { type?: string; error?: string; latestSeq?: number };
        try {
          parsed = JSON.parse(String(event.data)) as BallEvent;
        } catch {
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

        // Deduplicate strictly by numeric sequence.
        if (ball.seq <= lastSeqRef.current) {
          return;
        }

        const wasGapRecovery =
          recoveringFromDisconnectRef.current && ball.seq > sinceSeq && ball.seq <= lastSeqRef.current + 1;

        lastSeqRef.current = ball.seq;
        setLastSequence(ball.seq);
        setLastEventAt(new Date());

        if (wasGapRecovery) {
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
          // Swap display team names cleanly if a new innings or cycle began mid-stream.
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
            lastSequence: ball.seq,
          };
        });
      };

      ws.onerror = () => {
        if (generation !== socketGenerationRef.current || !mountedRef.current) {
          return;
        }
        setErrorMessage('WebSocket connection interrupted.');
      };

      ws.onclose = () => {
        if (generation !== socketGenerationRef.current || !mountedRef.current) {
          return;
        }
        socketRef.current = null;

        if (manualDisconnectRef.current) {
          setStatus('OFFLINE');
          return;
        }

        if (!navigator.onLine) {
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

  // Initial load: fetch snapshot, align cursor, then open WebSocket from snapshot.lastSequence.
  useEffect(() => {
    mountedRef.current = true;
    manualDisconnectRef.current = false;
    let cancelled = false;

    async function bootstrap(): Promise<void> {
      setIsLoading(true);
      setErrorMessage(null);
      setSnapshot(null);
      setLiveBalls([]);
      setRecoveredCount(0);
      setLastSequence(0);
      lastSeqRef.current = 0;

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
        setErrorMessage('Could not load match scoreboard snapshot from the backend.');
      }
    }

    void bootstrap();

    const handleOffline = () => {
      clearReconnectTimer();
      closeCurrentSocket();
      setStatus('OFFLINE');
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
  }, [matchId, connectSocket, clearReconnectTimer, closeCurrentSocket]);

  const disconnectManually = useCallback(() => {
    manualDisconnectRef.current = true;
    clearReconnectTimer();
    closeCurrentSocket();
    setStatus('OFFLINE');
  }, [clearReconnectTimer, closeCurrentSocket]);

  const reconnectManually = useCallback(() => {
    manualDisconnectRef.current = false;
    connectSocket(lastSeqRef.current, true);
  }, [connectSocket]);

  const simulateDrop = useCallback(() => {
    // Drops only the current browser socket so server continues committing deliveries,
    // letting automatic backoff reconnection fetch every missed delivery via replay.
    const current = socketRef.current;
    if (current && current.readyState === WebSocket.OPEN) {
      manualDisconnectRef.current = false;
      current.close(4000, 'Simulated temporary client disconnect');
    }
  }, []);

  return {
    status,
    snapshot,
    liveBalls,
    lastSequence,
    lastEventAt,
    recoveredCount,
    sessionConnections,
    errorMessage,
    isLoading,
    disconnectManually,
    reconnectManually,
    simulateDrop,
  };
}
