import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { setApiAuthToken, setApiUnauthorizedHandler } from '../services/api';
import { loginRequest, signupRequest } from '../services/auth.service';
import type { AuthUser, LoginPayload, SignupPayload } from '../types/auth';

export interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  isAuthenticated: boolean;
  sessionNotice: string | null;
  clearSessionNotice: () => void;
  login: (payload: LoginPayload) => Promise<AuthUser>;
  signup: (payload: SignupPayload) => Promise<AuthUser>;
  logout: () => void;
}

// eslint-disable-next-line react-refresh/only-export-components
export const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Safely reads the `exp` claim from a JWT payload strictly to schedule UI auto-logout.
 * Never used for security or authorization decisions — the backend always verifies tokens.
 */
function readTokenExpiryMs(token: string): number | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) {
      return null;
    }
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const decoded = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof decoded.exp === 'number' ? decoded.exp * 1000 : null;
  } catch {
    return null;
  }
}

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const clearSession = useCallback((notice: string | null = null) => {
    setApiAuthToken(null);
    setToken(null);
    setUser(null);
    setSessionNotice(notice);
  }, []);

  const logout = useCallback(() => {
    clearSession(null);
  }, [clearSession]);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  useEffect(() => {
    setApiUnauthorizedHandler(() => {
      clearSession('Your session has expired or is no longer valid. Please log in again.');
    });

    return () => {
      setApiUnauthorizedHandler(null);
    };
  }, [clearSession]);

  useEffect(() => {
    if (!token) {
      return;
    }

    const expiryMs = readTokenExpiryMs(token);
    if (expiryMs === null) {
      return;
    }

    const remainingMs = expiryMs - Date.now();
    if (remainingMs <= 0) {
      clearSession('Your session has expired. Please log in again.');
      return;
    }

    const timer = window.setTimeout(() => {
      clearSession('Your session has expired. Please log in again.');
    }, remainingMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [token, clearSession]);

  const login = useCallback(async (payload: LoginPayload): Promise<AuthUser> => {
    const data = await loginRequest(payload);
    setApiAuthToken(data.token);
    setToken(data.token);
    setUser(data.user);
    setSessionNotice(null);
    return data.user;
  }, []);

  const signup = useCallback(async (payload: SignupPayload): Promise<AuthUser> => {
    const data = await signupRequest(payload);
    setApiAuthToken(data.token);
    setToken(data.token);
    setUser(data.user);
    setSessionNotice(null);
    return data.user;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      isAuthenticated: Boolean(user && token),
      sessionNotice,
      clearSessionNotice,
      login,
      signup,
      logout,
    }),
    [user, token, sessionNotice, clearSessionNotice, login, signup, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
