import crypto from 'node:crypto';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createAuthService } from '../src/services/auth.service';
import type {
  AuthUserRepository,
  RefreshSessionRepository,
  StoredAuthUser,
  StoredRefreshSession,
} from '../src/types/auth';
import { REFRESH_COOKIE_NAME, SESSION_HINT_COOKIE_NAME } from '../src/utils/cookies';

const TEST_JWT_SECRET = crypto.randomBytes(48).toString('base64url');

function extractCookieValue(setCookies: string[] | undefined, name: string): string | null {
  if (!setCookies) {
    return null;
  }
  for (const header of setCookies) {
    if (header.startsWith(`${name}=`)) {
      return header.split(';')[0].slice(name.length + 1);
    }
  }
  return null;
}

function getSetCookieLine(setCookies: string[] | undefined, name: string): string | undefined {
  return setCookies?.find((line) => line.startsWith(`${name}=`));
}

describe('Phase 6B Session Persistence (HttpOnly Refresh Cookie Rotation & Revocation)', () => {
  let users: StoredAuthUser[];
  let sessions: StoredRefreshSession[];
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.JWT_EXPIRES_IN = '15m';
    process.env.JWT_ISSUER = 'krikbuzz-live-test';
    process.env.JWT_AUDIENCE = 'krikbuzz-live-test-users';
  });

  beforeEach(() => {
    users = [];
    sessions = [];
    let nextUserId = 1;
    let nextSessionId = 1;

    const userRepo: AuthUserRepository = {
      async findByEmail(email) {
        return users.find((u) => u.email === email) ?? null;
      },
      async findById(id) {
        const u = users.find((item) => item.id === id);
        return u ? { id: u.id, email: u.email, name: u.name, role: u.role } : null;
      },
      async create(input) {
        const created: StoredAuthUser = { id: `u_${nextUserId++}`, ...input };
        users.push(created);
        return { id: created.id, email: created.email, name: created.name, role: created.role };
      },
    };

    const refreshRepo: RefreshSessionRepository = {
      async create(input) {
        const row: StoredRefreshSession = {
          id: `rs_${nextSessionId++}`,
          ...input,
          revokedAt: null,
          replacedByTokenHash: null,
        };
        sessions.push(row);
        return row;
      },
      async findByTokenHash(tokenHash) {
        return sessions.find((s) => s.tokenHash === tokenHash) ?? null;
      },
      async findActiveByFamily(familyId, now) {
        return (
          sessions
            .filter((s) => s.familyId === familyId && s.revokedAt === null && s.expiresAt > now)
            .pop() ?? null
        );
      },
      async rotate(input) {
        const old = sessions.find((s) => s.id === input.oldSessionId && s.revokedAt === null);
        if (!old) {
          return null;
        }
        old.revokedAt = input.now;
        old.replacedByTokenHash = input.newTokenHash;
        const created: StoredRefreshSession = {
          id: `rs_${nextSessionId++}`,
          userId: input.userId,
          tokenHash: input.newTokenHash,
          familyId: input.familyId,
          expiresAt: input.expiresAt,
          revokedAt: null,
          replacedByTokenHash: null,
        };
        sessions.push(created);
        return created;
      },
      async revokeFamily(familyId, now) {
        for (const s of sessions) {
          if (s.familyId === familyId && s.revokedAt === null) {
            s.revokedAt = now;
          }
        }
      },
      async revokeByTokenHash(tokenHash, now) {
        for (const s of sessions) {
          if (s.tokenHash === tokenHash && s.revokedAt === null) {
            s.revokedAt = now;
          }
        }
      },
    };

    const authService = createAuthService(userRepo, refreshRepo);
    app = createApp({
      auth: {
        authService,
        rateLimiter: (_req, _res, next) => next(),
      },
    });
  });

  it('sets HttpOnly refresh cookie and non-sensitive hint cookie on signup without changing JSON contract', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Session Fan',
      email: 'fan@example.com',
      password: 'StrongPassword123!',
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({ email: 'fan@example.com', name: 'Session Fan', role: 'fan' });
    expect(res.body.refreshToken).toBeUndefined();

    const setCookies = res.headers['set-cookie'] as string[] | undefined;
    const rtLine = getSetCookieLine(setCookies, REFRESH_COOKIE_NAME);
    const hintLine = getSetCookieLine(setCookies, SESSION_HINT_COOKIE_NAME);
    expect(rtLine).toBeDefined();
    expect(rtLine).toContain('HttpOnly');
    expect(rtLine).toContain('Path=/api/auth');
    expect(rtLine).toContain('SameSite=Lax');
    expect(hintLine).toBeDefined();
    expect(hintLine).toContain('=1');

    // Stored token in DB MUST be hashed, never plaintext.
    const rawCookie = extractCookieValue(setCookies, REFRESH_COOKIE_NAME);
    expect(rawCookie).toBeTruthy();
    expect(sessions).toHaveLength(1);
    expect(sessions[0].tokenHash).not.toBe(rawCookie);
  });

  it('rotates refresh token on POST /api/auth/refresh and restores valid user session', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      name: 'Rotate Fan',
      email: 'rotate@example.com',
      password: 'StrongPassword123!',
    });
    const rt1 = extractCookieValue(signup.headers['set-cookie'] as string[], REFRESH_COOKIE_NAME);
    expect(rt1).toBeTruthy();

    const refresh = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${rt1}`);

    expect(refresh.status).toBe(200);
    expect(typeof refresh.body.token).toBe('string');
    expect(refresh.body.user.email).toBe('rotate@example.com');

    const rt2 = extractCookieValue(refresh.headers['set-cookie'] as string[], REFRESH_COOKIE_NAME);
    expect(rt2).toBeTruthy();
    expect(rt2).not.toBe(rt1);

    // Rotated access token works against GET /api/auth/me.
    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${refresh.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('rotate@example.com');
  });

  it('allows a just-rotated token within the 10s grace window (aborted reload / concurrent tab) while keeping delayed reuse detection', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      name: 'Grace Test',
      email: 'grace@example.com',
      password: 'StrongPassword123!',
    });
    const rt1 = extractCookieValue(signup.headers['set-cookie'] as string[], REFRESH_COOKIE_NAME)!;

    // First refresh rotates rt1 -> rt2
    const refresh1 = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${rt1}`);
    expect(refresh1.status).toBe(200);

    // Presenting rt1 immediately (e.g. aborted reload or concurrent tab) succeeds safely!
    const graceAttempt = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${rt1}`);
    expect(graceAttempt.status).toBe(200);
    const rt3 = extractCookieValue(graceAttempt.headers['set-cookie'] as string[], REFRESH_COOKIE_NAME)!;
    expect(rt3).toBeTruthy();
  });

  it('detects delayed refresh token reuse (>10s after rotation) and revokes the entire session family', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      name: 'Reuse Test',
      email: 'reuse@example.com',
      password: 'StrongPassword123!',
    });
    const rt1 = extractCookieValue(signup.headers['set-cookie'] as string[], REFRESH_COOKIE_NAME)!;

    const refresh1 = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${rt1}`);
    const rt2 = extractCookieValue(refresh1.headers['set-cookie'] as string[], REFRESH_COOKIE_NAME)!;

    // Age rt1's revocation past the 10s grace window to simulate delayed token theft/reuse.
    sessions[0].revokedAt = new Date(Date.now() - 15_000);

    const reuseAttempt = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${rt1}`);
    expect(reuseAttempt.status).toBe(401);

    // Even the legitimate rt2 from the same family is now revoked.
    const followUp = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${rt2}`);
    expect(followUp.status).toBe(401);
  });

  it('revokes session family and clears cookies on POST /api/auth/logout', async () => {
    const loginSignup = await request(app).post('/api/auth/signup').send({
      name: 'Logout Test',
      email: 'logout@example.com',
      password: 'StrongPassword123!',
    });
    const rt = extractCookieValue(loginSignup.headers['set-cookie'] as string[], REFRESH_COOKIE_NAME)!;

    const logout = await request(app)
      .post('/api/auth/logout')
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${rt}`);

    expect(logout.status).toBe(200);
    expect(logout.body).toEqual({ ok: true });
    expect(sessions.every((s) => s.revokedAt !== null)).toBe(true);

    const afterLogout = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE_NAME}=${rt}`);
    expect(afterLogout.status).toBe(401);
  });

  it('rejects cross-site CSRF origins on /refresh and /logout', async () => {
    const refreshCsrf = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', 'https://evil.example.com');
    expect(refreshCsrf.status).toBe(403);

    const logoutCsrf = await request(app)
      .post('/api/auth/logout')
      .set('Origin', 'https://evil.example.com');
    expect(logoutCsrf.status).toBe(403);
  });
});
