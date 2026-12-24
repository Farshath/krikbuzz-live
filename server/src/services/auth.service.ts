import { getPrismaClient } from '../config/database';
import {
  AppError,
  toAuthenticatedUser,
  type AuthenticatedUser,
  type AuthResponse,
  type AuthUserRepository,
} from '../types/auth';
import { signAuthToken } from '../utils/jwt';
import { hashPassword, verifyPassword } from '../utils/password';
import type { LoginInput, SignupInput } from '../validators/auth.schema';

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

export interface AuthService {
  signup(input: SignupInput): Promise<AuthResponse>;
  login(input: LoginInput): Promise<AuthResponse>;
  getCurrentUser(userId: string): Promise<AuthenticatedUser | null>;
}

export function createAuthService(
  repository: AuthUserRepository = createPrismaAuthUserRepository(),
): AuthService {
  return {
    async signup(input) {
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

        const user = toAuthenticatedUser(created);
        const token = signAuthToken(user.id);
        return { token, user };
      } catch (error) {
        // Handles race conditions where two requests register the same email concurrently.
        if (isUniqueConstraintError(error)) {
          throw new AppError(409, 'An account with this email already exists');
        }
        throw error;
      }
    },

    async login(input) {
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

      const user = toAuthenticatedUser({
        id: record.id,
        email: record.email,
        name: record.name,
        role: record.role,
      });
      const token = signAuthToken(user.id);

      return { token, user };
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
