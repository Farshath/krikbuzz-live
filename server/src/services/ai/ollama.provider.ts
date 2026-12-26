import { AiProviderError, type AiChatProvider, type AiChatRequest, type AiChatResponse } from './ai.types';

export interface OllamaProviderConfig {
  baseUrl: string;
  model: string;
  fetchImpl?: typeof fetch;
}

interface OllamaChatApiResponse {
  model?: unknown;
  message?: {
    role?: unknown;
    content?: unknown;
  };
  error?: unknown;
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

/**
 * Reusable backend-only Ollama chat provider using native Node.js `fetch`.
 * Suitable for Phase 8B moderation, Phase 9A ball commentary, and Phase 9B match Q&A.
 *
 * Security invariants:
 * - Never exposes the Ollama base URL to callers or clients in error messages.
 * - Never logs prompts, user messages, or model reasoning/thinking.
 * - Reads strictly `message.content`; ignores any `message.thinking` field.
 */
export class OllamaChatProvider implements AiChatProvider {
  readonly name = 'ollama';
  readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: OllamaProviderConfig) {
    this.baseUrl = normalizeBaseUrl(config.baseUrl);
    this.model = config.model.trim();
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async chat(request: AiChatRequest): Promise<AiChatResponse> {
    const startTime = Date.now();
    const endpoint = `${this.baseUrl}/api/chat`;

    const payload: Record<string, unknown> = {
      model: this.model,
      stream: false,
      think: request.think ?? false,
      messages: request.messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
      options: {
        temperature: request.temperature ?? 0,
        ...(request.maxTokens !== undefined ? { num_predict: request.maxTokens } : {}),
      },
    };

    if (request.format !== undefined) {
      payload.format = request.format;
    }

    let response: Response;
    try {
      response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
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
        'Unable to connect to the local AI provider',
      );
    }

    if (!response.ok) {
      if (response.status === 404) {
        throw new AiProviderError(
          'MODEL_MISSING',
          this.name,
          'Configured AI model is not available on the provider',
          404,
        );
      }
      throw new AiProviderError(
        'HTTP_ERROR',
        this.name,
        `AI provider returned HTTP ${response.status}`,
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
        'AI provider returned malformed JSON',
      );
    }

    if (!data || typeof data !== 'object') {
      throw new AiProviderError(
        'INVALID_RESPONSE',
        this.name,
        'AI provider returned an unexpected response structure',
      );
    }

    const parsed = data as OllamaChatApiResponse;
    if (
      !parsed.message ||
      typeof parsed.message !== 'object' ||
      typeof parsed.message.content !== 'string'
    ) {
      throw new AiProviderError(
        'INVALID_RESPONSE',
        this.name,
        'AI provider response is missing assistant message content',
      );
    }

    const content = parsed.message.content.trim();
    if (!content) {
      throw new AiProviderError(
        'EMPTY_RESPONSE',
        this.name,
        'AI provider returned an empty response',
      );
    }

    return {
      content,
      provider: this.name,
      model: typeof parsed.model === 'string' ? parsed.model : this.model,
      durationMs: Date.now() - startTime,
    };
  }
}
