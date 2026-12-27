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
  HOST: z.string().trim().min(1).optional(),
  TRUST_PROXY: z.string().trim().optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CLIENT_URL: z.string().trim().min(1).default('http://localhost:5173'),
  SIMULATOR_ENABLED: z.enum(['true', 'false']).optional(),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(100).max(60_000).default(2000),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  CHAT_MAX_LENGTH: z.coerce.number().int().min(50).max(1000).default(300),
  CHAT_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(60).default(5),
  CHAT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),
  MODERATION_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(8_000),
  MODERATION_PROVIDER: z.enum(['unconfigured', 'openai', 'ollama']).default('unconfigured'),
  AI_PROVIDER: z.enum(['none', 'ollama', 'cloudflare']).default('none'),
  OLLAMA_BASE_URL: z.string().trim().url().default('http://127.0.0.1:11434'),
  OLLAMA_MODEL: z.string().trim().min(1).default('qwen3:1.7b'),
  CLOUDFLARE_ACCOUNT_ID: z.string().trim().optional(),
  CLOUDFLARE_API_TOKEN: z.string().trim().optional(),
  CLOUDFLARE_AI_MODEL: z.string().trim().min(1).default('@cf/meta/llama-3.3-70b-instruct-fp8-fast'),
  CLOUDFLARE_MODERATION_MODEL: z.string().trim().min(1).optional(),
  CLOUDFLARE_ASK_MODEL: z.string().trim().min(1).optional(),
  CLOUDFLARE_COMMENTARY_MODEL: z.string().trim().min(1).optional(),
  AI_MODERATION_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(8_000),
  AI_MAX_CONCURRENT_REQUESTS: z.coerce.number().int().min(1).max(16).default(2),
  AI_MAX_QUEUE_SIZE: z.coerce.number().int().min(0).max(64).default(10),
  AI_COMMENTARY_ENABLED: z.enum(['true', 'false']).optional(),
  AI_COMMENTARY_MODE: z.enum(['factual', 'template', 'hybrid', 'fresh']).optional(),
  AI_COMMENTARY_DAILY_NEURON_BUDGET: z.coerce.number().int().min(0).max(50_000).default(2_000),
  AI_COMMENTARY_REQUIRE_VIEWERS: z.enum(['true', 'false']).default('true'),
  AI_BUDGET_STATE_PATH: z.string().trim().optional(),
  AI_COMMENTARY_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(6_000),
  AI_COMMENTARY_MAX_CONCURRENT: z.coerce.number().int().min(1).max(8).default(1),
  AI_COMMENTARY_QUEUE_SIZE: z.coerce.number().int().min(1).max(64).default(20),
  AI_SUMMARY_ENABLED: z.enum(['true', 'false']).default('false'),
  AI_SUMMARY_DAILY_NEURON_BUDGET: z.coerce.number().int().min(0).max(10_000).default(500),
  PUSH_NOTIFICATIONS_ENABLED: z.enum(['true', 'false']).default('false'),
  VAPID_PUBLIC_KEY: z.string().trim().optional(),
  VAPID_PRIVATE_KEY: z.string().trim().optional(),
  VAPID_SUBJECT: z.string().trim().optional(),
  PUSH_NOTIFICATION_COOLDOWN_MS: z.coerce.number().int().min(0).max(600_000).default(60_000),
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

function parseTrustProxy(raw: string | undefined): boolean | number {
  if (!raw || raw.toLowerCase() === 'false' || raw === '0') {
    return false;
  }
  if (raw.toLowerCase() === 'true') {
    return true;
  }
  if (/^\d+$/.test(raw)) {
    const hops = Number(raw);
    if (Number.isSafeInteger(hops) && hops >= 0 && hops <= 10) {
      return hops;
    }
  }
  throw new Error('Invalid TRUST_PROXY value: use false, true, or an integer hop count (0-10)');
}

const isTest = parsedEnv.data.NODE_ENV === 'test';
const isProduction = parsedEnv.data.NODE_ENV === 'production';
const host = parsedEnv.data.HOST ?? (isProduction ? '0.0.0.0' : '0.0.0.0');
const trustProxy = parseTrustProxy(parsedEnv.data.TRUST_PROXY);
// Enable the live demo simulator by default in development and production,
// and disable it during automated test runs unless explicitly overridden.
const simulatorEnabled =
  parsedEnv.data.SIMULATOR_ENABLED !== undefined
    ? parsedEnv.data.SIMULATOR_ENABLED === 'true'
    : !isTest;

const commentaryMode =
  parsedEnv.data.AI_COMMENTARY_MODE ??
  (parsedEnv.data.AI_PROVIDER === 'ollama' || parsedEnv.data.MODERATION_PROVIDER === 'ollama'
    ? 'fresh'
    : 'template');

const commentaryEnabled =
  parsedEnv.data.AI_COMMENTARY_ENABLED !== undefined
    ? parsedEnv.data.AI_COMMENTARY_ENABLED === 'true'
    : !isTest &&
      (parsedEnv.data.AI_PROVIDER === 'ollama' ||
        parsedEnv.data.MODERATION_PROVIDER === 'ollama');

