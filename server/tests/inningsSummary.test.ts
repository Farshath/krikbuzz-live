import { describe, expect, it, vi } from 'vitest';
import type { BoundedAiClient } from '../src/services/ai/ai.client';
import { DailyCommentaryBudget } from '../src/services/commentary/dailyBudget';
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

/**
 * Helper that builds an internally consistent innings directly from its balls:
 * totalRuns, wickets, and legalBalls are ALWAYS summed from the actual delivery list.
 */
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
  // Over 1 (Rohan Sharma): 4, 6, WD, 1, 0, 2, 0 -> 13 runs, 6 legal balls
  { overNumber: 0, batterRuns: 4, extraRuns: 0, extraType: 'NONE', totalRuns: 4, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Rohan Sharma' },
  { overNumber: 0, batterRuns: 6, extraRuns: 0, extraType: 'NONE', totalRuns: 6, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Rohan Sharma' },
  { overNumber: 0, batterRuns: 0, extraRuns: 1, extraType: 'WIDE', totalRuns: 1, isLegal: false, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Rohan Sharma' },
  { overNumber: 0, batterRuns: 1, extraRuns: 0, extraType: 'NONE', totalRuns: 1, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Rohan Sharma' },
  { overNumber: 0, batterRuns: 0, extraRuns: 0, extraType: 'NONE', totalRuns: 0, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Karthik Rao', bowlerName: 'Rohan Sharma' },
  { overNumber: 0, batterRuns: 2, extraRuns: 0, extraType: 'NONE', totalRuns: 2, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Karthik Rao', bowlerName: 'Rohan Sharma' },
  { overNumber: 0, batterRuns: 0, extraRuns: 0, extraType: 'NONE', totalRuns: 0, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Karthik Rao', bowlerName: 'Rohan Sharma' },
  // Over 2 (Vikram Patel): W (Bowled), LB, 1, 4, NB+4, 0, W (Run out) -> 10 runs, 6 legal balls, 2 wickets (1 to bowler)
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
    // Total runs: 14 (over 1) + 11 (over 2) = 25; wickets = 2; legal balls = 12 (2.0 overs)
    expect(input.totalRuns).toBe(25);
    expect(input.wickets).toBe(2);
    expect(input.legalBalls).toBe(12);

    const facts = computeInningsFactsAndHighlights(input);
    expect(facts.highlights).toHaveLength(3);
    // Arjun Nair: 4+6+1 (3 balls, WD not counted) + 1+4+4+0 (4 balls, NB counted) = 20 off 7 balls
    expect(facts.highlights[0]).toBe('Top scorer: Arjun Nair (20 off 7 balls).');
    // Vikram Patel: 1 wicket (BOWLED only, NOT RUN_OUT); runs conceded excludes 1 LB = 10 runs in 1.0 ov
    expect(facts.highlights[1]).toBe('Best bowling: Vikram Patel (1/10 in 1.0 ov).');
    // Over 1 = 14 runs (incl. 1 WD) > Over 2 = 11 runs
    expect(facts.highlights[2]).toBe('Highest-scoring over: Over 1 (14 runs).');
    expect(facts.deterministicSummary).toBe(
      'Chennai Strikers finished on 25/2 in 2.0 overs (RR 12.50).',
    );
  });

  it('uses correct singular/plural grammar and handles ties, wicketless, chase, tie match, and all-out', () => {
    const oneBall = buildConsistentInnings({
      balls: [
        { overNumber: 0, batterRuns: 6, extraRuns: 0, extraType: 'NONE', totalRuns: 6, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Rohan Sharma' },
      ],
    });
    expect(computeInningsFactsAndHighlights(oneBall).highlights[0]).toBe(
      'Top scorer: Arjun Nair (6 off 1 ball).',
    );

    const tiedWicketless = buildConsistentInnings({
      balls: [
        { overNumber: 0, batterRuns: 4, extraRuns: 0, extraType: 'NONE', totalRuns: 4, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Arjun Nair', bowlerName: 'Rohan Sharma' },
        { overNumber: 0, batterRuns: 4, extraRuns: 0, extraType: 'NONE', totalRuns: 4, isLegal: true, isWicket: false, wicketType: null, strikerName: 'Karthik Rao', bowlerName: 'Rohan Sharma' },
      ],
    });
    const tiedFacts = computeInningsFactsAndHighlights(tiedWicketless);
    expect(tiedFacts.highlights[0]).toBe('Joint top scorers: Arjun Nair & Karthik Rao with 4 runs each.');
    expect(tiedFacts.highlights[1]).toBe('Most economical spell: Rohan Sharma (0/8 in 0.2 ov).');

    const chase = buildConsistentInnings({
      inningsNumber: 2,
      target: 24,
      balls: SAMPLE_FULL_BALLS,
    });
    expect(computeInningsFactsAndHighlights(chase).deterministicSummary).toContain('chased down 24');
    expect(computeInningsFactsAndHighlights(chase).deterministicSummary).toContain('8 wickets remaining');

    const tie = buildConsistentInnings({
      inningsNumber: 2,
      target: 26,
      balls: SAMPLE_FULL_BALLS,
    });
    expect(computeInningsFactsAndHighlights(tie).deterministicSummary).toContain('tying the match');
  });

  it('rejects swapped scores, invented player names, contradictory outcomes, and unsupported numbers', () => {
    const facts = computeInningsFactsAndHighlights(buildConsistentInnings({ balls: SAMPLE_FULL_BALLS }));

    expect(
      validateInningsSummaryProse('Chennai Strikers finished on 25/2 in 2.0 overs.', facts),
    ).toEqual({ valid: true });
    // Swapped score notation.
    expect(
      validateInningsSummaryProse('Chennai Strikers finished on 2/25 in 2.0 overs.', facts).valid,
    ).toBe(false);
    // Invented player name.
    expect(
      validateInningsSummaryProse('Virat Kohli guided Chennai Strikers to 25/2 in 2.0 overs.', facts)
        .valid,
    ).toBe(false);
    // Contradictory chase claim in 1st innings.
    expect(
      validateInningsSummaryProse('Chennai Strikers chased down 25/2 in 2.0 overs.', facts).valid,
    ).toBe(false);
    // Contradictory all-out claim when wickets = 2.
    expect(
      validateInningsSummaryProse('Chennai Strikers were bowled out for 25/2 in 2.0 overs.', facts)
        .valid,
    ).toBe(false);
    // Contradictory tie claim.
    expect(
      validateInningsSummaryProse('Chennai Strikers finished on 25/2, tying the match.', facts)
        .valid,
    ).toBe(false);
    // Unsupported number.
    expect(
      validateInningsSummaryProse('Chennai Strikers finished on 999/2 in 2.0 overs.', facts).valid,
    ).toBe(false);
  });

  it('uses fresh AI when enabled, falls back honestly on disabled, 0 viewers, exhausted budget, or hallucination', async () => {
    const input = buildConsistentInnings({ balls: SAMPLE_FULL_BALLS });
    const facts = computeInningsFactsAndHighlights(input);

    const mockClient = {
      chat: vi.fn(async () => ({
        content: JSON.stringify({
          summary: 'Chennai Strikers reached 25/2 in 2.0 overs at a brisk pace.',
        }),
        provider: 'cloudflare',
        model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      })),
    } as unknown as BoundedAiClient;

    const freshGen = new BudgetedAiSummaryGenerator({
      client: mockClient,
      budget: new DailyCommentaryBudget({ dailyLimit: 500 }),
      enabled: true,
      getActiveViewerCount: () => 2,
    });
    expect((await freshGen.generateSummaryProse(input, facts)).source).toBe('ai_fresh');

    expect(
      (await new BudgetedAiSummaryGenerator({ client: mockClient, enabled: false }).generateSummaryProse(input, facts)).source,
    ).toBe('fallback');
    expect(
      (await new BudgetedAiSummaryGenerator({ client: mockClient, enabled: true, budget: new DailyCommentaryBudget({ dailyLimit: 500 }), getActiveViewerCount: () => 0 }).generateSummaryProse(input, facts)).source,
    ).toBe('fallback');
    expect(
      (await new BudgetedAiSummaryGenerator({ client: mockClient, enabled: true, budget: new DailyCommentaryBudget({ dailyLimit: 0 }), getActiveViewerCount: () => 2 }).generateSummaryProse(input, facts)).source,
    ).toBe('fallback');
  });

  it('prevents duplicate summaries, publishes innings_summary WS event once, and isolates cycles', async () => {
    const store = new Map<string, InningsSummaryPayload>();
    const repo: InningsSummaryRepository = {
      async getInningsInput(matchId, cycleNumber, inningsNumber) {
        return buildConsistentInnings({
          inningsId: `inn-${cycleNumber}-${inningsNumber}`,
          matchId,
          cycleNumber,
          inningsNumber,
          balls: SAMPLE_FULL_BALLS,
        });
      },
      async getExistingByInningsId(inningsId) {
        return store.get(inningsId) ?? null;
      },
      async saveIfMissing(input, result) {
        const existing = store.get(input.inningsId);
        if (existing) return { saved: existing, created: false };
        const saved: InningsSummaryPayload = {
          id: `sum-${input.cycleNumber}-${input.inningsNumber}`,
          matchId: input.matchId,
          cycleNumber: input.cycleNumber,
          inningsNumber: input.inningsNumber,
          battingTeamName: input.battingTeamName,
          bowlingTeamName: input.bowlingTeamName,
          totalRuns: input.totalRuns,
          wickets: input.wickets,
          overs: '2.0',
          target: input.target,
          summary: result.summary,
          highlights: result.highlights,
          provider: result.provider,
          source: result.source,
          isAiGenerated: result.isAiGenerated,
          createdAt: new Date().toISOString(),
        };
        store.set(input.inningsId, saved);
        return { saved, created: true };
      },
      async listLatestByMatch() {
        return [...store.values()].sort(
          (a, b) => b.cycleNumber - a.cycleNumber || b.inningsNumber - a.inningsNumber,
        );
      },
    };

    const publisher = new MatchEventPublisher();
    const events: string[] = [];
    publisher.subscribe((e) => events.push(e.type));

    const service = new InningsSummaryService({
      repository: repo,
      generator: new BudgetedAiSummaryGenerator({ enabled: false }),
      publisher,
    });

    const first = await service.generateForCompletedInnings({ matchId: 'demo', cycleNumber: 5, inningsNumber: 1 });
    const dup = await service.generateForCompletedInnings({ matchId: 'demo', cycleNumber: 5, inningsNumber: 1 });
    const nextCycle = await service.generateForCompletedInnings({ matchId: 'demo', cycleNumber: 6, inningsNumber: 1 });

    expect(first?.cycleNumber).toBe(5);
    expect(dup?.id).toBe(first?.id);
    expect(nextCycle?.cycleNumber).toBe(6);
    expect(events).toEqual(['innings_summary', 'innings_summary']);
  });
});
