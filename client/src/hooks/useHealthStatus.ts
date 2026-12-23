import { useCallback, useEffect, useState } from 'react';
import { fetchBackendHealth } from '../services/health.service';
import type { HealthCheckResult } from '../types/health';

export function useHealthStatus() {
  const [result, setResult] = useState<HealthCheckResult>({
    state: 'checking',
    lastChecked: null,
    errorMessage: null,
  });

  const checkHealth = useCallback(async () => {
    setResult((prev) => ({
      ...prev,
      state: 'checking',
      errorMessage: null,
    }));

    try {
      await fetchBackendHealth();
      setResult({
        state: 'connected',
        lastChecked: new Date(),
        errorMessage: null,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to reach the backend service.';
      setResult({
        state: 'unavailable',
        lastChecked: new Date(),
        errorMessage: message,
      });
    }
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  return {
    ...result,
    refresh: checkHealth,
  };
}
