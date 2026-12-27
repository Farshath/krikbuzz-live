import { describe, expect, it, vi } from 'vitest';
import { BoundedAiClient } from '../src/services/ai/ai.client';
import { classifyAiFailure, logAiFailure } from '../src/services/ai/ai.logger';
import { AiProviderError } from '../src/services/ai/ai.types';
import { CloudflareWorkersAiProvider } from '../src/services/ai/cloudflare.provider';
import { OllamaAskIntentClassifier } from '../src/services/askMatch.service';
import {
  buildDeterministicFallbackCommentary,
  FALLBACK_PROVIDER,
  OllamaCommentaryGenerator,
  type CommentaryFactContext,
} from '../src/services/commentary.service';
import { OllamaModerationProvider } from '../src/services/moderation.service';

const TEST_ACCOUNT_ID = 'acct-test-12345';
const TEST_TOKEN = 'cf-secret-token-never-log';
const TEST_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeFactContext(): CommentaryFactContext {
  return {
    ballId: 'cf-ball-1',
    matchId: 'demo',
    cycleNumber: 1,
    innings: 1,
    seq: 100,
    overNumber: 9,
    ballNumber: 6,
    strikerName: 'Arjun Nair',
    nonStrikerName: 'Karthik Rao',
    bowlerName: 'Rohan Sharma',
    dismissedPlayerName: null,
    battingTeamName: 'Chennai Strikers',
    bowlingTeamName: 'Mumbai Titans',
    batterRuns: 4,
    extraRuns: 0,
    extraType: 'NONE',
    totalRuns: 4,
    isLegal: true,
    isWicket: false,
    isFreeHit: false,
    wicketType: null,
    scoreRunsAfter: 98,
    scoreWicketsAfter: 4,
    scoreLegalBallsAfter: 60,
    target: null,
    isOverComplete: true,
    isInningsEnd: false,
    isMatchEnd: false,
    disallowedPlayerNames: ['Vikram Patel'],
  };
}

