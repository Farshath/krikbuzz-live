import { apiClient } from './api';
import type { HealthResponse } from '../types/health';

function isHealthResponse(data: unknown): data is HealthResponse {
  return (
    typeof data === 'object' &&
    data !== null &&
    'status' in data &&
    (data as Record<string, unknown>).status === 'ok'
  );
}

export async function fetchBackendHealth(): Promise<HealthResponse> {
  const response = await apiClient.get<unknown>('/health');

  if (response.status !== 200 || !isHealthResponse(response.data)) {
    throw new Error('Unexpected health response from backend.');
  }

  return response.data;
}
