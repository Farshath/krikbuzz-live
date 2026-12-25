import crypto from 'node:crypto';
import { getPrismaClient } from '../config/database';
import { env } from '../config/env';
import {
  AppError,
  toAuthenticatedUser,
  type AuthenticatedUser,
  type AuthResponse,
  type AuthSessionResult,
  type AuthUserRepository,
  type RefreshSessionRepository,
} from '../types/auth';
import { signAuthToken } from '../utils/jwt';
import { hashPassword, verifyPassword } from '../utils/password';
import type { LoginInput, SignupInput } from '../validators/auth.schema';

const REFRESH_TOKEN_BYTES = 32;
// Short grace window allows aborted rapid reloads and simultaneous multi-tab refreshes
// to succeed safely without breaking explicit logout or delayed reuse detection.
const REFRESH_ROTATION_GRACE_MS = 10_000;

export function generateRefreshToken(): string {
  return crypto.randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
}

export function hashRefreshToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function getRefreshExpiryDate(now: Date = new Date()): Date {
  return new Date(now.getTime() + env.refreshTokenTtlDays * 24 * 60 * 60 * 1000);
}

// Precomputed lazy Argon2id dummy hash so login attempts for unknown emails
// perform comparable work to wrong-password checks (timing side-channel mitigation).
let dummyPasswordHashPromise: Promise<string> | null = null;

function getDummyPasswordHash(): Promise<string> {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = hashPassword('krikbuzz-timing-mitigation-placeholder-value');
  }
  return dummyPasswordHashPromise;
}

function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  return 'code' in error && (error as { code?: unknown }).code === 'P2002';
}

/**
 * Default Prisma-backed repository using the existing singleton Prisma Client.
 * Explicit `select` clauses prevent accidental leakage of passwordHash.
 */
export function createPrismaAuthUserRepository(): AuthUserRepository {
  return {
    async findByEmail(email) {
      const prisma = getPrismaClient();
      return prisma.user.findUnique({
        where: { email },
        select: {
          id: true,
          email: true,
          name: true,
          passwordHash: true,
          role: true,
        },
      });
    },

    async findById(id) {
      const prisma = getPrismaClient();
      return prisma.user.findUnique({
        where: { id },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
        },
      });
    },

    async create(input) {
      const prisma = getPrismaClient();
      return prisma.user.create({
        data: {
          name: input.name,
          email: input.email,
          passwordHash: input.passwordHash,
          role: input.role,
        },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
        },
      });
    },
  };
}

export function createPrismaRefreshSessionRepository(): RefreshSessionRepository {
  return {
    async create(input) {
      const prisma = getPrismaClient();
      return prisma.refreshSession.create({
        data: input,
      });
    },

    async findByTokenHash(tokenHash) {
      const prisma = getPrismaClient();
      return prisma.refreshSession.findUnique({
        where: { tokenHash },
      });
    },

    async findActiveByFamily(familyId, now) {
      const prisma = getPrismaClient();
      return prisma.refreshSession.findFirst({
        where: {
          familyId,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        orderBy: { createdAt: 'desc' },
      });
    },

    async rotate(input) {
      const prisma = getPrismaClient();
      return prisma.$transaction(async (tx) => {
        const updated = await tx.refreshSession.updateMany({
          where: {
            id: input.oldSessionId,
            revokedAt: null,
          },
          data: {
            revokedAt: input.now,
            replacedByTokenHash: input.newTokenHash,
          },
        });
        if (updated.count !== 1) {
          return null;
        }
        return tx.refreshSession.create({
          data: {
            userId: input.userId,
            tokenHash: input.newTokenHash,
            familyId: input.familyId,
            expiresAt: input.expiresAt,
          },
        });
      });
    },

    async revokeFamily(familyId, now) {
      const prisma = getPrismaClient();
      await prisma.refreshSession.updateMany({
        where: { familyId, revokedAt: null },
        data: { revokedAt: now },
      });
    },

    async revokeByTokenHash(tokenHash, now) {
      const prisma = getPrismaClient();
      await prisma.refreshSession.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: now },
      });
    },
  };
}

export interface AuthService {
  signup(input: SignupInput): Promise<AuthResponse>;
  login(input: LoginInput): Promise<AuthResponse>;
  signupWithSession(input: SignupInput): Promise<AuthSessionResult>;
  loginWithSession(input: LoginInput): Promise<AuthSessionResult>;
  refreshSession(rawRefreshToken: string): Promise<AuthSessionResult>;
  logoutSession(rawRefreshToken: string | undefined): Promise<void>;
  getCurrentUser(userId: string): Promise<AuthenticatedUser | null>;
}

