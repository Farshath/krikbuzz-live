import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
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
import { signAuthToken, verifyAuthToken } from '../src/utils/jwt';
import { hashPassword, verifyPassword } from '../src/utils/password';

const TEST_JWT_SECRET = crypto.randomBytes(48).toString('base64url');
const TEST_ISSUER = 'krikbuzz-live-test';
const TEST_AUDIENCE = 'krikbuzz-live-test-users';

interface InMemoryRepoHandle {
  repository: AuthUserRepository;
  users: StoredAuthUser[];
  seedAdmin: (input: { email: string; name: string; password: string }) => Promise<StoredAuthUser>;
  deleteById: (id: string) => void;
}

function createInMemoryAuthRepository(): InMemoryRepoHandle {
  const users: StoredAuthUser[] = [];
  let nextId = 1;

  const repository: AuthUserRepository = {
    async findByEmail(email) {
      return users.find((user) => user.email === email) ?? null;
    },
    async findById(id) {
      const user = users.find((item) => item.id === id);
      if (!user) {
        return null;
      }
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      };
    },
    async create(input) {
      if (users.some((user) => user.email === input.email)) {
        const duplicateError = new Error('Unique constraint failed') as Error & { code: string };
        duplicateError.code = 'P2002';
        throw duplicateError;
      }
      const created: StoredAuthUser = {
        id: `usr_${nextId++}`,
        name: input.name,
        email: input.email,
        passwordHash: input.passwordHash,
        role: input.role,
      };
      users.push(created);
      return {
        id: created.id,
        email: created.email,
        name: created.name,
        role: created.role,
      };
    },
  };

  return {
    repository,
    users,
    async seedAdmin({ email, name, password }) {
      const passwordHash = await hashPassword(password);
      const admin: StoredAuthUser = {
        id: `usr_${nextId++}`,
        name,
        email: email.trim().toLowerCase(),
        passwordHash,
        role: 'ADMIN',
      };
      users.push(admin);
      return admin;
    },
    deleteById(id) {
      const index = users.findIndex((item) => item.id === id);
      if (index >= 0) {
        users.splice(index, 1);
      }
    },
  };
}

