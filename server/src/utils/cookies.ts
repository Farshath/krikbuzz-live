import type { Response } from 'express';

export const REFRESH_COOKIE_NAME = 'krikbuzz_rt';
export const SESSION_HINT_COOKIE_NAME = 'krikbuzz_has_session';

/**
 * Lightweight RFC 6265 cookie parser — zero extra runtime dependencies.
 * Never logs cookie values.
 */
export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) {
    return result;
  }

  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) {
      continue;
    }
    const name = part.slice(0, idx).trim();
    const rawValue = part.slice(idx + 1).trim();
    if (!name) {
      continue;
    }
    try {
      result[name] = decodeURIComponent(rawValue);
    } catch {
      result[name] = rawValue;
    }
  }

  return result;
}

export interface CookieConfig {
  secure: boolean;
  sameSite: 'lax' | 'strict' | 'none';
  maxAgeMs: number;
}

export function setAuthCookies(
  res: Response,
  rawRefreshToken: string,
  config: CookieConfig,
): void {
  const effectiveSecure = config.sameSite === 'none' ? true : config.secure;

  res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, {
    httpOnly: true,
    secure: effectiveSecure,
    sameSite: config.sameSite,
    path: '/api/auth',
    maxAge: config.maxAgeMs,
  });

  // Non-sensitive boolean hint cookie lets guest page loads skip POST /api/auth/refresh
  // cleanly without producing an unnecessary 401 console error. Contains zero secrets.
  res.cookie(SESSION_HINT_COOKIE_NAME, '1', {
    httpOnly: false,
    secure: effectiveSecure,
    sameSite: config.sameSite,
    path: '/',
    maxAge: config.maxAgeMs,
  });
}

export function clearAuthCookies(
  res: Response,
  config: Pick<CookieConfig, 'secure' | 'sameSite'>,
): void {
  const effectiveSecure = config.sameSite === 'none' ? true : config.secure;

  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: effectiveSecure,
    sameSite: config.sameSite,
    path: '/api/auth',
  });

  res.clearCookie(SESSION_HINT_COOKIE_NAME, {
    httpOnly: false,
    secure: effectiveSecure,
    sameSite: config.sameSite,
    path: '/',
  });
}
