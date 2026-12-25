import { createContext, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  setApiAuthToken,
  setApiRefreshHandler,
  setApiUnauthorizedHandler,
} from '../services/api';
import {
  hasSessionHintCookie,
  loginRequest,
  logoutRequest,
  refreshSessionRequest,
  signupRequest,
} from '../services/auth.service';
import type { AuthUser, LoginPayload, SignupPayload } from '../types/auth';

const AUTH_CHANNEL_NAME = 'krikbuzz-auth';
const PROACTIVE_REFRESH_BUFFER_MS = 60_000;

export interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  isAuthenticated: boolean;
  isAuthReady: boolean;
  sessionNotice: string | null;
  clearSessionNotice: () => void;
  login: (payload: LoginPayload) => Promise<AuthUser>;
  signup: (payload: SignupPayload) => Promise<AuthUser>;
  logout: () => void;
}

// eslint-disable-next-line react-refresh/only-export-components
export const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Safely reads the `exp` claim from a JWT payload strictly to schedule silent refresh.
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
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const refreshPromiseRef = useRef<Promise<string | null> | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const mountedRef = useRef(true);

  const clearSession = useCallback((notice: string | null = null) => {
    setApiAuthToken(null);
    if (mountedRef.current) {
      setToken(null);
      setUser(null);
      setSessionNotice(notice);
    }
  }, []);

  const broadcastAuthEvent = useCallback((type: 'login' | 'logout') => {
    try {
      channelRef.current?.postMessage({ type });
    } catch {
      // BroadcastChannel may be unavailable in restricted contexts.
    }
  }, []);

  // Single-flight refresh mutex prevents duplicate concurrent refresh calls across
  // React StrictMode double-mounts or parallel 401 API responses.
  const performRefresh = useCallback(async (): Promise<string | null> => {
    if (refreshPromiseRef.current) {
      return refreshPromiseRef.current;
    }

    const promise = (async () => {
      try {
        const data = await refreshSessionRequest();
        setApiAuthToken(data.token);
        if (mountedRef.current) {
          setToken(data.token);
          setUser(data.user);
          setSessionNotice(null);
        }
        return data.token;
      } catch {
        setApiAuthToken(null);
        if (mountedRef.current) {
          setToken(null);
          setUser(null);
        }
        return null;
      } finally {
        refreshPromiseRef.current = null;
      }
    })();

    refreshPromiseRef.current = promise;
    return promise;
  }, []);

  const logout = useCallback(() => {
    clearSession(null);
    broadcastAuthEvent('logout');
    void logoutRequest().catch(() => {
      // Local state is already cleared; backend cookie expires naturally on network failure.
    });
  }, [clearSession, broadcastAuthEvent]);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    setApiUnauthorizedHandler(() => {
      clearSession('Your session has expired or is no longer valid. Please log in again.');
    });
    setApiRefreshHandler(performRefresh);

    // Cross-tab logout/login synchronization (never transmits tokens).
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
      channelRef.current = channel;
      channel.onmessage = (event: MessageEvent<{ type?: string }>) => {
        if (event.data?.type === 'logout') {
          clearSession(null);
        } else if (event.data?.type === 'login') {
          void performRefresh();
        }
      };
    }

    // Restore session silently ONLY when the non-sensitive hint cookie is present,
    // avoiding noisy 401 console errors for anonymous guest visitors.
    if (hasSessionHintCookie()) {
      void performRefresh().finally(() => {
        if (mountedRef.current) {
          setIsAuthReady(true);
        }
      });
    } else {
      setIsAuthReady(true);
    }

    return () => {
      mountedRef.current = false;
      setApiUnauthorizedHandler(null);
      setApiRefreshHandler(null);
      if (channel) {
        channel.close();
        channelRef.current = null;
      }
    };
  }, [clearSession, performRefresh]);

  // Proactively rotate access token shortly before expiry while a user stays active.
  useEffect(() => {
    if (!token) {
      return;
    }

    const expiryMs = readTokenExpiryMs(token);
    if (expiryMs === null) {
      return;
    }

    const refreshDelay = Math.max(0, expiryMs - Date.now() - PROACTIVE_REFRESH_BUFFER_MS);
    const timer = window.setTimeout(() => {
      void performRefresh().then((fresh) => {
        if (!fresh) {
          clearSession('Your session has expired. Please log in again.');
        }
      });
    }, refreshDelay);

    return () => {
      window.clearTimeout(timer);
    };
  }, [token, performRefresh, clearSession]);

  const login = useCallback(
    async (payload: LoginPayload): Promise<AuthUser> => {
      const data = await loginRequest(payload);
      setApiAuthToken(data.token);
      setToken(data.token);
      setUser(data.user);
      setSessionNotice(null);
      broadcastAuthEvent('login');
      return data.user;
    },
    [broadcastAuthEvent],
  );

  const signup = useCallback(
    async (payload: SignupPayload): Promise<AuthUser> => {
      const data = await signupRequest(payload);
      setApiAuthToken(data.token);
      setToken(data.token);
      setUser(data.user);
      setSessionNotice(null);
      broadcastAuthEvent('login');
      return data.user;
    },
    [broadcastAuthEvent],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      isAuthenticated: Boolean(user && token),
      isAuthReady,
      sessionNotice,
      clearSessionNotice,
      login,
      signup,
      logout,
    }),
    [user, token, isAuthReady, sessionNotice, clearSessionNotice, login, signup, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
