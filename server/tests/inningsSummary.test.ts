import { describe, expect, it, vi } from 'vitest';
import type { BoundedAiClient } from '../src/services/ai/ai.client';
import { AiProviderError } from '../src/services/ai/ai.types';
import {
  DurablePostgresAiBudget,
  type AiBudgetStore,
} from '../src/services/ai/postgresBudget';
import {
  BudgetedAiSummaryGenerator,
  computeInningsFactsAndHighlights,
  InningsSummaryService,
  validateInningsSummaryProse,
  type InningsSummaryBallFact,
  type InningsSummaryInput,
  type InningsSummaryRepository,
} from '../src/services/inningsSummary.service';
import { MatchEventPublisher, type InningsSummaryPayload } from '../src/simulator/matchEvents';

function makeMemoryBudgetStore() {
  const budgets = new Map<string, { used: number; backoffUntil: Date | null }>();
  const claims = new Map<string, string>();
  const store: AiBudgetStore = {
    async tryReserveAndClaim({ feature, claimKey, utcDate, estimatedNeurons, dailyLimit, now }) {
      const bKey = `${feature}:${utcDate}`;
      const row = budgets.get(bKey) ?? { used: 0, backoffUntil: null };
      if (row.backoffUntil && row.backoffUntil.getTime() > now.getTime()) {
        return { allowed: false, reason: 'backoff_active' };
      }
      if (row.used + estimatedNeurons > dailyLimit) {
        return { allowed: false, reason: 'budget_exhausted' };
      }
      if (claims.has(claimKey)) {
        return { allowed: false, reason: 'already_claimed' };
      }
      row.used += estimatedNeurons;
      budgets.set(bKey, row);
      claims.set(claimKey, 'CLAIMED');
      return { allowed: true };
    },
    async reconcileUsage({ feature, utcDate, reservedNeurons, actualNeurons }) {
      const bKey = `${feature}:${utcDate}`;
      const row = budgets.get(bKey);
      if (!row) return;
      row.used = Math.max(0, row.used + (Math.max(0, actualNeurons) - reservedNeurons));
    },
    async releaseUsage({ feature, utcDate, reservedNeurons }) {
      const bKey = `${feature}:${utcDate}`;
      const row = budgets.get(bKey);
      if (!row) return;
      row.used = Math.max(0, row.used - reservedNeurons);
    },
    async recordBackoff({ feature, utcDate, backoffUntil }) {
      const bKey = `${feature}:${utcDate}`;
      const row = budgets.get(bKey) ?? { used: 0, backoffUntil: null };
      row.backoffUntil = backoffUntil;
      budgets.set(bKey, row);
    },
    async updateClaimStatus(claimKey, status) {
      claims.set(claimKey, status);
    },
  };
  return { store, budgets, claims };
}

