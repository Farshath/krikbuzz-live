import type {
  AskMatchResponse,
  ChatHistoryResponse,
  ChatMessage,
  CommentaryResponse,
  FullScorecard,
  InningsSummaryResponse,
  LeaderboardCategory,
  LeaderboardResponse,
  MyParticipationResponse,
  MyPredictionsResponse,
  ParticipationHistoryItem,
  PredictionBucketLabel,
  PredictionItem,
  ScoreboardSnapshot,
} from '../types/match';
import { API_BASE_URL, apiClient } from './api';

function notifyIfOfflineCacheResponse(headers: Record<string, unknown> | undefined): void {
  if (typeof window === 'undefined' || !headers) return;
  if (headers['x-krikbuzz-offline'] === '1') {
    window.dispatchEvent(new CustomEvent('krikbuzz:offline-cache-hit'));
  }
}

export async function fetchScoreboard(matchId: string): Promise<ScoreboardSnapshot> {
  const response = await apiClient.get<ScoreboardSnapshot>(
    `/matches/${encodeURIComponent(matchId)}/scoreboard`,
  );
  notifyIfOfflineCacheResponse(response.headers as Record<string, unknown>);
  return response.data;
}

export async function fetchFullScorecard(matchId: string): Promise<FullScorecard> {
  const response = await apiClient.get<FullScorecard>(
    `/matches/${encodeURIComponent(matchId)}/scorecard`,
  );
  notifyIfOfflineCacheResponse(response.headers as Record<string, unknown>);
  return response.data;
}

export async function fetchLeaderboard(
  matchId: string,
  scope: 'current' | 'all' = 'current',
  category: LeaderboardCategory = 'predictions',
): Promise<LeaderboardResponse> {
  const response = await apiClient.get<LeaderboardResponse>(
    `/matches/${encodeURIComponent(matchId)}/leaderboard`,
    { params: { scope, category } },
  );
  return response.data;
}

export async function fetchMyPredictions(matchId: string): Promise<MyPredictionsResponse> {
  const response = await apiClient.get<MyPredictionsResponse>(
    `/matches/${encodeURIComponent(matchId)}/predictions/me`,
  );
  return response.data;
}

export async function submitPrediction(
  matchId: string,
  payload: { innings: 1 | 2; over: number; bucket: PredictionBucketLabel },
): Promise<{ prediction: PredictionItem }> {
  const response = await apiClient.post<{ prediction: PredictionItem }>(
    `/matches/${encodeURIComponent(matchId)}/predictions`,
    payload,
  );
  return response.data;
}

export async function fetchChatHistory(
  matchId: string,
  options?: { before?: string; limit?: number },
): Promise<ChatHistoryResponse> {
  const response = await apiClient.get<ChatHistoryResponse>(
    `/matches/${encodeURIComponent(matchId)}/chat`,
    { params: { ...(options?.before ? { before: options.before } : {}), ...(options?.limit ? { limit: options.limit } : {}) } },
  );
  return response.data;
}

export async function postChatMessage(
  matchId: string,
  text: string,
): Promise<{ message: ChatMessage }> {
  const response = await apiClient.post<{ message: ChatMessage }>(
    `/matches/${encodeURIComponent(matchId)}/chat`,
    { text },
  );
  return response.data;
}

export async function fetchMatchCommentary(
  matchId: string,
  options?: { since?: number; limit?: number },
): Promise<CommentaryResponse> {
  const response = await apiClient.get<CommentaryResponse>(
    `/matches/${encodeURIComponent(matchId)}/commentary`,
    {
      params: {
        ...(options?.since !== undefined ? { since: options.since } : {}),
        ...(options?.limit !== undefined ? { limit: options.limit } : {}),
      },
    },
  );
  return response.data;
}

export async function askMatchQuestion(
  matchId: string,
  question: string,
): Promise<AskMatchResponse> {
  const response = await apiClient.post<AskMatchResponse>(
    `/matches/${encodeURIComponent(matchId)}/ask`,
    { question },
  );
  return response.data;
}

export async function fetchMyParticipation(matchId: string): Promise<MyParticipationResponse> {
  const response = await apiClient.get<MyParticipationResponse>(
    `/matches/${encodeURIComponent(matchId)}/participation/me`,
  );
  return response.data;
}

export async function fetchInningsSummaries(
  matchId: string,
  limit = 6,
): Promise<InningsSummaryResponse> {
  const response = await apiClient.get<InningsSummaryResponse>(
    `/matches/${encodeURIComponent(matchId)}/summaries`,
    { params: { limit } },
  );
  return response.data;
}

export async function submitParticipation(
  matchId: string,
  payload: { type: 'MATCH_CHECK_IN' | 'INNINGS_ENGAGEMENT'; inningsNumber?: 1 | 2 },
): Promise<{ participation: ParticipationHistoryItem; leaderboard: LeaderboardResponse }> {
  const response = await apiClient.post<{
    participation: ParticipationHistoryItem;
    leaderboard: LeaderboardResponse;
  }>(`/matches/${encodeURIComponent(matchId)}/participation`, payload);
  return response.data;
}

/**
 * Derives the native WebSocket endpoint URL without hardcoded production hostnames.
 * Uses ws:// for local HTTP development and wss:// for HTTPS deployments.
 */
export function buildMatchWebSocketUrl(matchId: string, since: number): string {
  const explicitWsBase = import.meta.env.VITE_WS_URL?.trim();
  let wsBase: string;

  if (explicitWsBase) {
    wsBase = explicitWsBase.replace(/\/+$/, '');
  } else if (/^https?:\/\//i.test(API_BASE_URL)) {
    const apiOrigin = new URL(API_BASE_URL);
    const protocol = apiOrigin.protocol === 'https:' ? 'wss:' : 'ws:';
    wsBase = `${protocol}//${apiOrigin.host}`;
  } else {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    wsBase = `${protocol}//${window.location.host}`;
  }

  return `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;
}
