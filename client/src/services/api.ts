import axios, { type InternalAxiosRequestConfig } from 'axios';

const DEFAULT_API_URL = import.meta.env.PROD ? '/api' : 'http://localhost:5000/api';

export const API_BASE_URL = (import.meta.env.VITE_API_URL?.trim() || DEFAULT_API_URL).replace(
  /\/+$/,
  '',
);

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
  withCredentials: true,
  headers: {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  },
});

// Access token lives strictly in memory (never persisted to localStorage).
// Long-lived session persistence uses an HttpOnly refresh cookie scoped to /api/auth.
let inMemoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;
let refreshHandler: (() => Promise<string | null>) | null = null;

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retryAfterRefresh?: boolean;
}

export function setApiAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function setApiUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function setApiRefreshHandler(handler: (() => Promise<string | null>) | null): void {
  refreshHandler = handler;
}

apiClient.interceptors.request.use((config) => {
  if (inMemoryToken) {
    config.headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      const originalConfig = error.config as RetryableRequestConfig | undefined;
      const requestUrl = originalConfig?.url ?? '';
      const isAuthLifecycleEndpoint =
        requestUrl.includes('/auth/login') ||
        requestUrl.includes('/auth/signup') ||
        requestUrl.includes('/auth/refresh') ||
        requestUrl.includes('/auth/logout');

      if (!isAuthLifecycleEndpoint && originalConfig && !originalConfig._retryAfterRefresh && refreshHandler) {
        originalConfig._retryAfterRefresh = true;
        const freshToken = await refreshHandler();
        if (freshToken) {
          originalConfig.headers.Authorization = `Bearer ${freshToken}`;
          return apiClient.request(originalConfig);
        }
      }

      if (!isAuthLifecycleEndpoint && unauthorizedHandler) {
        unauthorizedHandler();
      }
    }
    return Promise.reject(error);
  },
);