describe('Phase 11E.2 — Durable PostgreSQL AI Budget & Duplicate Claims', () => {
  it('handles reservation, insufficient budget, first-over-limit, concurrent calls, restart, rollover, and duplicate claims', async () => {
    const { store, budgets, claims } = makeMemoryBudgetStore();
    let now = new Date('2026-12-27T12:00:00.000Z');
    const budget = new DurablePostgresAiBudget({
      feature: 'innings_summary',
      dailyLimit: 60,
      store,
      nowFn: () => now,
    });

    // First reservation exceeding daily limit.
    expect((await budget.tryReserveForClaim('c-huge', 100)).reason).toBe('budget_exhausted');
    // Invalid non-finite / negative accounting values rejected before DB call.
    expect((await budget.tryReserveForClaim('c-nan', Number.NaN)).reason).toBe('invalid_reservation');
    expect((await budget.tryReserveForClaim('c-inf', Number.POSITIVE_INFINITY)).reason).toBe('invalid_reservation');
    expect((await budget.tryReserveForClaim('c-neg', -5)).reason).toBe('invalid_reservation');

    // Concurrent reservations where only 1 fits (limit 60, each 40).
    const [r1, r2] = await Promise.all([
      budget.tryReserveForClaim('c-1', 40),
      budget.tryReserveForClaim('c-2', 40),
    ]);
    expect([r1.allowed, r2.allowed].sort()).toEqual([false, true]);

    // Duplicate claim blocked even if budget were available.
    const dupBudget = new DurablePostgresAiBudget({
      feature: 'innings_summary',
      dailyLimit: 500,
      store,
      nowFn: () => now,
    });
    const winnerKey = r1.allowed ? 'c-1' : 'c-2';
    expect((await dupBudget.tryReserveForClaim(winnerKey, 10)).reason).toBe('already_claimed');

    // Restart: new instance reads same durable store.
    expect(budgets.get('innings_summary:2026-12-27')?.used).toBe(40);
    await (r1.allowed ? r1 : r2).markClaimCompleted();
    expect(claims.get(winnerKey)).toBe('COMPLETED');

    // Backoff after HTTP 429 blocks reservations.
    await dupBudget.recordRateLimitBackoff(60_000);
    expect((await dupBudget.tryReserveForClaim('c-backoff', 10)).reason).toBe('backoff_active');

    // UTC date rollover resets daily usage and backoff.
    now = new Date('2026-12-28T00:00:05.000Z');
    const nextDay = await dupBudget.tryReserveForClaim('c-nextday', 40);
    expect(nextDay.allowed).toBe(true);
    expect(budgets.get('innings_summary:2026-12-28')?.used).toBe(40);
  });

  it('fails closed (storage_unavailable) when DB is unreachable or budget table is missing', async () => {
    const brokenStore: AiBudgetStore = {
      async tryReserveAndClaim() {
        throw new Error('relation "ai_daily_budgets" does not exist');
      },
      async reconcileUsage() {
        throw new Error('DB down');
      },
      async releaseUsage() {
        throw new Error('DB down');
      },
      async recordBackoff() {
        throw new Error('DB down');
      },
      async updateClaimStatus() {
        throw new Error('DB down');
      },
    };
    const budget = new DurablePostgresAiBudget({
      feature: 'innings_summary',
      dailyLimit: 500,
      store: brokenStore,
    });
    const res = await budget.tryReserveForClaim('c-fail', 20);
    expect(res.allowed).toBe(false);
    expect(res.reason).toBe('storage_unavailable');
  });

  it('keeps conservative reservation on timeout/invalid output, releases on HTTP 429, and falls back honestly', async () => {
    const { store, budgets, claims } = makeMemoryBudgetStore();
    const budget = new DurablePostgresAiBudget({
      feature: 'innings_summary',
      dailyLimit: 500,
      store,
      nowFn: () => new Date('2026-12-27T12:00:00.000Z'),
    });

    const input: InningsSummaryInput = {
      inningsId: 'inn-timeout',
      matchId: 'demo',
      cycleNumber: 1,
      inningsNumber: 1,
      battingTeamName: 'Chennai Strikers',
      bowlingTeamName: 'Mumbai Titans',
      totalRuns: 6,
      wickets: 0,
      legalBalls: 1,
      target: null,
      oversPerInnings: 20,
      balls: [
        { overNumber: 0, batterRuns: 6, extraRuns: 0, extraType: 'NONE', totalRuns: 6, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Rohan Sharma' },
      ],
    };
    const facts = computeInningsFactsAndHighlights(input);

    // Timeout keeps conservative reservation & marks claim FAILED.
    const timeoutClient = {
      chat: vi.fn(async () => {
        throw new AiProviderError('TIMEOUT', 'cloudflare', 'Timed out');
      }),
    } as unknown as BoundedAiClient;
    const timeoutRes = await new BudgetedAiSummaryGenerator({
      client: timeoutClient,
      budget,
      enabled: true,
      getActiveViewerCount: () => 2,
    }).generateSummaryProse(input, facts);
    expect(timeoutRes.source).toBe('fallback');
    expect(budgets.get('innings_summary:2026-12-27')?.used).toBeGreaterThan(0);
    expect(claims.get('innings_summary:inn-timeout')).toBe('FAILED');

    // HTTP 429 (OVERLOADED) triggers durable backoff and releases reservation.
    const usedBefore429 = budgets.get('innings_summary:2026-12-27')!.used;
    const rateLimitClient = {
      chat: vi.fn(async () => {
        throw new AiProviderError('OVERLOADED', 'cloudflare', 'Rate limited', 429);
      }),
    } as unknown as BoundedAiClient;
    const rlRes = await new BudgetedAiSummaryGenerator({
      client: rateLimitClient,
      budget,
      enabled: true,
      getActiveViewerCount: () => 2,
    }).generateSummaryProse({ ...input, inningsId: 'inn-429' }, facts);
    expect(rlRes.source).toBe('fallback');
    expect(budgets.get('innings_summary:2026-12-27')?.used).toBe(usedBefore429);
    expect(budgets.get('innings_summary:2026-12-27')?.backoffUntil).not.toBeNull();
  });
});

function buildConsistentInnings(
  overrides: Omit<Partial<InningsSummaryInput>, 'totalRuns' | 'wickets' | 'legalBalls'> & {
    balls: InningsSummaryBallFact[];
  },
): InningsSummaryInput {
  const totalRuns = overrides.balls.reduce((s, b) => s + b.totalRuns, 0);
  const wickets = overrides.balls.filter((b) => b.isWicket).length;
  const legalBalls = overrides.balls.filter((b) => b.isLegal).length;
  return {
    inningsId: 'inn-1',
    matchId: 'demo',
    cycleNumber: 5,
    inningsNumber: 1,
    battingTeamName: 'Chennai Strikers',
    bowlingTeamName: 'Mumbai Titans',
    target: null,
    oversPerInnings: 20,
    ...overrides,
    totalRuns,
    wickets,
    legalBalls,
  };
}

const SAMPLE_FULL_BALLS: InningsSummaryBallFact[] = [
  { overNumber: 0, batterRuns: 4, extraRuns: 0, extraType: 'NONE', totalRuns: 4, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Rohan Sharma' },
  { overNumber: 0, batterRuns: 6, extraRuns: 0, extraType: 'NONE', totalRuns: 6, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Rohan Sharma' },
  { overNumber: 0, batterRuns: 0, extraRuns: 1, extraType: 'WIDE', totalRuns: 1, isLegal: false, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Rohan Sharma' },
  { overNumber: 0, batterRuns: 1, extraRuns: 0, extraType: 'NONE', totalRuns: 1, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Rohan Sharma' },
  { overNumber: 0, batterRuns: 0, extraRuns: 0, extraType: 'NONE', totalRuns: 0, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Karthik Rao', bowlerName: 'Rohan Sharma' },
  { overNumber: 0, batterRuns: 2, extraRuns: 0, extraType: 'NONE', totalRuns: 2, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Karthik Rao', bowlerName: 'Rohan Sharma' },
  { overNumber: 0, batterRuns: 0, extraRuns: 0, extraType: 'NONE', totalRuns: 0, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Karthik Rao', bowlerName: 'Rohan Sharma' },
  { overNumber: 1, batterRuns: 0, extraRuns: 0, extraType: 'NONE', totalRuns: 0, isLegal: true, isWicket: true, wicketType: 'BOWLED', strikerName: 'Karthik Rao', bowlerName: 'Vikram Patel' },
  { overNumber: 1, batterRuns: 0, extraRuns: 1, extraType: 'LEG_BYE', totalRuns: 1, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Dev Mehta', bowlerName: 'Vikram Patel' },
  { overNumber: 1, batterRuns: 1, extraRuns: 0, extraType: 'NONE', totalRuns: 1, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Vikram Patel' },
  { overNumber: 1, batterRuns: 4, extraRuns: 0, extraType: 'NONE', totalRuns: 4, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Vikram Patel' },
  { overNumber: 1, batterRuns: 4, extraRuns: 1, extraType: 'NO_BALL', totalRuns: 5, isLegal: false, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Vikram Patel' },
  { overNumber: 1, batterRuns: 0, extraRuns: 0, extraType: 'NONE', totalRuns: 0, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Vikram Patel' },
  { overNumber: 1, batterRuns: 0, extraRuns: 0, extraType: 'NONE', totalRuns: 0, isLegal: true, isWicket: true, wicketType: 'RUN_OUT', strikerName: 'Dev Mehta', bowlerName: 'Vikram Patel' },
];

describe('Phase 11E / 11E.1 — AI Innings Summary Accuracy & Grounding', () => {
  it('aggregates complete internally consistent deliveries accurately (extras, run-outs, overs, grammar)', () => {
    const input = buildConsistentInnings({ balls: SAMPLE_FULL_BALLS });
    const facts = computeInningsFactsAndHighlights(input);
    expect(facts.highlights).toEqual([
      'Top scorer: Arjun Nair (20 off 7 balls).',
      'Best bowling: Vikram Patel (1/10 in 1.0 ov).',
      'Highest-scoring over: Over 1 (14 runs).',
    ]);
    expect(facts.deterministicSummary).toBe(
      'Chennai Strikers finished on 25/2 in 2.0 overs (RR 12.50).',
    );
  });

  it('rejects swapped scores, invented player names, contradictory outcomes, and unsupported numbers', () => {
    const facts = computeInningsFactsAndHighlights(buildConsistentInnings({ balls: SAMPLE_FULL_BALLS }));
    expect(validateInningsSummaryProse('Chennai Strikers finished on 25/2 in 2.0 overs.', facts)).toEqual({ valid: true });
    expect(validateInningsSummaryProse('Chennai Strikers finished on 2/25 in 2.0 overs.', facts).valid).toBe(false);
    expect(validateInningsSummaryProse('Virat Kohli guided Chennai Strikers to 25/2 in 2.0 overs.', facts).valid).toBe(false);
    expect(validateInningsSummaryProse('Chennai Strikers chased down 25/2 in 2.0 overs.', facts).valid).toBe(false);
    expect(validateInningsSummaryProse('Chennai Strikers were bowled out for 25/2 in 2.0 overs.', facts).valid).toBe(false);
    expect(validateInningsSummaryProse('Chennai Strikers finished on 25/2, tying the match.', facts).valid).toBe(false);
    expect(validateInningsSummaryProse('Chennai Strikers finished on 999/2 in 2.0 overs.', facts).valid).toBe(false);
  });

  it('uses fresh AI when enabled with durable budget and prevents duplicate summaries across cycles', async () => {
    const { store } = makeMemoryBudgetStore();
    const input = buildConsistentInnings({ balls: SAMPLE_FULL_BALLS });
    const facts = computeInningsFactsAndHighlights(input);
    const mockClient = {
      chat: vi.fn(async () => ({
        content: JSON.stringify({ summary: 'Chennai Strikers reached 25/2 in 2.0 overs at a brisk pace.' }),
        provider: 'cloudflare',
        model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      })),
    } as unknown as BoundedAiClient;

    const freshGen = new BudgetedAiSummaryGenerator({
      client: mockClient,
      budget: new DurablePostgresAiBudget({ feature: 'innings_summary', dailyLimit: 500, store }),
      enabled: true,
      getActiveViewerCount: () => 2,
    });
    expect((await freshGen.generateSummaryProse(input, facts)).source).toBe('ai_fresh');

    const storeMap = new Map<string, InningsSummaryPayload>();
    const repo: InningsSummaryRepository = {
      async getInningsInput(matchId, cycleNumber, inningsNumber) {
        return buildConsistentInnings({ inningsId: `inn-${cycleNumber}-${inningsNumber}`, matchId, cycleNumber, inningsNumber, balls: SAMPLE_FULL_BALLS });
      },
      async getExistingByInningsId(inningsId) {
        return storeMap.get(inningsId) ?? null;
      },
      async saveIfMissing(inn, result) {
        const existing = storeMap.get(inn.inningsId);
        if (existing) return { saved: existing, created: false };
        const saved: InningsSummaryPayload = {
          id: `sum-${inn.cycleNumber}-${inn.inningsNumber}`,
          matchId: inn.matchId,
          cycleNumber: inn.cycleNumber,
          inningsNumber: inn.inningsNumber,
          battingTeamName: inn.battingTeamName,
          bowlingTeamName: inn.bowlingTeamName,
          totalRuns: inn.totalRuns,
          wickets: inn.wickets,
          overs: '2.0',
          target: inn.target,
          summary: result.summary,
          highlights: result.highlights,
          provider: result.provider,
          source: result.source,
          isAiGenerated: result.isAiGenerated,
          createdAt: new Date().toISOString(),
        };
        storeMap.set(inn.inningsId, saved);
        return { saved, created: true };
      },
      async listLatestByMatch() {
        return [...storeMap.values()].sort((a, b) => b.cycleNumber - a.cycleNumber || b.inningsNumber - a.inningsNumber);
      },
    };
    const publisher = new MatchEventPublisher();
    const events: string[] = [];
    publisher.subscribe((e) => events.push(e.type));
    const service = new InningsSummaryService({ repository: repo, generator: new BudgetedAiSummaryGenerator({ enabled: false }), publisher });

    await service.generateForCompletedInnings({ matchId: 'demo', cycleNumber: 5, inningsNumber: 1 });
    await service.generateForCompletedInnings({ matchId: 'demo', cycleNumber: 5, inningsNumber: 1 });
    await service.generateForCompletedInnings({ matchId: 'demo', cycleNumber: 6, inningsNumber: 1 });
    expect(events).toEqual(['innings_summary', 'innings_summary']);
  });
});
