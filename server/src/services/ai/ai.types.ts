export type AiRole = 'system' | 'user' | 'assistant';

export interface AiChatMessage {
  role: AiRole;
  content: string;
}

/**
 * JSON Schema subset supported by Ollama's structured `format` output.
 */
export type AiJsonSchema = Record<string, unknown>;

export interface AiChatRequest {
  messages: AiChatMessage[];
  temperature?: number;
  maxTokens?: number;
  format?: AiJsonSchema;
  /** Disable chain-of-thought reasoning output where supported (e.g. Qwen3). */
  think?: boolean;
  signal?: AbortSignal;
}

export interface AiChatResponse {
  /** Final assistant text ONLY — internal reasoning/thinking is never included. */
  content: string;
  provider: string;
  model: string;
  durationMs: number;
}

export interface AiChatProvider {
  readonly name: string;
  readonly model: string;
  chat(request: AiChatRequest): Promise<AiChatResponse>;
}

export type AiErrorCode =
  | 'TIMEOUT'
  | 'ABORTED'
  | 'CONNECTION_ERROR'
  | 'MODEL_MISSING'
  | 'HTTP_ERROR'
  | 'INVALID_RESPONSE'
  | 'EMPTY_RESPONSE'
  | 'OVERLOADED';

/**
 * Sanitized error class for AI provider failures.
 * Never embeds prompts, user messages, internal model reasoning, or private URLs.
 */
export class AiProviderError extends Error {
  readonly code: AiErrorCode;
  readonly provider: string;
  readonly statusCode?: number;

  constructor(code: AiErrorCode, provider: string, message: string, statusCode?: number) {
    super(message);
    this.name = 'AiProviderError';
    this.code = code;
    this.provider = provider;
    this.statusCode = statusCode;
  }
}
