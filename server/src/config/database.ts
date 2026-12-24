import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { loadServerEnv } from './env';
import { PrismaClient } from '../generated/prisma/client';

/**
 * Ensures server/.env is loaded and returns a required environment variable.
 * Throws a safe error mentioning only the variable name (never its value).
 */
export function getRequiredEnv(variableName: string): string {
  loadServerEnv();
  const value = process.env[variableName]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${variableName}`);
  }
  return value;
}

interface DatabaseGlobals {
  __krikbuzzPrisma?: PrismaClient;
  __krikbuzzPgPool?: Pool;
}

const globalForDb = globalThis as unknown as DatabaseGlobals;

function createPrismaClient(): { prisma: PrismaClient; pool: Pool } {
  const connectionString = getRequiredEnv('DATABASE_URL');

  const pool = new Pool({
    connectionString,
    // Keep pool modest for serverless Neon PostgreSQL and prevent connection exhaustion.
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });

  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  return { prisma, pool };
}

/**
 * Returns the lazily initialized, reusable Prisma Client singleton.
 * Lazy initialization keeps unit tests (such as GET /api/health) independent
 * of real database credentials or connectivity.
 */
export function getPrismaClient(): PrismaClient {
  if (!globalForDb.__krikbuzzPrisma || !globalForDb.__krikbuzzPgPool) {
    const { prisma, pool } = createPrismaClient();
    globalForDb.__krikbuzzPrisma = prisma;
    globalForDb.__krikbuzzPgPool = pool;
  }
  return globalForDb.__krikbuzzPrisma;
}

/**
 * Gracefully disconnects Prisma Client and drains the underlying pg Pool.
 * Safe to call even if no database connection was opened during this process lifetime.
 */
export async function disconnectDatabase(): Promise<void> {
  const prisma = globalForDb.__krikbuzzPrisma;
  const pool = globalForDb.__krikbuzzPgPool;

  globalForDb.__krikbuzzPrisma = undefined;
  globalForDb.__krikbuzzPgPool = undefined;

  if (prisma) {
    await prisma.$disconnect();
  }
  if (pool) {
    await pool.end();
  }
}
