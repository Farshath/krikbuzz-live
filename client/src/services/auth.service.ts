import axios from 'axios';
import type { AuthResponse, AuthUser, LoginPayload, SignupPayload } from '../types/auth';
import { apiClient } from './api';

export async function signupRequest(payload: SignupPayload): Promise<AuthResponse> {
  const response = await apiClient.post<AuthResponse>('/auth/signup', payload);
  return response.data;
}

export async function loginRequest(payload: LoginPayload): Promise<AuthResponse> {
  const response = await apiClient.post<AuthResponse>('/auth/login', payload);
  return response.data;
}

export async function refreshSessionRequest(): Promise<AuthResponse> {
  const response = await apiClient.post<AuthResponse>('/auth/refresh');
  return response.data;
}

export async function logoutRequest(): Promise<void> {
  await apiClient.post('/auth/logout');
}

/**
 * Checks the non-sensitive boolean session hint cookie so anonymous guests
 * do not trigger an expected HTTP 401 console error on initial page load.
 */
export function hasSessionHintCookie(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  return document.cookie.split(';').some((part) => part.trim() === 'krikbuzz_has_session=1');
}

export async function fetchCurrentUser(): Promise<AuthUser> {
  const response = await apiClient.get<{ user: AuthUser }>('/auth/me');
  return response.data.user;
}

export function extractApiErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { error?: unknown } | undefined;
    if (data && typeof data.error === 'string' && data.error.trim().length > 0) {
      return data.error;
    }
    if (error.response?.status === 429) {
      return 'Too many attempts. Please wait a moment and try again.';
    }
    if (error.code === 'ECONNABORTED') {
      return 'The request timed out. Please try again.';
    }
    if (!error.response) {
      return 'Cannot reach the server. Please make sure the backend is running.';
    }
  }
  return fallback;
}
