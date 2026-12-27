import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  classifyCommentarySource,
  FALLBACK_PROVIDER,
  HybridCommentaryGenerator,
  isAiProviderName,
  isSignificantDelivery,
  TemplateCommentaryGenerator,
  type CommentaryFactContext,
  type CommentaryGenerator,
} from '../src/services/commentary.service';
import {
  DailyCommentaryBudget,
  estimateCloudflareNeurons,
} from '../src/services/commentary/dailyBudget';
import {
  COMMENTARY_OUTCOME_KEYS,
  commentaryTemplateBankSchema,
  renderFromTemplateBank,
  resolveOutcomeKey,
  toOrdinalLabel,
  validateCommentaryTemplate,
  type CommentaryOutcomeKey,
} from '../src/services/commentary/templateBank';
import { GENERATED_TEMPLATE_BANK } from '../src/services/commentary/templateBank.generated';

function makeCtx(overrides: Partial<CommentaryFactContext> = {}): CommentaryFactContext {
  return {
    ballId: 'ball-101',
    matchId: 'demo',
    cycleNumber: 2,
    innings: 1,
    seq: 42,
    overNumber: 6,
    ballNumber: 4,
    strikerName: 'Arjun Nair',
    nonStrikerName: 'Karthik Rao',
    bowlerName: 'Rohan Sharma',
    dismissedPlayerName: null,
    battingTeamName: 'Chennai Strikers',
    bowlingTeamName: 'Mumbai Titans',
    batterRuns: 0,
    extraRuns: 0,
    extraType: 'NONE',
    totalRuns: 0,
    isLegal: true,
    isWicket: false,
    isFreeHit: false,
    wicketType: null,
    scoreRunsAfter: 54,
    scoreWicketsAfter: 2,
    scoreLegalBallsAfter: 40,
    target: null,
    isOverComplete: false,
    isInningsEnd: false,
    isMatchEnd: false,
    disallowedPlayerNames: ['Vikram Patel', 'Suresh Iyer'],
    ...overrides,
  };
}

