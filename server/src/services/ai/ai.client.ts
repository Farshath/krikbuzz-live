import { env } from '../../config/env';
import {
  AiProviderError,
  type AiChatProvider,
  type AiChatRequest,
  type AiChatResponse,
} from './ai.types';
import { CloudflareWorkersAiProvider } from './cloudflare.provider';
import { OllamaChatProvider } from './ollama.provider';

export interface BoundedAiClientOptions {
  maxConcurrent?: number;
  maxQueueSize?: number;
  defaultTimeoutMs?: number;
}

interface QueuedTask {
  run: () => void;
  cancel: (reason: AiProviderError) => void;
}

/**
 * Wraps an `AiChatProvider` with bounded concurrency, bounded queueing,
 * and strict per-request timeout/cancellation so slow AI inference can never
 * stall the Express event loop, cricket simulator, or WebSocket broadcasts.
 */
export class BoundedAiClient {
  private readonly provider: AiChatProvider;
  private readonly maxConcurrent: number;
  private readonly maxQueueSize: number;
  private readonly defaultTimeoutMs: number;
  private activeCount = 0;
  private readonly queue: QueuedTask[] = [];

  constructor(provider: AiChatProvider, options: BoundedAiClientOptions = {}) {
    this.provider = provider;
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? env.aiMaxConcurrentRequests);
    this.maxQueueSize = Math.max(0, options.maxQueueSize ?? env.aiMaxQueueSize);
    this.defaultTimeoutMs = Math.max(500, options.defaultTimeoutMs ?? env.aiModerationTimeoutMs);
  }

  get name(): string {
    return this.provider.name;
  }

  get model(): string {
    return this.provider.model;
  }

  async chat(request: AiChatRequest, timeoutMs: number = this.defaultTimeoutMs): Promise<AiChatResponse> {
    if (request.signal?.aborted) {
      throw new AiProviderError('ABORTED', this.provider.name, 'AI request was aborted before start');
    }

    await this.acquireSlot(request.signal);

    if (request.signal?.aborted) {
      this.releaseSlot();
      throw new AiProviderError('ABORTED', this.provider.name, 'AI request was aborted');
    }

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;

    const onExternalAbort = (): void => {
      controller.abort();
    };

    if (request.signal) {
      request.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);

      const response = await this.provider.chat({
        ...request,
        signal: controller.signal,
      });
      return response;
    } catch (error) {
      if (timedOut) {
        throw new AiProviderError('TIMEOUT', this.provider.name, 'AI provider request timed out');
      }
      if (request.signal?.aborted) {
        throw new AiProviderError('ABORTED', this.provider.name, 'AI request was aborted');
      }
      if (error instanceof AiProviderError) {
        throw error;
      }
      throw new AiProviderError(
        'CONNECTION_ERROR',
        this.provider.name,
        'Unexpected AI provider failure',
      );
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
      if (request.signal) {
        request.signal.removeEventListener('abort', onExternalAbort);
      }
      this.releaseSlot();
    }
  }

  private acquireSlot(signal?: AbortSignal): Promise<void> {
    if (this.activeCount < this.maxConcurrent) {
      this.activeCount += 1;
      return Promise.resolve();
    }

    if (this.queue.length >= this.maxQueueSize) {
      return Promise.reject(
        new AiProviderError(
          'OVERLOADED',
          this.provider.name,
          'AI service is temporarily overloaded; please retry shortly',
        ),
      );
    }

    return new Promise<void>((resolve, reject) => {
      let settled = false;

      const cleanupAbort = (): void => {
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
      };

      const task: QueuedTask = {
        run: () => {
          if (settled) return;
          settled = true;
          cleanupAbort();
          this.activeCount += 1;
          resolve();
        },
        cancel: (reason) => {
          if (settled) return;
          settled = true;
          cleanupAbort();
          reject(reason);
        },
      };

      const onAbort = (): void => {
        const index = this.queue.indexOf(task);
        if (index !== -1) {
          this.queue.splice(index, 1);
        }
        task.cancel(
          new AiProviderError('ABORTED', this.provider.name, 'AI request was aborted while queued'),
        );
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.queue.push(task);
    });
  }

  private releaseSlot(): void {
    this.activeCount = Math.max(0, this.activeCount - 1);
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift();
      if (next) {
        next.run();
      }
    }
  }
}