export function createAuthService(
  repository: AuthUserRepository = createPrismaAuthUserRepository(),
  refreshRepository: RefreshSessionRepository = createPrismaRefreshSessionRepository(),
): AuthService {
  async function issueSession(user: AuthenticatedUser): Promise<AuthSessionResult> {
    const token = signAuthToken(user.id);
    const refreshToken = generateRefreshToken();
    const refreshExpiresAt = getRefreshExpiryDate();
    const familyId = crypto.randomUUID();

    await refreshRepository.create({
      userId: user.id,
      tokenHash: hashRefreshToken(refreshToken),
      familyId,
      expiresAt: refreshExpiresAt,
    });

    return {
      token,
      user,
      refreshToken,
      refreshExpiresAt,
    };
  }

  async function signupCore(input: SignupInput): Promise<AuthenticatedUser> {
    const existing = await repository.findByEmail(input.email);
    if (existing) {
      throw new AppError(409, 'An account with this email already exists');
    }

    const passwordHash = await hashPassword(input.password);

    try {
      // Role is ALWAYS assigned on the server; public signup can never create an admin.
      const created = await repository.create({
        name: input.name,
        email: input.email,
        passwordHash,
        role: 'FAN',
      });
      return toAuthenticatedUser(created);
    } catch (error) {
      // Handles race conditions where two requests register the same email concurrently.
      if (isUniqueConstraintError(error)) {
        throw new AppError(409, 'An account with this email already exists');
      }
      throw error;
    }
  }

  async function loginCore(input: LoginInput): Promise<AuthenticatedUser> {
    const record = await repository.findByEmail(input.email);

    if (!record) {
      const dummyHash = await getDummyPasswordHash();
      await verifyPassword(dummyHash, input.password);
      throw new AppError(401, 'Invalid email or password');
    }

    const isValid = await verifyPassword(record.passwordHash, input.password);
    if (!isValid) {
      throw new AppError(401, 'Invalid email or password');
    }

    return toAuthenticatedUser({
      id: record.id,
      email: record.email,
      name: record.name,
      role: record.role,
    });
  }

  return {
    async signup(input) {
      const user = await signupCore(input);
      const token = signAuthToken(user.id);
      return { token, user };
    },

    async login(input) {
      const user = await loginCore(input);
      const token = signAuthToken(user.id);
      return { token, user };
    },

    async signupWithSession(input) {
      const user = await signupCore(input);
      return issueSession(user);
    },

    async loginWithSession(input) {
      const user = await loginCore(input);
      return issueSession(user);
    },

    async refreshSession(rawRefreshToken) {
      const trimmed = rawRefreshToken.trim();
      if (!trimmed) {
        throw new AppError(401, 'Invalid or missing session');
      }

      const now = new Date();
      const tokenHash = hashRefreshToken(trimmed);
      const existing = await refreshRepository.findByTokenHash(tokenHash);

      if (!existing) {
        throw new AppError(401, 'Invalid or expired session');
      }

      let sessionToRotate = existing;

      // Reuse detection with short rotation grace window:
      // - Explicit logout / revocation leaves NO active session in the family -> ALWAYS 401.
      // - Rotated token presented within 10s (aborted reload or concurrent tab refresh) recovers
      //   by rotating the active family leaf so the browser receives a valid replacement cookie.
      // - Rotated token presented AFTER 10s is treated as token reuse -> revoke entire family.
      if (existing.revokedAt !== null) {
        const withinGrace =
          existing.replacedByTokenHash !== null &&
          now.getTime() - existing.revokedAt.getTime() <= REFRESH_ROTATION_GRACE_MS;

        if (!withinGrace) {
          await refreshRepository.revokeFamily(existing.familyId, now);
          throw new AppError(401, 'Session has been invalidated. Please log in again.');
        }

        const activeLeaf = await refreshRepository.findActiveByFamily(existing.familyId, now);
        if (!activeLeaf) {
          throw new AppError(401, 'Session has been invalidated. Please log in again.');
        }
        sessionToRotate = activeLeaf;
      }

      if (sessionToRotate.expiresAt.getTime() <= now.getTime()) {
        await refreshRepository.revokeByTokenHash(sessionToRotate.tokenHash, now);
        throw new AppError(401, 'Session expired. Please log in again.');
      }

      const userRecord = await repository.findById(sessionToRotate.userId);
      if (!userRecord) {
        await refreshRepository.revokeFamily(sessionToRotate.familyId, now);
        throw new AppError(401, 'Account is no longer available');
      }

      const nextRefreshToken = generateRefreshToken();
      const nextTokenHash = hashRefreshToken(nextRefreshToken);
      const nextExpiresAt = getRefreshExpiryDate(now);

      const rotated = await refreshRepository.rotate({
        oldSessionId: sessionToRotate.id,
        oldTokenHash: sessionToRotate.tokenHash,
        newTokenHash: nextTokenHash,
        userId: sessionToRotate.userId,
        familyId: sessionToRotate.familyId,
        expiresAt: nextExpiresAt,
        now,
      });

      if (!rotated) {
        await refreshRepository.revokeFamily(existing.familyId, now);
        throw new AppError(401, 'Session could not be refreshed. Please log in again.');
      }

      const user = toAuthenticatedUser(userRecord);
      const token = signAuthToken(user.id);

      return {
        token,
        user,
        refreshToken: nextRefreshToken,
        refreshExpiresAt: nextExpiresAt,
      };
    },

    async logoutSession(rawRefreshToken) {
      if (!rawRefreshToken) {
        return;
      }
      const tokenHash = hashRefreshToken(rawRefreshToken);
      const existing = await refreshRepository.findByTokenHash(tokenHash);
      if (existing) {
        await refreshRepository.revokeFamily(existing.familyId, new Date());
      }
    },

    async getCurrentUser(userId) {
      const record = await repository.findById(userId);
      if (!record) {
        return null;
      }
      return toAuthenticatedUser(record);
    },
  };
}
