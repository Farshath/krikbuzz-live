import type { FullScorecard, ScoreboardSnapshot } from '../types/match';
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