export function isOllamaConfigured(): boolean {
  return env.aiProvider === 'ollama' || env.moderationProvider === 'ollama';
}

export function isCloudflareConfigured(): boolean {
  return (
    env.aiProvider === 'cloudflare' &&
    env.cloudflareAccountId.length > 0 &&
    env.cloudflareApiToken.length > 0
  );
}

export function isAnyAiConfigured(): boolean {
  return isOllamaConfigured() || isCloudflareConfigured();
}

export type AiFeature = 'moderation' | 'ask' | 'commentary';

function resolveCloudflareModel(feature?: AiFeature): string {
  if (feature === 'moderation') return env.cloudflareModerationModel;
  if (feature === 'ask') return env.cloudflareAskModel;
  if (feature === 'commentary') return env.cloudflareCommentaryModel;
  return env.cloudflareAiModel;
}

/**
 * Portable AI provider factory supporting both local Ollama and hosted
 * Cloudflare Workers AI without changing downstream service contracts.
 */
export function createAiChatProvider(feature?: AiFeature): AiChatProvider {
  if (isCloudflareConfigured()) {
    return new CloudflareWorkersAiProvider({
      accountId: env.cloudflareAccountId,
      apiToken: env.cloudflareApiToken,
      model: resolveCloudflareModel(feature),
    });
  }
  if (isOllamaConfigured()) {
    return new OllamaChatProvider({
      baseUrl: env.ollamaBaseUrl,
      model: env.ollamaModel,
    });
  }
  throw new AiProviderError(
    'CONNECTION_ERROR',
    env.aiProvider,
    'No AI provider is configured on this server',
  );
}

export function createConfiguredAiClient(
  feature?: AiFeature,
  options?: BoundedAiClientOptions,
): BoundedAiClient {
  return new BoundedAiClient(createAiChatProvider(feature), options);
}

/**
 * Emits a single sanitized startup line showing which AI features are configured.
 * Never logs credentials, account IDs, API tokens, or URLs.
 */
export function logAiStartupDiagnostics(): void {
  const activeProvider = isCloudflareConfigured()
    ? 'cloudflare'
    : isOllamaConfigured()
      ? 'ollama'
      : 'none';
  const configured = activeProvider !== 'none';
  const commentaryState = configured && env.aiCommentaryEnabled ? 'enabled' : 'disabled';
  const extra =
    activeProvider === 'cloudflare'
      ? ` model=${env.cloudflareAiModel} accountIdLen=${env.cloudflareAccountId.length} tokenHadQuotes=${/^["']/.test(env.cloudflareApiToken)} tokenHadBearer=${/^bearer\s+/i.test(env.cloudflareApiToken)}`
      : '';
  console.log(
    `[ai:config] provider=${activeProvider} moderation=${configured ? 'enabled' : 'disabled'} ask=${configured ? 'enabled' : 'disabled'} commentary=${commentaryState}${extra}`,
  );
}

export function createOllamaAiClient(options?: BoundedAiClientOptions): BoundedAiClient {
  const provider = new OllamaChatProvider({
    baseUrl: env.ollamaBaseUrl,
    model: env.ollamaModel,
  });
  return new BoundedAiClient(provider, options);
}

/**
 * Bounded, non-blocking startup warm-up for local Ollama so cold model loading
 * (~8-10s on first run) does not cause the first fan chat request to hit the
 * stricter per-request moderation timeout. Never throws or logs URLs/secrets.
 */
export async function warmupOllamaModel(options?: {
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; durationMs: number; errorCode?: string }> {
  const startedAt = Date.now();
  const timeoutMs = options?.timeoutMs ?? 25_000;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const onExternalAbort = (): void => {
    controller.abort();
  };
  if (options?.signal) {
    if (options.signal.aborted) {
      return { ok: false, durationMs: 0, errorCode: 'ABORTED' };
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    const provider = new OllamaChatProvider({
      baseUrl: env.ollamaBaseUrl,
      model: env.ollamaModel,
    });
    await provider.chat({
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0,
      maxTokens: 1,
      think: false,
      signal: controller.signal,
    });
    return { ok: true, durationMs: Date.now() - startedAt };
  } catch (error) {
    const errorCode = error instanceof AiProviderError ? error.code : 'UNKNOWN';
    return { ok: false, durationMs: Date.now() - startedAt, errorCode };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
    if (options?.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
