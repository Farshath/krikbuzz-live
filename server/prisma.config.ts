import path from 'node:path';
import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

// Load server/.env reliably whether Prisma CLI runs from root or server workspace.
dotenv.config({
  path: path.resolve(__dirname, '.env'),
});

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // Migrations and DDL operations use Neon's direct (unpooled) connection string.
    // Fallback to DATABASE_URL only if DIRECT_URL is unset for local non-pooled setups.
    url: process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '',
  },
});
