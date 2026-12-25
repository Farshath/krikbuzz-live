import type { UserRole } from '../generated/prisma/client';

/**
 * Public lowercase role names returned in API responses.
 */
export type PublicRole = 'fan' | 'admin';

/**
 * Sanitized user shape safe to expose in API responses and req.user.
 * Never includes passwordHash.
 */
export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: PublicRole;
}

export interface AuthResponse {
  token: string;
  user: AuthenticatedUser;
}

export interface AuthSessionResult extends AuthResponse {
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface StoredRefreshSession {
  id: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedByTokenHash: string | null;
}

export interface RefreshSessionRepository {
  create(input: {
    userId: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
  }): Promise<StoredRefreshSession>;
  findByTokenHash(tokenHash: string): Promise<StoredRefreshSession | null>;
  findActiveByFamily(familyId: string, now: Date): Promise<StoredRefreshSession | null>;
  rotate(input: {
    oldSessionId: string;
    oldTokenHash: string;
    newTokenHash: string;
    userId: string;
    familyId: string;
    expiresAt: Date;
    now: Date;
  }): Promise<StoredRefreshSession | null>;
  revokeFamily(familyId: string, now: Date): Promise<void>;
  revokeByTokenHash(tokenHash: string, now: Date): Promise<void>;
}

export interface JwtTokenPayload {
  sub: string;
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}

export interface StoredAuthUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: UserRole;
}

export interface PublicAuthUserRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthUserRepository {
  findByEmail(email: string): Promise<StoredAuthUser | null>;
  findById(id: string): Promise<PublicAuthUserRecord | null>;
  create(input: {
    name: string;
    email: string;
    passwordHash: string;
    role: UserRole;
  }): Promise<PublicAuthUserRecord>;
}

/**
 * Maps Prisma's uppercase UserRole enum to lowercase public API role values.
 */
export function toPublicRole(role: UserRole): PublicRole {
  return role === 'ADMIN' ? 'admin' : 'fan';
}

/**
 * Maps a persisted user record to the sanitized public representation.
 */
export function toAuthenticatedUser(user: PublicAuthUserRecord): AuthenticatedUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: toPublicRole(user.role),
  };
}

/**
 * Application error with an explicit HTTP status code for safe API responses.
 */
export class AppError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
  }
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}