export const env = {
  port: parsedEnv.data.PORT,
  host,
  trustProxy,
  nodeEnv: parsedEnv.data.NODE_ENV,
  isDevelopment: parsedEnv.data.NODE_ENV === 'development',
  isProduction,
  isTest,
  clientUrl: parsedEnv.data.CLIENT_URL,
  allowedOrigins,
  simulatorEnabled,
  simulatorIntervalMs: parsedEnv.data.SIMULATOR_INTERVAL_MS,
  cookieSameSite: parsedEnv.data.COOKIE_SAME_SITE,
  refreshTokenTtlDays: parsedEnv.data.REFRESH_TOKEN_TTL_DAYS,
  chatMaxLength: parsedEnv.data.CHAT_MAX_LENGTH,
  chatRateLimitMax: parsedEnv.data.CHAT_RATE_LIMIT_MAX,
  chatRateLimitWindowMs: parsedEnv.data.CHAT_RATE_LIMIT_WINDOW_MS,
  moderationTimeoutMs: parsedEnv.data.MODERATION_TIMEOUT_MS,
  moderationProvider: parsedEnv.data.MODERATION_PROVIDER,
  aiProvider: parsedEnv.data.AI_PROVIDER,
  ollamaBaseUrl: parsedEnv.data.OLLAMA_BASE_URL,
  ollamaModel: parsedEnv.data.OLLAMA_MODEL,
  cloudflareAccountId: parsedEnv.data.CLOUDFLARE_ACCOUNT_ID ?? '',
  cloudflareApiToken: parsedEnv.data.CLOUDFLARE_API_TOKEN ?? '',
  cloudflareAiModel: parsedEnv.data.CLOUDFLARE_AI_MODEL,
  cloudflareModerationModel:
    parsedEnv.data.CLOUDFLARE_MODERATION_MODEL ?? parsedEnv.data.CLOUDFLARE_AI_MODEL,
  cloudflareAskModel: parsedEnv.data.CLOUDFLARE_ASK_MODEL ?? parsedEnv.data.CLOUDFLARE_AI_MODEL,
  cloudflareCommentaryModel:
    parsedEnv.data.CLOUDFLARE_COMMENTARY_MODEL ?? parsedEnv.data.CLOUDFLARE_AI_MODEL,
  aiModerationTimeoutMs: parsedEnv.data.AI_MODERATION_TIMEOUT_MS,
  aiMaxConcurrentRequests: parsedEnv.data.AI_MAX_CONCURRENT_REQUESTS,
  aiMaxQueueSize: parsedEnv.data.AI_MAX_QUEUE_SIZE,
  aiCommentaryEnabled: commentaryEnabled,
  aiCommentaryMode: commentaryMode,
  aiCommentaryDailyNeuronBudget: parsedEnv.data.AI_COMMENTARY_DAILY_NEURON_BUDGET,
  aiCommentaryRequireViewers: parsedEnv.data.AI_COMMENTARY_REQUIRE_VIEWERS === 'true',
  aiBudgetStatePath: parsedEnv.data.AI_BUDGET_STATE_PATH ?? null,
  aiCommentaryTimeoutMs: parsedEnv.data.AI_COMMENTARY_TIMEOUT_MS,
  aiCommentaryMaxConcurrent: parsedEnv.data.AI_COMMENTARY_MAX_CONCURRENT,
  aiCommentaryQueueSize: parsedEnv.data.AI_COMMENTARY_QUEUE_SIZE,
  aiSummaryEnabled: parsedEnv.data.AI_SUMMARY_ENABLED === 'true',
  aiSummaryDailyNeuronBudget: parsedEnv.data.AI_SUMMARY_DAILY_NEURON_BUDGET,
  pushNotificationsEnabled: parsedEnv.data.PUSH_NOTIFICATIONS_ENABLED === 'true',
  vapidPublicKey: parsedEnv.data.VAPID_PUBLIC_KEY ?? '',
  vapidPrivateKey: parsedEnv.data.VAPID_PRIVATE_KEY ?? '',
  vapidSubject: parsedEnv.data.VAPID_SUBJECT ?? '',
  pushNotificationCooldownMs: parsedEnv.data.PUSH_NOTIFICATION_COOLDOWN_MS,
} as const;

export interface JwtConfig {
  secret: string;
  expiresIn: string;
  issuer: string;
  audience: string;
}

const jwtEnvSchema = z.object({
  JWT_SECRET: z
    .string({ required_error: 'Missing required environment variable: JWT_SECRET' })
    .min(32, 'JWT_SECRET must contain at least 32 characters'),
  JWT_EXPIRES_IN: z.string().trim().min(1).default('1h'),
  JWT_ISSUER: z.string().trim().min(1).default('krikbuzz-live'),
  JWT_AUDIENCE: z.string().trim().min(1).default('krikbuzz-live-users'),
});

/**
 * Validates and returns server-side JWT configuration lazily so non-auth checks
 * (such as GET /api/health and unit tests) remain decoupled from production secrets.
 * Never falls back to a hardcoded signing secret and never logs secret values.
 */
export function getJwtConfig(): JwtConfig {
  loadServerEnv();

  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('Missing required environment variable: JWT_SECRET');
  }

  const parsed = jwtEnvSchema.safeParse({
    JWT_SECRET: secret,
    JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN?.trim() || undefined,
    JWT_ISSUER: process.env.JWT_ISSUER?.trim() || undefined,
    JWT_AUDIENCE: process.env.JWT_AUDIENCE?.trim() || undefined,
  });

  if (!parsed.success) {
    const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`Invalid JWT environment configuration: ${names}`);
  }

  return {
    secret: parsed.data.JWT_SECRET,
    expiresIn: parsed.data.JWT_EXPIRES_IN,
    issuer: parsed.data.JWT_ISSUER,
    audience: parsed.data.JWT_AUDIENCE,
  };
}