describe('Phase 10E — Cloudflare Workers AI Provider (Mocked HTTP)', () => {
  it('calls official Workers AI endpoint and supports both response and OpenAI choices envelopes', async () => {
    let capturedUrl = '';
    let capturedAuth = '';
    const simpleFetch: typeof fetch = async (url, init) => {
      capturedUrl = String(url);
      capturedAuth = new Headers(init?.headers).get('authorization') ?? '';
      return makeJsonResponse({
        success: true,
        errors: [],
        messages: [],
        result: { response: { decision: 'ALLOW' } },
      });
    };

    const provider = new CloudflareWorkersAiProvider({
      accountId: TEST_ACCOUNT_ID,
      apiToken: TEST_TOKEN,
      model: TEST_MODEL,
      fetchImpl: simpleFetch,
    });
    const moderator = new OllamaModerationProvider(new BoundedAiClient(provider));
    const modRes = await moderator.moderate('What a great shot!');

    expect(capturedUrl).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${TEST_ACCOUNT_ID}/ai/run/${TEST_MODEL}`,
    );
    expect(capturedAuth).toBe(`Bearer ${TEST_TOKEN}`);
    expect(modRes.status).toBe('allowed');

    // OpenAI-compatible choices envelope with Ask the Match classifier
    const choicesFetch: typeof fetch = async () =>
      makeJsonResponse({
        success: true,
        errors: [],
        messages: [],
        result: {
          choices: [
            { message: { role: 'assistant', content: '{"intent":"TOP_SCORER","playerName":null}' } },
          ],
        },
      });
    const askProvider = new CloudflareWorkersAiProvider({
      accountId: TEST_ACCOUNT_ID,
      apiToken: TEST_TOKEN,
      model: TEST_MODEL,
      fetchImpl: choicesFetch,
    });
    const classifier = new OllamaAskIntentClassifier(new BoundedAiClient(askProvider));
    const intent = await classifier.classify('Who is the top scorer?');
    expect(intent).toEqual({ intent: 'TOP_SCORER', playerName: null });
  });

  it('handles blocked moderation (BLOCK -> blocked) safely', async () => {
    const provider = new CloudflareWorkersAiProvider({
      accountId: TEST_ACCOUNT_ID,
      apiToken: TEST_TOKEN,
      model: TEST_MODEL,
      fetchImpl: async () =>
        makeJsonResponse({
          success: true,
          result: { response: '{"decision":"BLOCK"}' },
        }),
    });
    const moderator = new OllamaModerationProvider(new BoundedAiClient(provider));
    const res = await moderator.moderate('Abusive insult');
    expect(res.status).toBe('blocked');
  });

  it.each([
    ['HTTP 401 unauthorized', async () => makeJsonResponse({ success: false }, 401), 'HTTP_ERROR'],
    ['HTTP 403 forbidden', async () => makeJsonResponse({ success: false }, 403), 'HTTP_ERROR'],
    ['HTTP 429 quota exceeded', async () => makeJsonResponse({ success: false }, 429), 'OVERLOADED'],
    ['HTTP 404 model missing', async () => makeJsonResponse({ success: false }, 404), 'MODEL_MISSING'],
    ['HTTP 410 model deprecated', async () => makeJsonResponse({ success: false }, 410), 'MODEL_MISSING'],
    ['HTTP 500 server error', async () => makeJsonResponse({ success: false }, 500), 'HTTP_ERROR'],
    ['success:false envelope', async () => makeJsonResponse({ success: false, result: {} }, 200), 'INVALID_RESPONSE'],
    ['malformed JSON', async () => new Response('{not-json', { status: 200 }), 'INVALID_RESPONSE'],
    ['empty response', async () => makeJsonResponse({ success: true, result: { response: '   ' } }, 200), 'EMPTY_RESPONSE'],
  ])('handles %s safely without leaking secrets', async (_label, fetchImpl, expectedCode) => {
    const provider = new CloudflareWorkersAiProvider({
      accountId: TEST_ACCOUNT_ID,
      apiToken: TEST_TOKEN,
      model: TEST_MODEL,
      fetchImpl: fetchImpl as typeof fetch,
    });
    try {
      await provider.chat({ messages: [{ role: 'user', content: 'hi' }] });
      expect.fail('Expected AiProviderError');
    } catch (error) {
      expect(error).toBeInstanceOf(AiProviderError);
      const aiErr = error as AiProviderError;
      expect(aiErr.code).toBe(expectedCode);
      expect(aiErr.message).not.toContain(TEST_TOKEN);
      expect(aiErr.message).not.toContain(TEST_ACCOUNT_ID);
    }
  });

  it('handles timeout/cancellation and falls back honestly for commentary', async () => {
    const hangingFetch: typeof fetch = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });

    const provider = new CloudflareWorkersAiProvider({
      accountId: TEST_ACCOUNT_ID,
      apiToken: TEST_TOKEN,
      model: TEST_MODEL,
      fetchImpl: hangingFetch,
    });
    const client = new BoundedAiClient(provider, { defaultTimeoutMs: 500 });
    const moderator = new OllamaModerationProvider(client, { timeoutMs: 500 });
    const modRes = await moderator.moderate('hi');
    expect(modRes.status).toBe('unavailable');

    const ctx = makeFactContext();
    const commGen = new OllamaCommentaryGenerator(client, { timeoutMs: 500, maxRetries: 0 });
    const commRes = await commGen.generate(ctx);
    expect(commRes.isAiGenerated).toBe(false);
    expect(commRes.provider).toBe(FALLBACK_PROVIDER);
    expect(commRes.content).toBe(buildDeterministicFallbackCommentary(ctx));
  });

  it('classifies and logs sanitized AI diagnostics without leaking sensitive values', () => {
    expect(classifyAiFailure(new AiProviderError('HTTP_ERROR', 'cloudflare', 'secret', 401))).toEqual({
      code: 'HTTP_ERROR',
      category: 'auth_error',
      httpStatus: 401,
    });
    expect(classifyAiFailure(new AiProviderError('MODEL_MISSING', 'cloudflare', 'gone', 410))).toEqual({
      code: 'MODEL_MISSING',
      category: 'missing_model',
      httpStatus: 410,
    });
    expect(classifyAiFailure(new AiProviderError('OVERLOADED', 'cloudflare', 'quota', 429))).toEqual({
      code: 'OVERLOADED',
      category: 'quota_exhausted',
      httpStatus: 429,
    });
    expect(classifyAiFailure(new AiProviderError('TIMEOUT', 'cloudflare', 'timeout'))).toEqual({
      code: 'TIMEOUT',
      category: 'timeout',
    });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      logAiFailure({
        feature: 'ask',
        provider: 'cloudflare',
        stage: 'classify',
        elapsedMs: 8012.4,
        error: new AiProviderError('TIMEOUT', 'cloudflare', `${TEST_TOKEN} ${TEST_ACCOUNT_ID}`),
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const line = String(warnSpy.mock.calls[0]?.[0] ?? '');
      expect(line).toBe(
        '[ai:error] feature=ask provider=cloudflare stage=classify code=TIMEOUT category=timeout status=none elapsedMs=8012',
      );
      expect(line).not.toContain(TEST_TOKEN);
      expect(line).not.toContain(TEST_ACCOUNT_ID);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('normalizes surrounding quotes, whitespace, and duplicate Bearer prefix safely', async () => {
    let capturedUrl = '';
    let capturedAuth = '';
    const provider = new CloudflareWorkersAiProvider({
      accountId: `  "${TEST_ACCOUNT_ID}"  `,
      apiToken: `  "Bearer ${TEST_TOKEN}"  `,
      model: `  "${TEST_MODEL}"  `,
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        capturedAuth = new Headers(init?.headers).get('authorization') ?? '';
        return makeJsonResponse({
          success: true,
          result: { response: '{"decision":"ALLOW"}' },
        });
      },
    });
    await provider.chat({ messages: [{ role: 'user', content: 'hi' }] });
    expect(capturedUrl).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${TEST_ACCOUNT_ID}/ai/run/${TEST_MODEL}`,
    );
    expect(capturedAuth).toBe(`Bearer ${TEST_TOKEN}`);
  });
});