describe('Phase 10F.2 — Curated Template Bank & Exhaustive Rendering', () => {
  it('validates every template in the curated bank with honest provenance and full outcome coverage', () => {
    const parsed = commentaryTemplateBankSchema.parse(GENERATED_TEMPLATE_BANK);
    expect(parsed.generationMethod).toBe('llm-generated-and-edited');
    expect(parsed.model).toBe('qwen3:1.7b');
    expect(parsed.version).toBe('2.0.0');

    let totalTemplates = 0;
    for (const key of COMMENTARY_OUTCOME_KEYS) {
      const list = parsed.templates[key];
      expect(list, `Missing templates for outcome key: ${key}`).toBeDefined();
      expect(list.length, `Expected at least 1 template for ${key}`).toBeGreaterThan(0);
      totalTemplates += list.length;

      for (const tpl of list) {
        const check = validateCommentaryTemplate(tpl, key);
        expect(check, `Template failed validation for ${key}: "${tpl}"`).toEqual({ valid: true });
      }
    }
    expect(totalTemplates).toBeGreaterThanOrEqual(70);
  });

  it('exhaustively renders EVERY accepted template across multiple synthetic fixtures', () => {
    const fixtureProfiles = [
      {
        strikerName: 'Arjun Nair',
        nonStrikerName: 'Karthik Rao',
        bowlerName: 'Rohan Sharma',
        battingTeamName: 'Chennai Strikers',
        bowlingTeamName: 'Mumbai Titans',
        innings: 1,
        overNumber: 0,
        ballNumber: 1,
        scoreRunsAfter: 4,
        scoreWicketsAfter: 0,
      },
      {
        strikerName: 'Dev Mehta',
        nonStrikerName: 'Kabir Verma',
        bowlerName: 'Nikhil Das',
        battingTeamName: 'Mumbai Titans',
        bowlingTeamName: 'Chennai Strikers',
        innings: 2,
        overNumber: 18,
        ballNumber: 5,
        scoreRunsAfter: 162,
        scoreWicketsAfter: 6,
      },
    ];

    const baseByOutcome: Record<CommentaryOutcomeKey, Partial<CommentaryFactContext>> = {
      dot: { batterRuns: 0, totalRuns: 0 },
      single: { batterRuns: 1, totalRuns: 1 },
      double: { batterRuns: 2, totalRuns: 2 },
      triple: { batterRuns: 3, totalRuns: 3 },
      four: { batterRuns: 4, totalRuns: 4 },
      six: { batterRuns: 6, totalRuns: 6 },
      wide: { extraType: 'WIDE', extraRuns: 1, totalRuns: 1, isLegal: false },
      no_ball: { extraType: 'NO_BALL', extraRuns: 1, totalRuns: 1, isLegal: false },
      no_ball_runs: {
        extraType: 'NO_BALL',
        extraRuns: 1,
        batterRuns: 4,
        totalRuns: 5,
        isLegal: false,
      },
      bye: { extraType: 'BYE', extraRuns: 2, totalRuns: 2 },
      leg_bye: { extraType: 'LEG_BYE', extraRuns: 1, totalRuns: 1 },
      wicket_bowled: { isWicket: true, wicketType: 'BOWLED' },
      wicket_caught: { isWicket: true, wicketType: 'CAUGHT' },
      wicket_lbw: { isWicket: true, wicketType: 'LBW' },
      wicket_run_out: { isWicket: true, wicketType: 'RUN_OUT' },
      wicket_stumped: { isWicket: true, wicketType: 'STUMPED' },
      wicket_hit_wicket: { isWicket: true, wicketType: 'HIT_WICKET' },
      wicket_generic: { isWicket: true, wicketType: null },
      over_end_suffix: { batterRuns: 1, totalRuns: 1, ballNumber: 6, isOverComplete: true },
      innings_end_suffix: { batterRuns: 0, totalRuns: 0, ballNumber: 6, isOverComplete: true, isInningsEnd: true },
      match_end_suffix: { batterRuns: 4, totalRuns: 4, innings: 2, isInningsEnd: true, isMatchEnd: true },
    };

    for (const profile of fixtureProfiles) {
      for (const key of COMMENTARY_OUTCOME_KEYS) {
        if (key.endsWith('_suffix')) continue;
        const list = GENERATED_TEMPLATE_BANK.templates[key];
        for (let i = 0; i < list.length; i += 1) {
          const isRunOut = key === 'wicket_run_out';
          const ctx = makeCtx({
            ...profile,
            ...baseByOutcome[key],
            dismissedPlayerName: key.startsWith('wicket_')
              ? isRunOut
                ? profile.nonStrikerName
                : profile.strikerName
              : null,
          });
          expect(resolveOutcomeKey(ctx)).toBe(key);

          const rendered = renderFromTemplateBank(ctx, GENERATED_TEMPLATE_BANK, i);
          expect(rendered).not.toBeNull();
          expect(rendered!.source).toBe('ai_template');
          expect(rendered!.isAiGenerated).toBe(false);
          expect(rendered!.provider).toBe(
            `llm-template-edited:${GENERATED_TEMPLATE_BANK.model}:v${GENERATED_TEMPLATE_BANK.version}`,
          );
          expect(rendered!.content).not.toMatch(/\{[a-zA-Z0-9_]+\}/);

          // Non-over-end deliveries must never claim over completion.
          expect(rendered!.content.toLowerCase()).not.toContain('end of over');
          expect(rendered!.content.toLowerCase()).not.toContain('over is complete');

          // Wicket outcomes must name the exact dismissed player (never wrong victim on run-out).
          if (key.startsWith('wicket_')) {
            expect(rendered!.content).toContain(ctx.dismissedPlayerName!);
          }
          if (isRunOut) {
            expect(rendered!.content).not.toContain(ctx.bowlerName);
          }
          if (key === 'bye' || key === 'leg_bye') {
            expect(rendered!.content).not.toContain(ctx.strikerName);
          }

          // No duplicated score text when score appears.
          const scoreToken = `${ctx.scoreRunsAfter}/${ctx.scoreWicketsAfter}`;
          const matches = rendered!.content.match(new RegExp(scoreToken, 'g'));
          expect(matches?.length ?? 0).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('rejects all Phase 10F.1 semantic regression defects', () => {
    // 1. Dot ball claiming a single.
    expect(
      validateCommentaryTemplate(
        'The {bowler} bowled a dot ball, {striker} scored a single.',
        'dot',
      ).valid,
    ).toBe(false);
    // 2. Wide claiming a dismissal.
    expect(
      validateCommentaryTemplate(
        'The wide ball from {bowler} led to {striker} being out for {runs}.',
        'wide',
      ).valid,
    ).toBe(false);
    // 3. Bye claiming a dismissal.
    expect(
      validateCommentaryTemplate(
        'A {bowler} conceded {extras}, with {striker} dismissing the {bowler}.',
        'bye',
      ).valid,
    ).toBe(false);
    // 4. Incorrect LBW wording.
    expect(
      validateCommentaryTemplate(
        '{dismissed} was dismissed on leg before mauling off {bowler}.',
        'wicket_lbw',
      ).valid,
    ).toBe(false);
    // 5. Wrong/missing dismissed player on run-out & incorrect bowler credit.
    expect(
      validateCommentaryTemplate('{striker} was run out by {bowler}.', 'wicket_run_out').valid,
    ).toBe(false);
    expect(
      validateCommentaryTemplate('OUT! {dismissed} run out by {bowler}.', 'wicket_run_out').valid,
    ).toBe(false);
    // 6. Incorrect bowler caught attribution.
    expect(
      validateCommentaryTemplate('{bowler} caught {dismissed}.', 'wicket_caught').valid,
    ).toBe(false);
    // 7. Incorrect stumping attribution.
    expect(
      validateCommentaryTemplate('{dismissed} was stumped by {bowler}.', 'wicket_stumped').valid,
    ).toBe(false);
    // 8. False over completion on regular delivery.
    expect(
      validateCommentaryTemplate(
        '{striker} scores a single and advances to the next over off {bowler}.',
        'single',
      ).valid,
    ).toBe(false);
    // 9. Unsupported innings-end assuming a wicket.
    expect(
      validateCommentaryTemplate(
        '{battingTeam} finished on {score} with {bowler} taking the wicket.',
        'innings_end_suffix',
      ).valid,
    ).toBe(false);
    // 10. Unsupported placeholders, hardcoded digits, boundary on four.
    expect(validateCommentaryTemplate('{striker} hits {unknownSlot}.', 'single').valid).toBe(false);
    expect(validateCommentaryTemplate('{striker} scores 4 off {bowler}.', 'four').valid).toBe(false);
    expect(validateCommentaryTemplate('{striker} sends it to the boundary.', 'four').valid).toBe(false);
    // 11. Safe ordinal labels (never 0th/11st/12nd/13rd).
    expect(toOrdinalLabel(0)).toBe('1st');
    expect(toOrdinalLabel(1)).toBe('1st');
    expect(toOrdinalLabel(2)).toBe('2nd');
    expect(toOrdinalLabel(3)).toBe('3rd');
    expect(toOrdinalLabel(11)).toBe('11th');
    expect(toOrdinalLabel(12)).toBe('12th');
    expect(toOrdinalLabel(13)).toBe('13th');
    expect(toOrdinalLabel(21)).toBe('21st');
    expect(toOrdinalLabel(22)).toBe('22nd');
    expect(toOrdinalLabel(23)).toBe('23rd');
  });

  it('handles simultaneous wicket + wide extra accurately and is replay-stable', () => {
    const ctx = makeCtx({
      isWicket: true,
      wicketType: 'STUMPED',
      extraType: 'WIDE',
      extraRuns: 1,
      totalRuns: 1,
      isLegal: false,
      dismissedPlayerName: 'Arjun Nair',
    });
    const first = renderFromTemplateBank(ctx, GENERATED_TEMPLATE_BANK);
    const second = renderFromTemplateBank(ctx, GENERATED_TEMPLATE_BANK);
    expect(first).toEqual(second);
    expect(first!.content).toContain('Arjun Nair');
    expect(first!.content).toContain('1 wide extra added');
  });
});

describe('Phase 10F.2 — DailyCommentaryBudget', () => {
  it('supports atomic reservation, reconcile, release, UTC rollover, persistence, and 429 backoff', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-budget-'));
    const statePath = path.join(tmpDir, 'budget.json');
    let now = new Date('2026-12-27T10:00:00.000Z');

    try {
      const budget = new DailyCommentaryBudget({
        dailyLimit: 100,
        statePath,
        nowFn: () => now,
      });

      const r1 = budget.tryReserve(60);
      expect(r1.allowed).toBe(true);
      expect(budget.getRemainingNeurons()).toBe(40);

      const r2 = budget.tryReserve(50);
      expect(r2.allowed).toBe(false);
      expect(r2.reason).toBe('budget_exhausted');

      r1.reconcile(25);
      expect(budget.getUsedNeurons()).toBe(25);
      expect(budget.getRemainingNeurons()).toBe(75);

      r1.release();
      expect(budget.getUsedNeurons()).toBe(25);

      const r3 = budget.tryReserve(30);
      expect(r3.allowed).toBe(true);
      r3.release();
      expect(budget.getUsedNeurons()).toBe(25);

      const reloaded = new DailyCommentaryBudget({
        dailyLimit: 100,
        statePath,
        nowFn: () => now,
      });
      expect(reloaded.getUsedNeurons()).toBe(25);

      reloaded.recordRateLimitBackoff(60_000);
      const duringBackoff = reloaded.tryReserve(1);
      expect(duringBackoff.allowed).toBe(false);
      expect(duringBackoff.reason).toBe('backoff_active');

      now = new Date('2026-12-28T00:00:05.000Z');
      expect(reloaded.getUsedNeurons()).toBe(0);
      expect(reloaded.tryReserve(10).allowed).toBe(true);

      expect(
        estimateCloudflareNeurons('@cf/meta/llama-3.3-70b-instruct-fp8-fast', 500, 50),
      ).toBeGreaterThan(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('fails closed when the budget state file cannot be parsed', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-budget-bad-'));
    const statePath = path.join(tmpDir, 'corrupt.json');
    fs.writeFileSync(statePath, '{not-valid-json', 'utf8');
    try {
      const budget = new DailyCommentaryBudget({ dailyLimit: 500, statePath });
      const res = budget.tryReserve(10);
      expect(res.allowed).toBe(false);
      expect(res.reason).toBe('state_unavailable');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Phase 10F.2 — HybridCommentaryGenerator & Honest Provenance', () => {
  it('classifies commentary source and isAiProviderName honestly', () => {
    expect(classifyCommentarySource('ollama:qwen3:1.7b')).toBe('ai_fresh');
    expect(classifyCommentarySource('cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast')).toBe('ai_fresh');
    expect(classifyCommentarySource('llm-template:qwen3:1.7b:v1.0.0')).toBe('ai_template');
    expect(classifyCommentarySource('llm-template-edited:qwen3:1.7b:v2.0.0')).toBe('ai_template');
    expect(classifyCommentarySource(FALLBACK_PROVIDER)).toBe('fallback');

    expect(isAiProviderName('ollama:qwen3:1.7b')).toBe(true);
    expect(isAiProviderName('llm-template:qwen3:1.7b:v1.0.0')).toBe(false);
    expect(isAiProviderName('llm-template-edited:qwen3:1.7b:v2.0.0')).toBe(false);
    expect(isAiProviderName(FALLBACK_PROVIDER)).toBe(false);
  });

  it('skips fresh AI when there are zero viewers or for routine deliveries, upgrades significant deliveries with viewers', async () => {
    const freshGenerate = vi.fn<CommentaryGenerator['generate']>(async () => ({
      content: 'FOUR! Arjun Nair adds four runs to the total off Rohan Sharma.',
      provider: 'cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      isAiGenerated: true,
    }));
    const freshGenerator: CommentaryGenerator = { enabled: true, generate: freshGenerate };
    const templateGenerator = new TemplateCommentaryGenerator(GENERATED_TEMPLATE_BANK);

    let viewers = 0;
    const budget = new DailyCommentaryBudget({ dailyLimit: 500 });
    const hybrid = new HybridCommentaryGenerator({
      freshGenerator,
      templateGenerator,
      budget,
      requireViewers: true,
      getActiveViewerCount: () => viewers,
    });

    const fourCtx = makeCtx({ batterRuns: 4, totalRuns: 4, scoreRunsAfter: 58 });
    const dotCtx = makeCtx({ batterRuns: 0, totalRuns: 0 });
    expect(isSignificantDelivery(fourCtx)).toBe(true);
    expect(isSignificantDelivery(dotCtx)).toBe(false);

    const noViewerResult = await hybrid.generate(fourCtx);
    expect(classifyCommentarySource(noViewerResult.provider)).toBe('ai_template');
    expect(noViewerResult.isAiGenerated).toBe(false);
    expect(freshGenerate).not.toHaveBeenCalled();

    viewers = 2;
    const routineResult = await hybrid.generate(dotCtx);
    expect(classifyCommentarySource(routineResult.provider)).toBe('ai_template');
    expect(routineResult.isAiGenerated).toBe(false);
    expect(freshGenerate).not.toHaveBeenCalled();

    const freshResult = await hybrid.generate(fourCtx);
    expect(classifyCommentarySource(freshResult.provider)).toBe('ai_fresh');
    expect(freshResult.isAiGenerated).toBe(true);
    expect(freshGenerate).toHaveBeenCalledTimes(1);

    freshGenerate.mockRejectedValueOnce(new Error('upstream timeout'));
    const failResult = await hybrid.generate(fourCtx);
    expect(classifyCommentarySource(failResult.provider)).toBe('ai_template');
    expect(failResult.isAiGenerated).toBe(false);

    const zeroBudgetHybrid = new HybridCommentaryGenerator({
      freshGenerator,
      templateGenerator,
      budget: new DailyCommentaryBudget({ dailyLimit: 0 }),
      requireViewers: false,
    });
    const exhaustedResult = await zeroBudgetHybrid.generate(fourCtx);
    expect(classifyCommentarySource(exhaustedResult.provider)).toBe('ai_template');
    expect(exhaustedResult.isAiGenerated).toBe(false);
  });
});
