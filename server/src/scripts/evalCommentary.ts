import { env } from '../config/env';
import { BoundedAiClient } from '../services/ai/ai.client';
import { OllamaChatProvider } from '../services/ai/ollama.provider';
import {
  OllamaCommentaryGenerator,
  type CommentaryFactContext,
} from '../services/commentary.service';

function makeCase(seq: number, overrides: Partial<CommentaryFactContext>): CommentaryFactContext {
  return {
    ballId: `eval-${seq}`,
    matchId: 'demo',
    cycleNumber: 1,
    innings: 1,
    seq,
    overNumber: Math.floor((seq - 1) / 6),
    ballNumber: ((seq - 1) % 6) + 1,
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
    scoreRunsAfter: 10 + seq * 2,
    scoreWicketsAfter: 1,
    scoreLegalBallsAfter: seq,
    target: null,
    isOverComplete: seq % 6 === 0,
    isInningsEnd: false,
    isMatchEnd: false,
    disallowedPlayerNames: ['Vikram Patel', 'Suresh Iyer', 'Deepak Kumar'],
    ...overrides,
  };
}

const EVAL_DELIVERIES: Array<{ label: string; ctx: CommentaryFactContext }> = [
  { label: 'dot', ctx: makeCase(1, { batterRuns: 0, totalRuns: 0, scoreRunsAfter: 0, scoreWicketsAfter: 0 }) },
  { label: 'dot', ctx: makeCase(2, { batterRuns: 0, totalRuns: 0, scoreRunsAfter: 0, scoreWicketsAfter: 0 }) },
  { label: 'single', ctx: makeCase(3, { batterRuns: 1, totalRuns: 1, scoreRunsAfter: 1, scoreWicketsAfter: 0 }) },
  { label: 'double', ctx: makeCase(4, { batterRuns: 2, totalRuns: 2, scoreRunsAfter: 3, scoreWicketsAfter: 0 }) },
  { label: 'triple', ctx: makeCase(5, { batterRuns: 3, totalRuns: 3, scoreRunsAfter: 6, scoreWicketsAfter: 0 }) },
  { label: 'four_over_end', ctx: makeCase(6, { batterRuns: 4, totalRuns: 4, scoreRunsAfter: 10, scoreWicketsAfter: 0, isOverComplete: true }) },
  { label: 'six', ctx: makeCase(7, { batterRuns: 6, totalRuns: 6, scoreRunsAfter: 16, scoreWicketsAfter: 0 }) },
  { label: 'bowled_wicket', ctx: makeCase(8, { isWicket: true, wicketType: 'BOWLED', dismissedPlayerName: 'Arjun Nair', scoreRunsAfter: 16, scoreWicketsAfter: 1 }) },
  { label: 'caught_wicket', ctx: makeCase(9, { isWicket: true, wicketType: 'CAUGHT', dismissedPlayerName: 'Karthik Rao', scoreRunsAfter: 16, scoreWicketsAfter: 2 }) },
  { label: 'lbw_wicket', ctx: makeCase(10, { isWicket: true, wicketType: 'LBW', dismissedPlayerName: 'Arjun Nair', scoreRunsAfter: 16, scoreWicketsAfter: 3 }) },
  { label: 'run_out', ctx: makeCase(11, { isWicket: true, wicketType: 'RUN_OUT', dismissedPlayerName: 'Karthik Rao', scoreRunsAfter: 17, scoreWicketsAfter: 4, batterRuns: 1, totalRuns: 1 }) },
  { label: 'stumped', ctx: makeCase(12, { isWicket: true, wicketType: 'STUMPED', dismissedPlayerName: 'Arjun Nair', scoreRunsAfter: 17, scoreWicketsAfter: 5, isOverComplete: true }) },
  { label: 'wide', ctx: makeCase(13, { extraType: 'WIDE', extraRuns: 1, totalRuns: 1, isLegal: false, scoreRunsAfter: 18, scoreWicketsAfter: 5, scoreLegalBallsAfter: 12 }) },
  { label: 'no_ball', ctx: makeCase(14, { extraType: 'NO_BALL', extraRuns: 1, totalRuns: 1, isLegal: false, scoreRunsAfter: 19, scoreWicketsAfter: 5, scoreLegalBallsAfter: 12 }) },
  { label: 'no_ball_four', ctx: makeCase(15, { extraType: 'NO_BALL', extraRuns: 1, batterRuns: 4, totalRuns: 5, isLegal: false, scoreRunsAfter: 24, scoreWicketsAfter: 5, scoreLegalBallsAfter: 12 }) },
  { label: 'bye', ctx: makeCase(16, { extraType: 'BYE', extraRuns: 1, totalRuns: 1, scoreRunsAfter: 25, scoreWicketsAfter: 5 }) },
  { label: 'leg_bye', ctx: makeCase(17, { extraType: 'LEG_BYE', extraRuns: 2, totalRuns: 2, scoreRunsAfter: 27, scoreWicketsAfter: 5 }) },
  { label: 'dot', ctx: makeCase(18, { batterRuns: 0, totalRuns: 0, scoreRunsAfter: 27, scoreWicketsAfter: 5, isOverComplete: true }) },
  { label: 'single', ctx: makeCase(19, { batterRuns: 1, totalRuns: 1, scoreRunsAfter: 28, scoreWicketsAfter: 5 }) },
  { label: 'four', ctx: makeCase(20, { batterRuns: 4, totalRuns: 4, scoreRunsAfter: 32, scoreWicketsAfter: 5 }) },
  { label: 'six', ctx: makeCase(21, { batterRuns: 6, totalRuns: 6, scoreRunsAfter: 38, scoreWicketsAfter: 5 }) },
  { label: 'double', ctx: makeCase(22, { batterRuns: 2, totalRuns: 2, scoreRunsAfter: 40, scoreWicketsAfter: 5 }) },
  { label: 'dot', ctx: makeCase(23, { batterRuns: 0, totalRuns: 0, scoreRunsAfter: 40, scoreWicketsAfter: 5 }) },
  { label: 'wide_over', ctx: makeCase(24, { extraType: 'WIDE', extraRuns: 1, totalRuns: 1, isLegal: false, scoreRunsAfter: 41, scoreWicketsAfter: 5, isOverComplete: false }) },
  { label: 'single', ctx: makeCase(25, { batterRuns: 1, totalRuns: 1, scoreRunsAfter: 42, scoreWicketsAfter: 5 }) },
  { label: 'four', ctx: makeCase(26, { batterRuns: 4, totalRuns: 4, scoreRunsAfter: 46, scoreWicketsAfter: 5 }) },
  { label: 'six', ctx: makeCase(27, { batterRuns: 6, totalRuns: 6, scoreRunsAfter: 52, scoreWicketsAfter: 5 }) },
  { label: 'dot', ctx: makeCase(28, { batterRuns: 0, totalRuns: 0, scoreRunsAfter: 52, scoreWicketsAfter: 5 }) },
  { label: 'innings_end_wicket', ctx: makeCase(29, { isWicket: true, wicketType: 'BOWLED', dismissedPlayerName: 'Arjun Nair', scoreRunsAfter: 162, scoreWicketsAfter: 10, scoreLegalBallsAfter: 112, overNumber: 18, ballNumber: 4, isInningsEnd: true }) },
  { label: 'chase_single', ctx: makeCase(30, { innings: 2, target: 163, batterRuns: 1, totalRuns: 1, scoreRunsAfter: 140, scoreWicketsAfter: 4, scoreLegalBallsAfter: 102, overNumber: 16, ballNumber: 6, isOverComplete: true }) },
  { label: 'chase_four', ctx: makeCase(31, { innings: 2, target: 163, batterRuns: 4, totalRuns: 4, scoreRunsAfter: 158, scoreWicketsAfter: 4, scoreLegalBallsAfter: 110, overNumber: 18, ballNumber: 2 }) },
  { label: 'match_winning_six', ctx: makeCase(32, { innings: 2, target: 163, batterRuns: 6, totalRuns: 6, scoreRunsAfter: 164, scoreWicketsAfter: 4, scoreLegalBallsAfter: 111, overNumber: 18, ballNumber: 3, isInningsEnd: true, isMatchEnd: true }) },
  // Phase 9A.1 adversarial ordinal-over / ball-number / runs-vs-wickets cases
  { label: 'adv_9_6_over_10', ctx: makeCase(33, { overNumber: 9, ballNumber: 6, scoreLegalBallsAfter: 60, scoreRunsAfter: 98, scoreWicketsAfter: 4, batterRuns: 1, totalRuns: 1, isOverComplete: true }) },
  { label: 'adv_12_1_over_13', ctx: makeCase(34, { overNumber: 12, ballNumber: 1, scoreLegalBallsAfter: 73, scoreRunsAfter: 118, scoreWicketsAfter: 4, batterRuns: 1, totalRuns: 1 }) },
  { label: 'adv_0_5_runs_8_wkt_0', ctx: makeCase(35, { innings: 2, target: 204, overNumber: 0, ballNumber: 5, scoreLegalBallsAfter: 5, scoreRunsAfter: 8, scoreWicketsAfter: 0, batterRuns: 0, totalRuns: 0 }) },
  { label: 'adv_16_2_four', ctx: makeCase(36, { innings: 2, target: 204, overNumber: 16, ballNumber: 2, scoreLegalBallsAfter: 98, scoreRunsAfter: 164, scoreWicketsAfter: 8, batterRuns: 4, totalRuns: 4 }) },
  { label: 'adv_16_4_single', ctx: makeCase(37, { innings: 2, target: 204, overNumber: 16, ballNumber: 4, scoreLegalBallsAfter: 100, scoreRunsAfter: 165, scoreWicketsAfter: 8, batterRuns: 1, totalRuns: 1 }) },
  { label: 'adv_16_5_caught_nonstriker', ctx: makeCase(38, { innings: 2, target: 204, overNumber: 16, ballNumber: 5, scoreLegalBallsAfter: 101, scoreRunsAfter: 165, scoreWicketsAfter: 9, isWicket: true, wicketType: 'CAUGHT', dismissedPlayerName: 'Karthik Rao' }) },
  { label: 'adv_16_6_noball', ctx: makeCase(39, { innings: 2, target: 204, overNumber: 16, ballNumber: 6, scoreLegalBallsAfter: 101, scoreRunsAfter: 166, scoreWicketsAfter: 9, extraType: 'NO_BALL', extraRuns: 1, totalRuns: 1, isLegal: false }) },
  { label: 'adv_17_2_six', ctx: makeCase(40, { innings: 2, target: 204, overNumber: 17, ballNumber: 2, scoreLegalBallsAfter: 104, scoreRunsAfter: 174, scoreWicketsAfter: 9, batterRuns: 6, totalRuns: 6 }) },
  { label: 'adv_17_3_runout_allout', ctx: makeCase(41, { innings: 2, target: 204, overNumber: 17, ballNumber: 3, scoreLegalBallsAfter: 105, scoreRunsAfter: 174, scoreWicketsAfter: 10, isWicket: true, wicketType: 'RUN_OUT', dismissedPlayerName: 'Karthik Rao', isInningsEnd: true, isMatchEnd: true }) },
  { label: 'adv_18_6_dot', ctx: makeCase(42, { overNumber: 18, ballNumber: 6, scoreLegalBallsAfter: 114, scoreRunsAfter: 191, scoreWicketsAfter: 4, batterRuns: 0, totalRuns: 0, isOverComplete: true }) },
];

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function run(): Promise<void> {
  const provider = new OllamaChatProvider({
    baseUrl: process.env.OLLAMA_BASE_URL ?? env.ollamaBaseUrl,
    model: process.env.OLLAMA_MODEL ?? env.ollamaModel,
  });
  const client = new BoundedAiClient(provider, {
    maxConcurrent: 1,
    maxQueueSize: 0,
    defaultTimeoutMs: env.aiCommentaryTimeoutMs,
  });
  const generator = new OllamaCommentaryGenerator(client, {
    timeoutMs: env.aiCommentaryTimeoutMs,
    maxRetries: 1,
  });

  console.log(`[eval-commentary] Model: ${env.ollamaModel}, cases: ${EVAL_DELIVERIES.length} (ZERO DB writes)\n`);

  let validAi = 0;
  let rejectedFallback = 0;
  let timeouts = 0;
  let unsupportedFacts = 0;
  let wrongNumbers = 0;
  const latencies: number[] = [];
  const examples: Array<{ label: string; isAi: boolean; text: string; reason?: string }> = [];

  for (let i = 0; i < EVAL_DELIVERIES.length; i += 1) {
    const tc = EVAL_DELIVERIES[i];
    const start = Date.now();
    const res = await generator.generate(tc.ctx);
    const ms = Date.now() - start;
    latencies.push(ms);

    if (res.isAiGenerated) {
      validAi += 1;
    } else {
      rejectedFallback += 1;
      const reason = res.validationFailure ?? '';
      if (reason.includes('TIMEOUT')) timeouts += 1;
      if (reason.includes('unsupported detail') || reason.includes('uninvolved player')) unsupportedFacts += 1;
      if (reason.includes('unsupported number')) wrongNumbers += 1;
    }

    if (i < 6 || tc.label.includes('wicket') || tc.label === 'wide' || tc.label === 'match_winning_six' || !res.isAiGenerated) {
      examples.push({
        label: tc.label,
        isAi: res.isAiGenerated,
        text: res.content,
        reason: res.validationFailure,
      });
    }

    console.log(
      `[${String(i + 1).padStart(2, '0')}/${EVAL_DELIVERIES.length}] ${res.isAiGenerated ? 'AI  ' : 'FALL'} ${String(ms).padStart(5)}ms (${tc.label})${res.validationFailure ? ` [${res.validationFailure}]` : ''}`,
    );
  }

  const sorted = [...latencies].sort((a, b) => a - b);
  const avg = sorted.reduce((s, n) => s + n, 0) / Math.max(1, sorted.length);

  console.log('\n=== REAL AI COMMENTARY EVALUATION SUMMARY ===');
  console.log(`Total deliveries:      ${EVAL_DELIVERIES.length}`);
  console.log(`Valid AI outputs:      ${validAi} (${((validAi / EVAL_DELIVERIES.length) * 100).toFixed(1)}%)`);
  console.log(`Rejected / fallback:   ${rejectedFallback}`);
  console.log(`Unsupported facts:     ${unsupportedFacts}`);
  console.log(`Incorrect statistics:  ${wrongNumbers}`);
  console.log(`Timeouts:              ${timeouts}`);
  console.log(`Avg latency:           ${avg.toFixed(1)}ms`);
  console.log(`Median latency:        ${percentile(sorted, 50)}ms`);
  console.log(`P95 latency:           ${percentile(sorted, 95)}ms`);
  console.log(`Max latency:           ${sorted[sorted.length - 1] ?? 0}ms`);

  console.log('\n--- Representative Examples ---');
  for (const ex of examples.slice(0, 12)) {
    console.log(`[${ex.isAi ? 'AI' : 'FALLBACK'}] (${ex.label}) ${ex.text}${ex.reason ? ` [reason: ${ex.reason}]` : ''}`);
  }
}

run().catch((err: unknown) => {
  console.error('[eval-commentary] FAILED:', err instanceof Error ? err.message : 'Unknown error');
  process.exitCode = 1;
});
