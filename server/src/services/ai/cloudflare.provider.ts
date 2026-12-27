import {
  AiProviderError,
  type AiChatProvider,
  type AiChatRequest,
  type AiChatResponse,
} from './ai.types';

export interface CloudflareProviderConfig {
  accountId: string;
  apiToken: string;
  model: string;
  fetchImpl?: typeof fetch;
}

interface CloudflareEnvelopeResponse {
  success?: unknown;
  errors?: unknown;
  result?: {
    response?: unknown;
    choices?: Array<{
      message?: {
        content?: unknown;
      };
    }>;
  } | null;
}

/**
 * Reusable backend-only Cloudflare Workers AI REST provider using native `fetch`.
 * Official endpoint: POST https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model}
 *
 * Security invariants:
 * - Never logs or embeds `accountId`, `apiToken`, or full endpoint URLs in errors.
 * - Supports both `{ result: { response } }` and OpenAI-compatible `{ result: { choices[0].message.content } }`.
 * - Rejects malformed responses, HTTP 401/403/429/5xx, and timeouts without uncontrolled retries.
 */
export class CloudflareWorkersAiProvider implements AiChatProvider {
  readonly name = 'cloudflare';
  readonly model: string;
  private readonly accountId: string;
  private readonly apiToken: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: CloudflareProviderConfig) {
    this.accountId = config.accountId.trim();
    this.apiToken = config.apiToken.trim();
    this.model = config.model.trim();
    this.fetchImpl = config.fetchImpl ?? fetch;

    if (!this.accountId || !this.apiToken || !this.model) {
      throw new AiProviderError(
        'INVALID_RESPONSE',
        this.name,
        'Cloudflare Workers AI configuration is incomplete',
      );
    }
  }

  async chat(request: AiChatRequest): Promise<AiChatResponse> {
    const startTime = Date.now();
    // Do NOT encodeURIComponent the full model name because Cloudflare models contain slashes (@cf/meta/...).
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.accountId)}/ai/run/${this.model}`;

    const payload: Record<string, unknown> = {
      messages: request.messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
      stream: false,
      temperature: request.temperature ?? 0,
      ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
    };

    if (request.format !== undefined) {
      payload.response_format = {
        type: 'json_schema',
        json_schema: request.format,
      };
    }

    let response: Response;
    try {
      response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.apiToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: request.signal,
      });
    } catch (error) {
      if (request.signal?.aborted) {
        throw new AiProviderError('ABORTED', this.name, 'AI request was aborted or timed out');
      }
      const errName = error instanceof Error ? error.name : '';
      if (errName === 'AbortError' || errName === 'TimeoutError') {
        throw new AiProviderError('TIMEOUT', this.name, 'AI provider request timed out');
      }
      throw new AiProviderError(
        'CONNECTION_ERROR',
        this.name,
        'Unable to connect to Cloudflare Workers AI',
      );
    }

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new AiProviderError(
          'HTTP_ERROR',
          this.name,
          `Cloudflare Workers AI authentication failed (HTTP ${response.status})`,
          response.status,
        );
      }
      if (response.status === 429) {
        throw new AiProviderError(
          'OVERLOADED',
          this.name,
          'Cloudflare Workers AI quota or rate limit exceeded',
          429,
        );
      }
      if (response.status === 404 || response.status === 410) {
        throw new AiProviderError(
          'MODEL_MISSING',
          this.name,
          response.status === 410
            ? 'Configured Cloudflare Workers AI model has been deprecated or removed (HTTP 410)'
            : 'Configured Cloudflare Workers AI model was not found',
          response.status,
        );
      }
      throw new AiProviderError(
        'HTTP_ERROR',
        this.name,
        `Cloudflare Workers AI returned HTTP ${response.status}`,
        response.status,
      );
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new AiProviderError(
        'INVALID_RESPONSE',
        this.name,
        'Cloudflare Workers AI returned malformed JSON',
      );
    }

    if (!data || typeof data !== 'object') {
      throw new AiProviderError(
        'INVALID_RESPONSE',
        this.name,
        'Cloudflare Workers AI returned an unexpected response structure',
      );
    }

    const envelope = data as CloudflareEnvelopeResponse;
    if (envelope.success !== true || !envelope.result || typeof envelope.result !== 'object') {
      throw new AiProviderError(
        'INVALID_RESPONSE',
        this.name,
        'Cloudflare Workers AI envelope did not indicate success',
      );
    }

    let rawContent: unknown = envelope.result.response;
    if (rawContent === undefined && Array.isArray(envelope.result.choices)) {
      rawContent = envelope.result.choices[0]?.message?.content;
    }

    const content =
      typeof rawContent === 'string'
        ? rawContent.trim()
        : rawContent !== null && typeof rawContent === 'object'
          ? JSON.stringify(rawContent)
          : '';

    if (!content) {
      throw new AiProviderError(
        'EMPTY_RESPONSE',
        this.name,
        'Cloudflare Workers AI returned an empty response',
      );
    }

    return {
      content,
      provider: this.name,
      model: this.model,
      durationMs: Date.now() - startTime,
    };
  }
}
