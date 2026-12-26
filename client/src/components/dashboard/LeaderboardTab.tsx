import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { extractApiErrorMessage } from '../../services/auth.service';
import {
  fetchLeaderboard,
  fetchMyParticipation,
  submitParticipation,
} from '../../services/match.service';
import type {
  LeaderboardResponse,
  LeaderboardUpdateEvent,
  MyParticipationResponse,
  ParticipationActivity,
} from '../../types/match';
import { FanParticipationPanel } from './FanParticipationPanel';
import { LeaderboardCard } from './LeaderboardCard';

interface LeaderboardTabProps {
  matchId: string;
  cycleNumber: number;
  liveLeaderboard: LeaderboardUpdateEvent | null;
  isLiveConnected: boolean;
}

export function LeaderboardTab({
  matchId,
  cycleNumber,
  liveLeaderboard,
  isLiveConnected,
}: LeaderboardTabProps) {
  const { user, isAuthenticated } = useAuth();
  const [scope, setScope] = useState<'current' | 'all'>('current');
  const [leaderboard, setLeaderboard] = useState<LeaderboardResponse | null>(null);
  const [isLoadingBoard, setIsLoadingBoard] = useState(true);
  const [boardError, setBoardError] = useState<string | null>(null);

  const [participation, setParticipation] = useState<MyParticipationResponse | null>(null);
  const [isLoadingMine, setIsLoadingMine] = useState(false);
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null,
  );

  const lastVersionRef = useRef(0);
  const lastCycleRef = useRef(cycleNumber);
  const lastScopeRef = useRef(scope);
  const hasConnectedOnceRef = useRef(false);
  const wasDisconnectedRef = useRef(false);

  // Reset version cursor when match cycle or scope changes so new cycles are never dropped.
  useEffect(() => {
    if (lastCycleRef.current !== cycleNumber || lastScopeRef.current !== scope) {
      lastCycleRef.current = cycleNumber;
      lastScopeRef.current = scope;
      lastVersionRef.current = 0;
    }
  }, [cycleNumber, scope]);

  const loadLeaderboard = useCallback(async () => {
    setIsLoadingBoard(true);
    setBoardError(null);
    try {
      const data = await fetchLeaderboard(matchId, scope);
      // Guard against stale REST response overwriting a newer WebSocket leaderboard update.
      setLeaderboard((prev) => {
        if (
          prev &&
          prev.matchId === data.matchId &&
          prev.cycleNumber === data.cycleNumber &&
          prev.scope === data.scope &&
          prev.version > data.version
        ) {
          return prev;
        }
        lastVersionRef.current = Math.max(
          prev && prev.cycleNumber === data.cycleNumber && prev.scope === data.scope
            ? lastVersionRef.current
            : 0,
          data.version,
        );
        return data;
      });
    } catch (error) {
      setBoardError(extractApiErrorMessage(error, 'Could not load the leaderboard right now.'));
    } finally {
      setIsLoadingBoard(false);
    }
  }, [matchId, scope]);

  // Recover current leaderboard state once whenever WebSocket RECONNECTS after a drop
  // (skip initial CONNECTING -> LIVE transition to avoid a duplicate initial REST call).
  useEffect(() => {
    if (isLiveConnected) {
      if (hasConnectedOnceRef.current && wasDisconnectedRef.current) {
        wasDisconnectedRef.current = false;
        void loadLeaderboard();
      }
      hasConnectedOnceRef.current = true;
      return;
    }
    if (hasConnectedOnceRef.current) {
      wasDisconnectedRef.current = true;
    }
  }, [isLiveConnected, loadLeaderboard]);

  const loadMyParticipation = useCallback(async () => {
    if (!isAuthenticated) {
      setParticipation(null);
      return;
    }
    setIsLoadingMine(true);
    try {
      const data = await fetchMyParticipation(matchId);
      setParticipation(data);
    } catch {
      // Keep last valid state silently on transient hiccups.
    } finally {
      setIsLoadingMine(false);
    }
  }, [matchId, isAuthenticated]);

  useEffect(() => {
    void loadLeaderboard();
  }, [loadLeaderboard, cycleNumber]);

  useEffect(() => {
    void loadMyParticipation();
  }, [loadMyParticipation, cycleNumber]);

  // Apply real-time WebSocket leaderboard updates guarded monotonically by version
  // so stale events never overwrite newer rankings.
  useEffect(() => {
    if (!liveLeaderboard || liveLeaderboard.matchId !== matchId) {
      return;
    }
    if (scope !== 'current') {
      return;
    }
    if (liveLeaderboard.cycleNumber !== cycleNumber) {
      return;
    }
    if (liveLeaderboard.version <= lastVersionRef.current) {
      return;
    }

    lastVersionRef.current = liveLeaderboard.version;
    setLeaderboard({
      matchId: liveLeaderboard.matchId,
      cycleNumber: liveLeaderboard.cycleNumber,
      scope: liveLeaderboard.scope,
      version: liveLeaderboard.version,
      updatedAt: liveLeaderboard.updatedAt,
      totalParticipants: liveLeaderboard.totalParticipants,
      entries: liveLeaderboard.entries,
    });

    if (user) {
      const mine = liveLeaderboard.entries.find((e) => e.userId === user.id);
      if (mine) {
        setParticipation((prev) =>
          prev
            ? {
                ...prev,
                rank: mine.rank,
                totalPoints: mine.totalPoints,
                participationCount: mine.participationCount,
              }
            : prev,
        );
      }
    }
  }, [liveLeaderboard, matchId, scope, cycleNumber, user]);

  async function handleParticipate(activity: ParticipationActivity): Promise<void> {
    const key = `${activity.type}:${activity.inningsNumber ?? 'cycle'}`;
    if (submittingKey !== null) {
      return;
    }
    setSubmittingKey(key);
    setFeedback(null);

    try {
      const result = await submitParticipation(matchId, {
        type: activity.type,
        ...(activity.inningsNumber !== undefined ? { inningsNumber: activity.inningsNumber } : {}),
      });
      if (scope === 'current' && result.leaderboard.version >= lastVersionRef.current) {
        lastVersionRef.current = result.leaderboard.version;
        setLeaderboard(result.leaderboard);
      } else if (scope === 'all') {
        void loadLeaderboard();
      }
      await loadMyParticipation();
      setFeedback({
        tone: 'success',
        text: `Earned +${result.participation.pointsAwarded} free achievement points!`,
      });
    } catch (error) {
      setFeedback({
        tone: 'error',
        text: extractApiErrorMessage(error, 'Could not record participation right now.'),
      });
    } finally {
      setSubmittingKey(null);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
      <div className="lg:col-span-7">
        <LeaderboardCard
          leaderboard={leaderboard}
          currentUserId={user?.id ?? null}
          scope={scope}
          onScopeChange={setScope}
          isLoading={isLoadingBoard}
          errorMessage={boardError}
          onRetry={() => void loadLeaderboard()}
          isLiveConnected={isLiveConnected}
        />
      </div>
      <div className="lg:col-span-5">
        <FanParticipationPanel
          isAuthenticated={isAuthenticated}
          participation={participation}
          isLoading={isLoadingMine}
          submittingKey={submittingKey}
          feedback={feedback}
          onParticipate={(activity) => void handleParticipate(activity)}
        />
      </div>
    </div>
  );
}
