import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { extractApiErrorMessage } from '../../services/auth.service';
import {
  fetchLeaderboard,
  fetchMyParticipation,
  fetchMyPredictions,
  submitParticipation,
  submitPrediction,
} from '../../services/match.service';
import type {
  LeaderboardCategory,
  LeaderboardResponse,
  LeaderboardUpdateEvent,
  MyParticipationResponse,
  MyPredictionsResponse,
  ParticipationActivity,
  PredictionBucketLabel,
} from '../../types/match';
import { FanParticipationPanel } from './FanParticipationPanel';
import { LeaderboardCard } from './LeaderboardCard';
import { PredictionPanel } from './PredictionPanel';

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
  const [category, setCategory] = useState<LeaderboardCategory>('predictions');
  const [scope, setScope] = useState<'current' | 'all'>('current');
  const [leaderboard, setLeaderboard] = useState<LeaderboardResponse | null>(null);
  const [isLoadingBoard, setIsLoadingBoard] = useState(true);
  const [boardError, setBoardError] = useState<string | null>(null);

  const [predictions, setPredictions] = useState<MyPredictionsResponse | null>(null);
  const [isLoadingPredictions, setIsLoadingPredictions] = useState(false);
  const [isSubmittingPrediction, setIsSubmittingPrediction] = useState(false);
  const [predictionFeedback, setPredictionFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const [participation, setParticipation] = useState<MyParticipationResponse | null>(null);
  const [isLoadingMine, setIsLoadingMine] = useState(false);
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null,
  );

  const lastVersionRef = useRef(0);
  const lastCycleRef = useRef(cycleNumber);
  const lastScopeRef = useRef(scope);
  const lastCategoryRef = useRef(category);
  const hasConnectedOnceRef = useRef(false);
  const wasDisconnectedRef = useRef(false);

  // Reset version cursor when match cycle, scope, or category changes.
  useEffect(() => {
    if (
      lastCycleRef.current !== cycleNumber ||
      lastScopeRef.current !== scope ||
      lastCategoryRef.current !== category
    ) {
      lastCycleRef.current = cycleNumber;
      lastScopeRef.current = scope;
      lastCategoryRef.current = category;
      lastVersionRef.current = 0;
    }
  }, [cycleNumber, scope, category]);

  const loadLeaderboard = useCallback(async () => {
    setIsLoadingBoard(true);
    setBoardError(null);
    try {
      const data = await fetchLeaderboard(matchId, scope, category);
      setLeaderboard((prev) => {
        if (
          prev &&
          prev.matchId === data.matchId &&
          prev.cycleNumber === data.cycleNumber &&
          prev.scope === data.scope &&
          prev.category === data.category &&
          prev.version > data.version
        ) {
          return prev;
        }
        lastVersionRef.current = Math.max(
          prev &&
            prev.cycleNumber === data.cycleNumber &&
            prev.scope === data.scope &&
            prev.category === data.category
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
  }, [matchId, scope, category]);

  const loadMyPredictions = useCallback(async () => {
    if (!isAuthenticated) {
      setPredictions(null);
      return;
    }
    setIsLoadingPredictions(true);
    try {
      const data = await fetchMyPredictions(matchId);
      setPredictions(data);
    } catch {
      // Keep last valid state silently on transient hiccups.
    } finally {
      setIsLoadingPredictions(false);
    }
  }, [matchId, isAuthenticated]);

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

  // Recover leaderboard & personal prediction state once on a TRUE WebSocket reconnect.
  useEffect(() => {
    if (isLiveConnected) {
      if (hasConnectedOnceRef.current && wasDisconnectedRef.current) {
        wasDisconnectedRef.current = false;
        void loadLeaderboard();
        void loadMyPredictions();
      }
      hasConnectedOnceRef.current = true;
      return;
    }
    if (hasConnectedOnceRef.current) {
      wasDisconnectedRef.current = true;
    }
  }, [isLiveConnected, loadLeaderboard, loadMyPredictions]);

  useEffect(() => {
    void loadLeaderboard();
  }, [loadLeaderboard, cycleNumber]);

  useEffect(() => {
    void loadMyPredictions();
  }, [loadMyPredictions, cycleNumber]);

  useEffect(() => {
    void loadMyParticipation();
  }, [loadMyParticipation, cycleNumber]);

  // Apply real-time WebSocket leaderboard updates guarded monotonically by version.
  useEffect(() => {
    if (!liveLeaderboard || liveLeaderboard.matchId !== matchId) {
      return;
    }
    const eventCategory = liveLeaderboard.category ?? 'achievements';
    if (eventCategory !== category || scope !== 'current') {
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
      category: eventCategory,
      scope: liveLeaderboard.scope,
      version: liveLeaderboard.version,
      updatedAt: liveLeaderboard.updatedAt,
      totalParticipants: liveLeaderboard.totalParticipants,
      entries: liveLeaderboard.entries,
    });

    if (eventCategory === 'predictions' && isAuthenticated) {
      void loadMyPredictions();
    } else if (eventCategory === 'achievements' && user) {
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
  }, [liveLeaderboard, matchId, category, scope, cycleNumber, user, isAuthenticated, loadMyPredictions]);

  async function handleSubmitPrediction(payload: {
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucketLabel;
  }): Promise<void> {
    if (isSubmittingPrediction) {
      return;
    }
    setIsSubmittingPrediction(true);
    setPredictionFeedback(null);

    try {
      await submitPrediction(matchId, payload);
      await loadMyPredictions();
      setPredictionFeedback({
        tone: 'success',
        text: `Prediction submitted: ${payload.bucket} runs for Innings ${payload.innings}, Over ${payload.over}.`,
      });
    } catch (error) {
      setPredictionFeedback({
        tone: 'error',
        text: extractApiErrorMessage(error, 'Could not submit prediction right now.'),
      });
      await loadMyPredictions();
    } finally {
      setIsSubmittingPrediction(false);
    }
  }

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
      if (
        category === 'achievements' &&
        scope === 'current' &&
        result.leaderboard.version >= lastVersionRef.current
      ) {
        lastVersionRef.current = result.leaderboard.version;
        setLeaderboard(result.leaderboard);
      } else if (category === 'achievements' && scope === 'all') {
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
          category={category}
          onCategoryChange={setCategory}
          scope={scope}
          onScopeChange={setScope}
          isLoading={isLoadingBoard}
          errorMessage={boardError}
          onRetry={() => void loadLeaderboard()}
          isLiveConnected={isLiveConnected}
        />
      </div>
      <div className="lg:col-span-5">
        {category === 'predictions' ? (
          <PredictionPanel
            isAuthenticated={isAuthenticated}
            data={predictions}
            isLoading={isLoadingPredictions}
            isSubmitting={isSubmittingPrediction}
            feedback={predictionFeedback}
            onSubmit={(payload) => void handleSubmitPrediction(payload)}
          />
        ) : (
          <FanParticipationPanel
            isAuthenticated={isAuthenticated}
            participation={participation}
            isLoading={isLoadingMine}
            submittingKey={submittingKey}
            feedback={feedback}
            onParticipate={(activity) => void handleParticipate(activity)}
          />
        )}
      </div>
    </div>
  );
}
