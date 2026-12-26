import type {
  FullScorecard,
  LeaderboardResponse,
  MyParticipationResponse,
  ParticipationHistoryItem,
  ScoreboardSnapshot,
} from '../types/match';
import { API_BASE_URL, apiClient } from './api';

export async function fetchScoreboard(matchId: string): Promise<ScoreboardSnapshot> {
  const response = await apiClient.get<ScoreboardSnapshot>(
    `/matches/${encodeURIComponent(matchId)}/scoreboard`,
  );
  return response.data;
}

export async function fetchFullScorecard(matchId: string): Promise<FullScorecard> {
  const response = await apiClient.get<FullScorecard>(
    `/matches/${encodeURIComponent(matchId)}/scorecard`,
  );
  return response.data;
}

export async function fetchLeaderboard(
  matchId: string,
  scope: 'current' | 'all' = 'current',
): Promise<LeaderboardResponse> {
  const response = await apiClient.get<LeaderboardResponse>(
    `/matches/${encodeURIComponent(matchId)}/leaderboard`,
    { params: { scope } },
  );
  return response.data;
}

export async function fetchMyParticipation(matchId: string): Promise<MyParticipationResponse> {
  const response = await apiClient.get<MyParticipationResponse>(
    `/matches/${encodeURIComponent(matchId)}/participation/me`,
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
  } else {
    const apiOrigin = new URL(API_BASE_URL);
    const protocol = apiOrigin.protocol === 'https:' ? 'wss:' : 'ws:';
    wsBase = `${protocol}//${apiOrigin.host}`;
  }

  return `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${encodeURIComponent(String(since))}`;
}