function createInMemoryRefreshSessionRepository(): RefreshSessionRepository {
  const sessions: StoredRefreshSession[] = [];
  let nextId = 1;
  return {
    async create(input) {
      const row: StoredRefreshSession = {
        id: `rs_${nextId++}`,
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
      if (!old) return null;
      old.revokedAt = input.now;
      old.replacedByTokenHash = input.newTokenHash;
      const created: StoredRefreshSession = {
        id: `rs_${nextId++}`,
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
        if (s.familyId === familyId && s.revokedAt === null) s.revokedAt = now;
      }
    },
    async revokeByTokenHash(tokenHash, now) {
      for (const s of sessions) {
        if (s.tokenHash === tokenHash && s.revokedAt === null) s.revokedAt = now;
      }
    },
  };
}

describe('Authentication, JWT & Role-Based Authorization (Mocked Repository)', () => {
  let repoHandle: InMemoryRepoHandle;
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.JWT_EXPIRES_IN = '1h';
    process.env.JWT_ISSUER = TEST_ISSUER;
    process.env.JWT_AUDIENCE = TEST_AUDIENCE;
  });

  beforeEach(() => {
    repoHandle = createInMemoryAuthRepository();
    const authService = createAuthService(
      repoHandle.repository,
      createInMemoryRefreshSessionRepository(),
    );
    app = createApp({
      auth: {
        authService,
        rateLimitOptions: { windowMs: 60_000, limit: 100 },
      },
    });
  });

  it('1. signs up a new fan user, returns 201, token, and sanitized user without passwordHash', async () => {
    const response = await request(app).post('/api/auth/signup').send({
      name: '  Aravind Karthik  ',
      email: 'aravind@example.com',
      password: 'StrongPassword123!',
    });

    expect(response.status).toBe(201);
    expect(typeof response.body.token).toBe('string');
    expect(response.body.user).toEqual({
      id: expect.any(String),
      email: 'aravind@example.com',
      name: 'Aravind Karthik',
      role: 'fan',
    });
    expect(response.body.user).not.toHaveProperty('passwordHash');
    expect(JSON.stringify(response.body)).not.toContain('StrongPassword123!');
  });

  it('2. logs in an existing user and returns 200 with JWT and sanitized user', async () => {
    await request(app).post('/api/auth/signup').send({
      name: 'Fan One',
      email: 'fan@example.com',
      password: 'ValidPassword123!',
    });

    const response = await request(app).post('/api/auth/login').send({
      email: 'fan@example.com',
      password: 'ValidPassword123!',
    });

    expect(response.status).toBe(200);
    expect(typeof response.body.token).toBe('string');
    expect(response.body.user.role).toBe('fan');
    expect(response.body.user).not.toHaveProperty('passwordHash');
  });

  it('3. rejects duplicate email registration with 409', async () => {
    await request(app).post('/api/auth/signup').send({
      name: 'First User',
      email: 'dup@example.com',
      password: 'StrongPassword123!',
    });

    const duplicate = await request(app).post('/api/auth/signup').send({
      name: 'Second User',
      email: 'DUP@Example.com',
      password: 'AnotherPassword123!',
    });

    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toEqual({ error: 'An account with this email already exists' });
  });

  it('4. rejects invalid email format with 400', async () => {
    const response = await request(app).post('/api/auth/signup').send({
      name: 'Bad Email',
      email: 'not-an-email',
      password: 'StrongPassword123!',
    });

    expect(response.status).toBe(400);
  });

  it('5. rejects missing password with 400', async () => {
    const response = await request(app).post('/api/auth/signup').send({
      name: 'No Pass',
      email: 'nopass@example.com',
    });

    expect(response.status).toBe(400);
  });

  it('6. rejects too-short password and accepts 64+ character passwords verbatim', async () => {
    const tooShort = await request(app).post('/api/auth/signup').send({
      name: 'Short Pass',
      email: 'short@example.com',
      password: '1234567',
    });
    expect(tooShort.status).toBe(400);

    const longPassword = 'A'.repeat(72) + ' ! ';
    const validLong = await request(app).post('/api/auth/signup').send({
      name: 'Long Pass',
      email: 'long@example.com',
      password: longPassword,
    });
    expect(validLong.status).toBe(201);

    // Confirm passwords are NOT silently trimmed.
    const trimmedLogin = await request(app).post('/api/auth/login').send({
      email: 'long@example.com',
      password: longPassword.trim(),
    });
    expect(trimmedLogin.status).toBe(401);

    const exactLogin = await request(app).post('/api/auth/login').send({
      email: 'long@example.com',
      password: longPassword,
    });
    expect(exactLogin.status).toBe(200);
  });

  it('7. rejects incorrect login password with generic 401 error', async () => {
    await request(app).post('/api/auth/signup').send({
      name: 'Fan Two',
      email: 'fan2@example.com',
      password: 'CorrectPassword123!',
    });

    const response = await request(app).post('/api/auth/login').send({
      email: 'fan2@example.com',
      password: 'WrongPassword123!',
    });

    expect(response.status).toBe(401);
    expect(response.body).toStrictEqual({ error: 'Invalid email or password' });
  });

  it('8. rejects unknown user email with the same generic 401 error', async () => {
    const response = await request(app).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'AnyPassword123!',
    });

    expect(response.status).toBe(401);
    expect(response.body).toStrictEqual({ error: 'Invalid email or password' });
  });

  it('9. rejects public signup attempts to inject role=ADMIN', async () => {
    const response = await request(app).post('/api/auth/signup').send({
      name: 'Sneaky User',
      email: 'sneaky@example.com',
      password: 'StrongPassword123!',
      role: 'ADMIN',
    });

    expect(response.status).toBe(400);
    expect(repoHandle.users).toHaveLength(0);
  });

  it('10 & 11. hashes passwords with Argon2id and verifies them accurately', async () => {
    const password = 'MyUniqueCricketPassword!42';
    const hash = await hashPassword(password);

    expect(hash).toMatch(/^\$argon2id\$/);
    expect(hash).not.toBe(password);
    expect(await verifyPassword(hash, password)).toBe(true);
    expect(await verifyPassword(hash, 'wrong-password')).toBe(false);
    expect(await verifyPassword('not-a-valid-hash', password)).toBe(false);
  });

  it('12. excludes passwordHash from signup, login, me, and admin responses', async () => {
    const admin = await repoHandle.seedAdmin({
      email: 'admin@example.com',
      name: 'Match Admin',
      password: 'AdminPassword123!',
    });

    const loginRes = await request(app).post('/api/auth/login').send({
      email: admin.email,
      password: 'AdminPassword123!',
    });
    expect(JSON.stringify(loginRes.body)).not.toContain('passwordHash');
    expect(JSON.stringify(loginRes.body)).not.toContain('$argon2');

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.token}`);
    expect(JSON.stringify(meRes.body)).not.toContain('passwordHash');

    const adminRes = await request(app)
      .get('/api/admin/status')
      .set('Authorization', `Bearer ${loginRes.body.token}`);
    expect(JSON.stringify(adminRes.body)).not.toContain('passwordHash');
  });

  it('13. generates and verifies valid HS256 JWT with standard claims only', () => {
    const token = signAuthToken('usr_123');
    const payload = verifyAuthToken(token);

    expect(payload.sub).toBe('usr_123');
    expect(payload.iss).toBe(TEST_ISSUER);
    expect(payload.aud).toBe(TEST_AUDIENCE);
    expect(payload.exp).toBeGreaterThan(payload.iat);
  });

  it('14. rejects expired JWT with 401', async () => {
    await request(app).post('/api/auth/signup').send({
      name: 'Expired User',
      email: 'expired@example.com',
      password: 'StrongPassword123!',
    });

    const expiredToken = jwt.sign({}, TEST_JWT_SECRET, {
      algorithm: 'HS256',
      subject: repoHandle.users[0].id,
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
      expiresIn: -10,
    });

    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);

    expect(response.status).toBe(401);
  });

  it('15. rejects JWT signed with wrong secret or unsupported algorithm', async () => {
    const forgedToken = jwt.sign({}, 'different-secret-that-is-at-least-32-characters-long', {
      algorithm: 'HS256',
      subject: 'usr_1',
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
      expiresIn: '1h',
    });

    const unsignedToken = jwt.sign(
      { sub: 'usr_1', iss: TEST_ISSUER, aud: TEST_AUDIENCE },
      '',
      { algorithm: 'none' },
    );

    const forgedRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${forgedToken}`);
    expect(forgedRes.status).toBe(401);

    const unsignedRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${unsignedToken}`);
    expect(unsignedRes.status).toBe(401);
  });

  it('16 & 17. rejects missing and malformed Bearer headers with 401', async () => {
    const missing = await request(app).get('/api/auth/me');
    expect(missing.status).toBe(401);

    const wrongScheme = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Basic abc123');
    expect(wrongScheme.status).toBe(401);

    const emptyBearer = await request(app).get('/api/auth/me').set('Authorization', 'Bearer   ');
    expect(emptyBearer.status).toBe(401);

    const extraParts = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer part1 part2');
    expect(extraParts.status).toBe(401);
  });

  it('18. returns authenticated profile for GET /api/auth/me with valid Bearer token', async () => {
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Profile Fan',
      email: 'profile@example.com',
      password: 'StrongPassword123!',
    });

    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${signupRes.body.token}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      user: {
        id: signupRes.body.user.id,
        email: 'profile@example.com',
        name: 'Profile Fan',
        role: 'fan',
      },
    });
  });

  it('19. denies FAN access to GET /api/admin/status with 403', async () => {
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Regular Fan',
      email: 'regular@example.com',
      password: 'StrongPassword123!',
    });

    const response = await request(app)
      .get('/api/admin/status')
      .set('Authorization', `Bearer ${signupRes.body.token}`)
      .set('x-user-role', 'admin')
      .query({ role: 'admin' });

    expect(response.status).toBe(403);
  });

  it('20. grants ADMIN access to GET /api/admin/status with 200', async () => {
    await repoHandle.seedAdmin({
      email: 'ops@example.com',
      name: 'Ops Admin',
      password: 'AdminPassword123!',
    });

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'ops@example.com',
      password: 'AdminPassword123!',
    });

    const response = await request(app)
      .get('/api/admin/status')
      .set('Authorization', `Bearer ${loginRes.body.token}`);

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.user.role).toBe('admin');
  });

  it('21. enforces rate limiting with 429 after exceeding configured threshold', async () => {
    const limitedApp = createApp({
      auth: {
        authService: createAuthService(repoHandle.repository),
        rateLimitOptions: { windowMs: 60_000, limit: 2 },
      },
    });

    const payload = { email: 'missing@example.com', password: 'WrongPassword123!' };
    const first = await request(limitedApp).post('/api/auth/login').send(payload);
    const second = await request(limitedApp).post('/api/auth/login').send(payload);
    const third = await request(limitedApp).post('/api/auth/login').send(payload);

    expect(first.status).toBe(401);
    expect(second.status).toBe(401);
    expect(third.status).toBe(429);
    expect(third.body).toEqual({
      error: 'Too many authentication attempts. Please try again later.',
    });
  });

  it('22. normalizes email addresses consistently across signup and login', async () => {
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Normalized User',
      email: '  Mixed.Case@Example.COM  ',
      password: 'StrongPassword123!',
    });
    expect(signupRes.status).toBe(201);
    expect(signupRes.body.user.email).toBe('mixed.case@example.com');

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'mixed.case@example.com',
      password: 'StrongPassword123!',
    });
    expect(loginRes.status).toBe(200);
  });

  it('23. rejects JWT with wrong issuer or wrong audience', async () => {
    const badIssuer = jwt.sign({}, TEST_JWT_SECRET, {
      algorithm: 'HS256',
      subject: 'usr_1',
      issuer: 'wrong-issuer',
      audience: TEST_AUDIENCE,
      expiresIn: '1h',
    });

    const badAudience = jwt.sign({}, TEST_JWT_SECRET, {
      algorithm: 'HS256',
      subject: 'usr_1',
      issuer: TEST_ISSUER,
      audience: 'wrong-audience',
      expiresIn: '1h',
    });

    expect(() => verifyAuthToken(badIssuer)).toThrow();
    expect(() => verifyAuthToken(badAudience)).toThrow();

    const res1 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${badIssuer}`);
    const res2 = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${badAudience}`);
    expect(res1.status).toBe(401);
    expect(res2.status).toBe(401);
  });

  it('24. rejects deleted user even if their JWT signature is still valid', async () => {
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Temp User',
      email: 'temp@example.com',
      password: 'StrongPassword123!',
    });
    const token = signupRes.body.token as string;
    const userId = signupRes.body.user.id as string;

    repoHandle.deleteById(userId);

    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
  });

  it('25. preserves GET /api/health contract unchanged', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body).toStrictEqual({ status: 'ok' });
  });
});
