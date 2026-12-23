export interface HealthResponse {
  status: 'ok';
}

export type ConnectionState = 'checking' | 'connected' | 'unavailable';

export interface HealthCheckResult {
  state: ConnectionState;
  lastChecked: Date | null;
  errorMessage: string | null;
}
