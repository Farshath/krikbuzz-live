import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

let envLoaded = false;

/**
 * Loads server/.env reliably regardless of the working directory used to start the app.
 * Safe to call multiple times; never overwrites already-set process environment variables.
 */
export function loadServerEnv(): void {
  if (envLoaded) {
    return;
  }
  dotenv.config({
    path: path.resolve(__dirname, '../../.env'),
  });
  envLoaded = true;
}

loadServerEnv();

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CLIENT_URL: z.string().trim().min(1).default('http://localhost:5173'),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  const details = parsedEnv.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ');
  throw new Error(`Invalid environment configuration: ${details}`);
}

const allowedOrigins = parsedEnv.data.CLIENT_URL.split(',')
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);

export const env = {
  port: parsedEnv.data.PORT,
  nodeEnv: parsedEnv.data.NODE_ENV,
  isDevelopment: parsedEnv.data.NODE_ENV === 'development',
  isTest: parsedEnv.data.NODE_ENV === 'test',
  clientUrl: parsedEnv.data.CLIENT_URL,
  allowedOrigins,
} as const;
