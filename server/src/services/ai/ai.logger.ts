import { AiProviderError, type AiErrorCode } from './ai.types';

export type AiFailureCategory =
  | 'auth_error'
  | 'missing_model'
  | 'quota_exhausted'
  | 'invalid_response'
  | 'timeout'
  | 'aborted'
  | 'network_error'
  | 'config_error'
  | 'http_error'
  | 'database_error'
  | 'unknown';

export interface AiFailureLogInput {
  feature: 'moderation' | 'ask' | 'commentary';
  provider: string;
  stage: string;
  elapsedMs: number;
  error?: unknown;
  overrideCode?: string;
  overrideCategory?: AiFailureCategory;
  overrideHttpStatus?: number;
}

export function classifyAiFailure(error: unknown): {
  code: string;
  category: AiFailureCategory;
  httpStatus?: number;
} {
  if (error instanceof AiProviderError) {
    let category: AiFailureCategory;
    const code: AiErrorCode = error.code;
    if (error.statusCode === 401 || error.statusCode === 403) {
      category = 'auth_error';
    } else if (code === 'MODEL_MISSING') {
      category = 'missing_model';
    } else if (code === 'OVERLOADED') {
      category = 'quota_exhausted';
    } else if (code === 'TIMEOUT') {
      category = 'timeout';
    } else if (code === 'ABORTED') {
      category = 'aborted';
    } else if (code === 'CONNECTION_ERROR') {
      category = 'network_error';
    } else if (code === 'INVALID_RESPONSE' || code === 'EMPTY_RESPONSE') {
      category = 'invalid_response';
    } else {
      category = 'http_error';
    }
    return {
      code,
      category,
      ...(error.statusCode !== undefined ? { httpStatus: error.statusCode } : {}),
    };
  }

  return {
    code: 'UNEXPECTED_ERROR',
    category: 'unknown',
  };
}

/**
 * Emits a strictly sanitized single-line diagnostic log for failed AI operations.
 * NEVER logs credentials, account IDs, auth headers, URLs, raw upstream bodies,
 * prompts, user messages, database URLs, or environment values.
 */
export function logAiFailure(input: AiFailureLogInput): void {
  const classified =
    input.overrideCode && input.overrideCategory
      ? {
          code: input.overrideCode,
          category: input.overrideCategory,
          httpStatus: input.overrideHttpStatus,
        }
      : classifyAiFailure(input.error);

  const statusText = classified.httpStatus !== undefined ? String(classified.httpStatus) : 'none';
  console.warn(
    `[ai:error] feature=${input.feature} provider=${input.provider} stage=${input.stage} code=${classified.code} category=${classified.category} status=${statusText} elapsedMs=${Math.round(input.elapsedMs)}`,
  );
}
