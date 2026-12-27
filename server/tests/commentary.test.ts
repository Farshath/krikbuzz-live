import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createCommentaryController } from '../src/controllers/commentary.controller';
import express from 'express';
import { BoundedAiClient } from '../src/services/ai/ai.client';
import { OllamaChatProvider } from '../src/services/ai/ollama.provider';
import {
  buildDeterministicFallbackCommentary,
  classifyCommentarySource,
  CommentaryWorker,
  FALLBACK_PROVIDER,
  OllamaCommentaryGenerator,
  validateCommentaryGrounding,
  type CommentaryFactContext,
  type CommentaryRepository,
  type PersistedCommentaryDTO,
} from '../src/services/commentary.service';
import { MatchEventPublisher, type MatchDomainEvent } from '../src/simulator/matchEvents';

function makeFactContext(overrides: Partial<CommentaryFactContext> = {}): CommentaryFactContext {
  return {
    ballId: 'ball-1',
    matchId: 'demo',
    cycleNumber: 1,
    innings: 1,
    seq: 10,
    overNumber: 2,
    ballNumber: 3,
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
    scoreRunsAfter: 24,
    scoreWicketsAfter: 1,
    scoreLegalBallsAfter: 15,
    target: null,
    isOverComplete: false,
    isInningsEnd: false,
    isMatchEnd: false,
    disallowedPlayerNames: ['Vikram Patel', 'Suresh Iyer'],
    ...overrides,
  };
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeMemoryCommentaryRepo(contexts: CommentaryFactContext[]) {
  const bySeq = new Map(contexts.map((c) => [c.seq, c]));
  const stored = new Map<string, PersistedCommentaryDTO>();
  const storedByBallId = new Map<string, PersistedCommentaryDTO>();

  const repo: CommentaryRepository = {
    async getBallContextBySeq(matchId, seq) {
      const ctx = bySeq.get(seq);
      return ctx && ctx.matchId === matchId ? ctx : null;
    },
    async getExistingByBallId(ballId) {
      return storedByBallId.get(ballId) ?? null;
    },
    async saveIfMissing(ctx, content, provider) {
      const existing = storedByBallId.get(ctx.ballId);
      if (existing) return { saved: existing, created: false };
      const saved: PersistedCommentaryDTO = {
        matchId: ctx.matchId,
        cycleNumber: ctx.cycleNumber,
        innings: ctx.innings,
        seq: ctx.seq,
        content,
        provider,
        source: classifyCommentarySource(provider),
        isAiGenerated: provider !== FALLBACK_PROVIDER,
        createdAt: new Date().toISOString(),
      };
      storedByBallId.set(ctx.ballId, saved);
      stored.set(`${ctx.matchId}:${ctx.seq}`, saved);
      return { saved, created: true };
    },
    async getByMatch({ matchId, since, limit }) {
      return [...stored.values()]
        .filter((i) => i.matchId === matchId && (since === undefined || i.seq > since))
        .sort((a, b) => a.seq - b.seq)
        .slice(-limit);
    },
    async getPendingBallSeqs(matchId, limit) {
      return contexts
        .filter((c) => c.matchId === matchId && !storedByBallId.has(c.ballId))
        .map((c) => c.seq)
        .slice(-limit);
    },
  };

  return { repo, stored };
}

describe('Phase 9A — Grounded AI Ball-by-Ball Commentary', () => {
  it('accepts grounded AI commentary and rejects invented directions, stats, weather, and uninvolved players', () => {
    const ctx = makeFactContext();
    expect(
      validateCommentaryGrounding(
        'Arjun Nair strikes four runs off Rohan Sharma, taking Chennai Strikers to 24/1.',
        ctx,
      ),
    ).toEqual({ valid: true });

    expect(
      validateCommentaryGrounding(
        'Arjun Nair hits a cover drive for four off Rohan Sharma.',
        ctx,
      ).valid,
    ).toBe(false);

    expect(
      validateCommentaryGrounding(
        'Arjun Nair hits four off Rohan Sharma, pushing the score to 99/1.',
        ctx,
      ).valid,
    ).toBe(false);

    expect(
      validateCommentaryGrounding(
        'Arjun Nair hits four as the crowd roars under sunny skies.',
        ctx,
      ).valid,
    ).toBe(false);

    expect(
      validateCommentaryGrounding(
        'Vikram Patel hits four off Rohan Sharma to reach 24/1.',
        ctx,
      ).valid,
    ).toBe(false);

    // Reject conflicting dismissal type & missing dismissed player name on wickets.
    const wicketCtx = makeFactContext({
      isWicket: true,
      wicketType: 'CAUGHT',
      dismissedPlayerName: 'Karthik Rao',
      batterRuns: 0,
      totalRuns: 0,
    });
    expect(
      validateCommentaryGrounding(
        'Arjun Nair was caught by Rohan Sharma for a run out.',
        wicketCtx,
      ).valid,
    ).toBe(false);
    expect(
      validateCommentaryGrounding(
        'Karthik Rao is caught out off Rohan Sharma, score moves to 24/1.',
        wicketCtx,
      ).valid,
    ).toBe(true);
  });

  it('rejects correct numbers attached to wrong cricket meanings (Phase 9A.1)', () => {
    // 9.6 = 6th legal delivery of the 10th over, score 98/4
    const ctx96 = makeFactContext({
      overNumber: 9,
      ballNumber: 6,
      scoreRunsAfter: 98,
      scoreWicketsAfter: 4,
      scoreLegalBallsAfter: 60,
      batterRuns: 1,
      totalRuns: 1,
      isOverComplete: true,
    });
    // Allowed: 6th ball of the 10th over
    expect(
      validateCommentaryGrounding(
        'Arjun Nair takes a single on the 6th ball of the 10th over, moving to 98/4.',
        ctx96,
      ),
    ).toEqual({ valid: true });
    // Rejected: "6th over" (6 is the ball, not the over!)
    expect(
      validateCommentaryGrounding(
        'Arjun Nair takes a single off the 6th over, reaching 98/4.',
        ctx96,
      ).valid,
    ).toBe(false);
    // Rejected: "9th over" (9 is 0-indexed, human over is 10th!)
    expect(
      validateCommentaryGrounding(
        'Arjun Nair takes a single in the 9th over, reaching 98/4.',
        ctx96,
      ).valid,
    ).toBe(false);

    // 12.1 = 1st legal delivery of the 13th over, score 118/4
    const ctx121 = makeFactContext({
      overNumber: 12,
      ballNumber: 1,
      scoreRunsAfter: 118,
      scoreWicketsAfter: 4,
      scoreLegalBallsAfter: 73,
      batterRuns: 1,
      totalRuns: 1,
    });
    expect(
      validateCommentaryGrounding(
        'Arjun Nair hits a single on the 12th ball, score 118/4.',
        ctx121,
      ).valid,
    ).toBe(false);

    // 0.5 = 8/0 (runs=8, wickets=0): reject "8 wickets" (runs confused with wickets!)
    const ctx05 = makeFactContext({
      overNumber: 0,
      ballNumber: 5,
      scoreRunsAfter: 8,
      scoreWicketsAfter: 0,
      scoreLegalBallsAfter: 5,
      batterRuns: 0,
      totalRuns: 0,
    });
    expect(
      validateCommentaryGrounding(
        'Dot ball from Rohan Sharma resulting in 8 wickets for Chennai Strikers.',
        ctx05,
      ).valid,
    ).toBe(false);

    // Wrong extras claim & unsupported target/milestone
    expect(
      validateCommentaryGrounding(
        'Arjun Nair hits a dot ball with 8 extras added, score 8/0.',
        ctx05,
      ).valid,
    ).toBe(false);
    expect(
      validateCommentaryGrounding(
        'Arjun Nair hits a dot ball chasing a target of 200, score 8/0.',
        ctx05,
      ).valid,
    ).toBe(false);
    expect(
      validateCommentaryGrounding(
        'Arjun Nair plays a dot ball to bring up his half-century, score 8/0.',
        ctx05,
      ).valid,
    ).toBe(false);
    // Dismissal claim on non-wicket ball
    expect(
      validateCommentaryGrounding(
        'Arjun Nair plays a dot ball and was bowled by Rohan Sharma, score 8/0.',
        ctx05,
      ).valid,
    ).toBe(false);
    // Wrong score notation X/Y swapped
    expect(
      validateCommentaryGrounding(
        'Dot ball from Rohan Sharma, score 0/8.',
        ctx05,
      ).valid,
    ).toBe(false);
  });

  it('generates valid AI commentary via Ollama and tags isAiGenerated=true', async () => {
    const fakeFetch: typeof fetch = async () =>
      makeJsonResponse({
        model: 'qwen3:1.7b',
        message: {
          role: 'assistant',
          content: JSON.stringify({
            commentary: 'Arjun Nair scores four runs off Rohan Sharma, moving the score to 24/1.',
          }),
        },
      });
    const provider = new OllamaChatProvider({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen3:1.7b',
      fetchImpl: fakeFetch,
    });
    const generator = new OllamaCommentaryGenerator(new BoundedAiClient(provider));
    const result = await generator.generate(makeFactContext());

    expect(result.isAiGenerated).toBe(true);
    expect(result.provider).toBe('ollama:qwen3:1.7b');
    expect(result.content).toContain('four');
  });

  it('falls back honestly to deterministic factual text on invalid JSON, invented facts, or provider failure', async () => {
    const invalidFetch: typeof fetch = async () =>
      makeJsonResponse({
        model: 'qwen3:1.7b',
        message: { role: 'assistant', content: '{not-json' },
      });
    const badGen = new OllamaCommentaryGenerator(
      new BoundedAiClient(
        new OllamaChatProvider({
          baseUrl: 'http://127.0.0.1:11434',
          model: 'qwen3:1.7b',
          fetchImpl: invalidFetch,
        }),
      ),
      { maxRetries: 1 },
    );
    const badRes = await badGen.generate(makeFactContext());
    expect(badRes.isAiGenerated).toBe(false);
    expect(badRes.provider).toBe(FALLBACK_PROVIDER);
    expect(badRes.content).toBe(buildDeterministicFallbackCommentary(makeFactContext()));

    const downFetch: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    const downGen = new OllamaCommentaryGenerator(
      new BoundedAiClient(
        new OllamaChatProvider({
          baseUrl: 'http://127.0.0.1:11434',
          model: 'qwen3:1.7b',
          fetchImpl: downFetch,
        }),
      ),
      { maxRetries: 0 },
    );
    const downRes = await downGen.generate(makeFactContext());
    expect(downRes.isAiGenerated).toBe(false);
    expect(downRes.provider).toBe(FALLBACK_PROVIDER);
  });

  it('prevents duplicates, isolates commentary events from ball events, and supports restart recovery', async () => {
    const ctx1 = makeFactContext({ ballId: 'b1', seq: 11, cycleNumber: 3 });
    const ctx2 = makeFactContext({ ballId: 'b2', seq: 12, cycleNumber: 3, batterRuns: 6, totalRuns: 6, scoreRunsAfter: 30 });
    const { repo, stored } = makeMemoryCommentaryRepo([ctx1, ctx2]);
    const publisher = new MatchEventPublisher();
    const events: MatchDomainEvent[] = [];
    publisher.subscribe((e) => events.push(e));

    const gen = {
      enabled: true,
      generate: vi.fn(async (ctx: CommentaryFactContext) => ({
        content: buildDeterministicFallbackCommentary(ctx),
        provider: 'ollama:qwen3:1.7b',
        isAiGenerated: true,
      })),
    };

    const worker = new CommentaryWorker({
      repository: repo,
      generator: gen,
      eventPublisher: publisher,
      maxQueueSize: 5,
      maxConcurrent: 1,
    });

    // Non-blocking enqueue + duplicate ignored.
    expect(worker.enqueue('demo', 11)).toBe(true);
    expect(worker.enqueue('demo', 11)).toBe(false);

    await new Promise((r) => setTimeout(r, 40));
    expect(stored.size).toBe(1);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('commentary');
    if (events[0].type === 'commentary') {
      expect(events[0].seq).toBe(11);
      expect(events[0].cycleNumber).toBe(3);
    }

    // Restart recovery queues only missing seq 12.
    const recovered = await worker.recoverPending('demo', 10);
    expect(recovered).toBe(1);
    await new Promise((r) => setTimeout(r, 40));
    expect(stored.size).toBe(2);
    expect(gen.generate).toHaveBeenCalledTimes(2);
    worker.stop();
  });

  it('bounds queue depth on overload and supports graceful shutdown', () => {
    const { repo } = makeMemoryCommentaryRepo([
      makeFactContext({ ballId: 'b1', seq: 1 }),
      makeFactContext({ ballId: 'b2', seq: 2 }),
      makeFactContext({ ballId: 'b3', seq: 3 }),
    ]);
    const hangingGen = {
      enabled: true,
      generate: () => new Promise<never>(() => undefined),
    };
    const worker = new CommentaryWorker({
      repository: repo,
      generator: hangingGen,
      maxQueueSize: 1,
      maxConcurrent: 1,
    });

    expect(worker.enqueue('demo', 1)).toBe(true);
    expect(worker.enqueue('demo', 2)).toBe(true);
    expect(worker.enqueue('demo', 3)).toBe(false); // queue full, bounded memory
    worker.stop();
    expect(worker.getQueueDepth()).toBe(0);
    expect(worker.enqueue('demo', 4)).toBe(false);
  });

  it('serves GET /api/matches/:id/commentary with 200, 400, and 404', async () => {
    const app = express();
    const controller = createCommentaryController({
      matchExists: async (id) => id === 'demo',
      commentaryService: {
        listByMatch: async () => [
          {
            matchId: 'demo',
            cycleNumber: 2,
            innings: 1,
            seq: 10,
            content: 'Arjun Nair scores four runs off Rohan Sharma.',
            provider: 'ollama:qwen3:1.7b',
            isAiGenerated: true,
            createdAt: new Date().toISOString(),
          },
        ],
      },
    });
    app.get('/api/matches/:id/commentary', (req, res, next) => void controller.listByMatch(req, res, next));

    const ok = await request(app).get('/api/matches/demo/commentary?since=5&limit=20');
    expect(ok.status).toBe(200);
    expect(ok.body.items).toHaveLength(1);
    expect(ok.body.items[0].seq).toBe(10);

    const notFound = await request(app).get('/api/matches/unknown/commentary');
    expect(notFound.status).toBe(404);

    const badQuery = await request(app).get('/api/matches/demo/commentary?limit=999');
    expect(badQuery.status).toBe(400);
  });
});
