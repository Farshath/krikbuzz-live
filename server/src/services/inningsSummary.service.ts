import { z } from 'zod';
import { getPrismaClient } from '../config/database';
import { env } from '../config/env';
import {
  matchEventPublisher,
  type InningsSummaryEvent,
  type InningsSummaryPayload,
  type InningsSummarySource,
  type MatchEventPublisher,
} from '../simulator/matchEvents';
import { formatOversFromLegalBalls } from '../utils/cricket';
import { createConfiguredAiClient, isAnyAiConfigured, type BoundedAiClient } from './ai/ai.client';
import { AiProviderError, type AiJsonSchema } from './ai/ai.types';
import { DurablePostgresAiBudget } from './ai/postgresBudget';
import { estimateCloudflareNeurons } from './commentary/dailyBudget';

export const SUMMARY_FALLBACK_PROVIDER = 'fallback';

export const INNINGS_SUMMARY_JSON_SCHEMA: AiJsonSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
  },
  required: ['summary'],
  additionalProperties: false,
};

export const aiSummaryOutputSchema = z
  .object({
    summary: z.string().trim().min(15).max(320),
  })
  .strict();

export interface InningsSummaryBallFact {
  overNumber: number;
  batterRuns: number;
  extraRuns: number;
  extraType: 'NONE' | 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  strikerName: string;
  bowlerName: string;
}

export interface InningsSummaryInput {
  inningsId: string;
  matchId: string;
  cycleNumber: number;
  inningsNumber: number;
  battingTeamName: string;
  bowlingTeamName: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  oversPerInnings: number;
  balls: InningsSummaryBallFact[];
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

const ALLOWED_CRICKET_PHRASES = new Set<string>([
  'first innings',
  'second innings',
  'run rate',
  'required rate',
  'required run',
  'power play',
  'total extras',
  'final over',
  'opening over',
  'death overs',
  'opening stand',
  'target score',
  'net run',
]);

/**
 * Strips optional enclosing Markdown JSON code fences (```json ... ``` or ``` ... ```)
 * ONLY when the entire response is a single fenced block. Does not strip arbitrary prose.
 */
export function stripOptionalJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function logSummaryDiagnostic(input: {
  provider: string;
  stage: 'budget_denied' | 'provider_error' | 'timeout' | 'parse_json' | 'parse_schema' | 'validate_grounding' | 'ok';
  outcome: 'success' | 'fallback';
  code: string;
  httpStatus?: number;
  elapsedMs: number;
}): void {
  const statusStr = input.httpStatus !== undefined ? String(input.httpStatus) : 'none';
  const line = `[ai:summary] outcome=${input.outcome} provider=${input.provider} stage=${input.stage} code=${input.code} httpStatus=${statusStr} elapsedMs=${input.elapsedMs}`;
  if (input.outcome === 'success') {
    console.log(line);
  } else {
    console.warn(line);
  }
}

export interface ComputedInningsSummaryFacts {
  overs: string;
  runRate: number;
  totalFours: number;
  totalSixes: number;
  totalExtras: number;
  losingMargin: number | null;
  targetShortfall: number | null;
  topBatterLabel: string;
  bestBowlerLabel: string;
  bestOverLabel: string;
  highlights: [string, string, string];
  deterministicSummary: string;
  allowedNumbers: Set<string>;
  battingTeamName: string;
  bowlingTeamName: string;
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  target: number | null;
  involvedPlayerNames: Set<string>;
}

/**
 * Computes 100% deterministic innings facts and exactly three distinct highlights
 * from authoritative stored balls and innings data. Handles ties, wicketless innings,
 * short innings, successful chases, all-out innings, extras, and illegal deliveries.
 */
export function computeInningsFactsAndHighlights(
  input: InningsSummaryInput,
): ComputedInningsSummaryFacts {
  const overs = formatOversFromLegalBalls(input.legalBalls);
  const runRate =
    input.legalBalls > 0
      ? Math.round(((input.totalRuns * 6) / input.legalBalls) * 100) / 100
      : 0;

  const batterStats = new Map<string, { runs: number; balls: number; fours: number; sixes: number }>();
  const bowlerStats = new Map<string, { wickets: number; runs: number; legalBalls: number }>();
  const overRuns = new Map<number, number>();
  let totalFours = 0;
  let totalSixes = 0;
  let totalExtras = 0;

  for (const ball of input.balls) {
    const bat = batterStats.get(ball.strikerName) ?? { runs: 0, balls: 0, fours: 0, sixes: 0 };
    bat.runs += ball.batterRuns;
    if (ball.extraType !== 'WIDE') bat.balls += 1;
    if (ball.batterRuns === 4) {
      bat.fours += 1;
      totalFours += 1;
    }
    if (ball.batterRuns === 6) {
      bat.sixes += 1;
      totalSixes += 1;
    }
    batterStats.set(ball.strikerName, bat);

    const bowl = bowlerStats.get(ball.bowlerName) ?? { wickets: 0, runs: 0, legalBalls: 0 };
    const bowlerConceded =
      ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE' ? 0 : ball.totalRuns;
    bowl.runs += bowlerConceded;
    if (ball.isLegal) bowl.legalBalls += 1;
    if (ball.isWicket && ball.wicketType !== 'RUN_OUT') bowl.wickets += 1;
    bowlerStats.set(ball.bowlerName, bowl);

    totalExtras += ball.extraRuns;
    overRuns.set(ball.overNumber, (overRuns.get(ball.overNumber) ?? 0) + ball.totalRuns);
  }

  // Highlight 1: Top batting performance (handles tied top scorers & singular/plural cleanly).
  let topBatterLabel = `${input.battingTeamName} totalled ${plural(input.totalRuns, 'run')}.`;
  const sortedBatters = [...batterStats.entries()].sort(
    (a, b) => b[1].runs - a[1].runs || a[1].balls - b[1].balls || a[0].localeCompare(b[0]),
  );
  if (sortedBatters.length > 0 && sortedBatters[0][1].runs > 0) {
    const maxRuns = sortedBatters[0][1].runs;
    const tied = sortedBatters.filter((b) => b[1].runs === maxRuns);
    if (tied.length > 1) {
      const names = tied.slice(0, 2).map(([name]) => name).join(' & ');
      topBatterLabel = `Joint top scorers: ${names} with ${plural(maxRuns, 'run')} each.`;
    } else {
      const [name, stat] = sortedBatters[0];
      topBatterLabel = `Top scorer: ${name} (${stat.runs} off ${plural(stat.balls, 'ball')}).`;
    }
  }

  // Highlight 2: Best bowling performance (handles wicketless or short innings).
  let bestBowlerLabel = `${input.bowlingTeamName} conceded ${plural(totalExtras, 'extra')} in the innings.`;
  const sortedBowlers = [...bowlerStats.entries()].sort(
    (a, b) =>
      b[1].wickets - a[1].wickets ||
      a[1].runs - b[1].runs ||
      b[1].legalBalls - a[1].legalBalls ||
      a[0].localeCompare(b[0]),
  );
  if (sortedBowlers.length > 0) {
    const [name, stat] = sortedBowlers[0];
    const bOvers = formatOversFromLegalBalls(stat.legalBalls);
    if (stat.wickets > 0) {
      bestBowlerLabel = `Best bowling: ${name} (${stat.wickets}/${stat.runs} in ${bOvers} ov).`;
    } else {
      bestBowlerLabel = `Most economical spell: ${name} (0/${stat.runs} in ${bOvers} ov).`;
    }
  }

  // Highlight 3: Most productive over (fallback to boundaries / extras so always 3 distinct).
  let bestOverLabel = `Boundaries hit: ${plural(totalFours, 'four')} and ${plural(totalSixes, 'six', 'sixes')} (extras: ${totalExtras}).`;
  const sortedOvers = [...overRuns.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  if (sortedOvers.length > 0 && sortedOvers[0][1] > 0) {
    const [overIdx, runs] = sortedOvers[0];
    bestOverLabel = `Highest-scoring over: Over ${overIdx + 1} (${plural(runs, 'run')}).`;
  }

  // Build concise, factual outcome summary with exact cricket margin vs target shortfall math.
  let losingMargin: number | null = null;
  let targetShortfall: number | null = null;
  let outcomeSentence = `${input.battingTeamName} finished on ${input.totalRuns}/${input.wickets} in ${overs} overs (RR ${runRate.toFixed(2)}).`;
  if (input.inningsNumber === 2 && input.target !== null) {
    if (input.totalRuns >= input.target) {
      const wicketsLeft = Math.max(0, 10 - input.wickets);
      outcomeSentence = `${input.battingTeamName} chased down ${input.target} to finish on ${input.totalRuns}/${input.wickets} in ${overs} overs (${plural(wicketsLeft, 'wicket')} remaining).`;
    } else if (input.totalRuns === input.target - 1) {
      outcomeSentence = `${input.battingTeamName} finished on ${input.totalRuns}/${input.wickets} in ${overs} overs, tying the match against ${input.bowlingTeamName}.`;
    } else {
      losingMargin = Math.max(0, input.target - 1 - input.totalRuns);
      targetShortfall = Math.max(0, input.target - input.totalRuns);
      outcomeSentence = `${input.battingTeamName} finished on ${input.totalRuns}/${input.wickets} in ${overs} overs, losing by ${plural(losingMargin, 'run')} (target ${input.target}).`;
    }
  } else if (input.wickets >= 10) {
    outcomeSentence = `${input.battingTeamName} were bowled out for ${input.totalRuns} in ${overs} overs (RR ${runRate.toFixed(2)}).`;
  }

  const allowedNumbers = new Set<string>([
    String(input.inningsNumber),
    String(input.totalRuns),
    String(input.wickets),
    overs,
    runRate.toFixed(2),
    String(totalFours),
    String(totalSixes),
    String(totalExtras),
    String(input.oversPerInnings),
  ]);
  if (input.target !== null) {
    allowedNumbers.add(String(input.target));
    if (losingMargin !== null) allowedNumbers.add(String(losingMargin));
    if (targetShortfall !== null) allowedNumbers.add(String(targetShortfall));
    allowedNumbers.add(String(Math.max(0, 10 - input.wickets)));
  }

  const involvedPlayerNames = new Set<string>([
    ...batterStats.keys(),
    ...bowlerStats.keys(),
  ]);

  return {
    overs,
    runRate,
    totalFours,
    totalSixes,
    totalExtras,
    losingMargin,
    targetShortfall,
    topBatterLabel,
    bestBowlerLabel,
    bestOverLabel,
    highlights: [topBatterLabel, bestBowlerLabel, bestOverLabel],
    deterministicSummary: outcomeSentence,
    allowedNumbers,
    battingTeamName: input.battingTeamName,
    bowlingTeamName: input.bowlingTeamName,
    inningsNumber: input.inningsNumber,
    totalRuns: input.totalRuns,
    wickets: input.wickets,
    target: input.target,
    involvedPlayerNames,
  };
}

/**
 * Validates AI-composed summary prose strictly against authoritative facts:
 * - Rejects markup, newlines, and invalid lengths.
 * - Rejects any numeric token not present in `allowedNumbers`.
 * - Rejects swapped `X/Y` score notation not matching `totalRuns/wickets`.
 * - Rejects contradictory match-result claims (`chased down`, `all out`, `bowled out`, `tied`).
 * - Rejects invented player names (any capitalized two-word name not matching teams or innings players).
 */
export function validateInningsSummaryProse(
  text: string,
  facts: ComputedInningsSummaryFacts,
): { valid: boolean; reason?: string } {
  const trimmed = text.trim();
  if (trimmed.length < 15 || trimmed.length > 320) {
    return { valid: false, reason: 'Summary length outside 15-320 characters' };
  }
  if (/[\r\n<>]/.test(trimmed)) {
    return { valid: false, reason: 'Summary contains invalid characters' };
  }

  // Exact team score token check when slash notation appears.
  const expectedScore = `${facts.totalRuns}/${facts.wickets}`;
  for (const m of trimmed.matchAll(/\b(\d+)\/(\d+)\b/g)) {
    if (m[0] !== expectedScore) {
      return { valid: false, reason: `Incorrect score notation: ${m[0]}` };
    }
  }

  // Allow only authoritative numbers.
  const numbersInText = trimmed.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const num of numbersInText) {
    if (!facts.allowedNumbers.has(num)) {
      return { valid: false, reason: `Unsupported number in summary: ${num}` };
    }
  }

  // Prevent contradictory outcome claims.
  const lower = trimmed.toLowerCase();
  const isSuccessfulChase =
    facts.inningsNumber === 2 && facts.target !== null && facts.totalRuns >= facts.target;
  const isTie =
    facts.inningsNumber === 2 && facts.target !== null && facts.totalRuns === facts.target - 1;
  if (/\b(chased down|won by)\b/.test(lower) && !isSuccessfulChase) {
    return { valid: false, reason: 'Claims successful chase when innings did not chase target' };
  }
  if (/\b(bowled out|all out)\b/.test(lower) && facts.wickets < 10) {
    return { valid: false, reason: 'Claims all out when fewer than 10 wickets fell' };
  }
  if (/\b(tying the match|match tied|tied the match)\b/.test(lower) && !isTie) {
    return { valid: false, reason: 'Claims match tie when score is not tied' };
  }

  // Semantic check: never allow swapping losing margin vs target shortfall.
  if (facts.losingMargin !== null && facts.targetShortfall !== null) {
    const loseMatch = trimmed.match(/\blosing by\s+(\d+)\s+runs?\b/i);
    if (loseMatch && Number(loseMatch[1]) !== facts.losingMargin) {
      return { valid: false, reason: 'LOSE_MARGIN_MISMATCH' };
    }
    const shortOfTargetMatch = trimmed.match(/\b(\d+)\s+runs?\s+short\s+of\s+(?:the\s+target\s+)?(\d+)\b/i);
    if (shortOfTargetMatch) {
      const claimedShortfall = Number(shortOfTargetMatch[1]);
      const claimedRef = Number(shortOfTargetMatch[2]);
      if (facts.target !== null && claimedRef === facts.target && claimedShortfall !== facts.targetShortfall) {
        return { valid: false, reason: 'TARGET_SHORTFALL_MISMATCH' };
      }
    }
  }

  // Reject uninvolved capitalized two-word names (e.g. invented players),
  // while permitting common capitalized cricket terminology.
  const allowedEntities = new Set<string>([
    facts.battingTeamName.toLowerCase(),
    facts.bowlingTeamName.toLowerCase(),
    ...[...facts.involvedPlayerNames].map((n) => n.toLowerCase()),
  ]);
  for (const match of trimmed.matchAll(/\b([A-Z][a-z]+ [A-Z][a-z]+)\b/g)) {
    const candidate = match[1].toLowerCase();
    if (!allowedEntities.has(candidate) && !ALLOWED_CRICKET_PHRASES.has(candidate)) {
      return { valid: false, reason: 'UNVERIFIED_ENTITY' };
    }
  }

  return { valid: true };
}

interface StoredHighlightsJson {
  items: [string, string, string];
  provider: string;
  source: InningsSummarySource;
  isAiGenerated: boolean;
}

function parseStoredHighlights(raw: unknown): StoredHighlightsJson | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.items) || obj.items.length !== 3) return null;
  if (!obj.items.every((item) => typeof item === 'string')) return null;
  const provider = typeof obj.provider === 'string' ? obj.provider : SUMMARY_FALLBACK_PROVIDER;
  const source: InningsSummarySource =
    obj.source === 'ai_fresh' && provider !== SUMMARY_FALLBACK_PROVIDER ? 'ai_fresh' : 'fallback';
  return {
    items: [obj.items[0], obj.items[1], obj.items[2]],
    provider,
    source,
    isAiGenerated: source === 'ai_fresh',
  };
}

export interface InningsSummaryGenerator {
  generateSummaryProse(
    input: InningsSummaryInput,
    facts: ComputedInningsSummaryFacts,
  ): Promise<{ summary: string; provider: string; source: InningsSummarySource; isAiGenerated: boolean }>;
}

export class BudgetedAiSummaryGenerator implements InningsSummaryGenerator {
  private readonly client: BoundedAiClient | null;
  private readonly budget: DurablePostgresAiBudget;
  private readonly enabled: boolean;
  private readonly getActiveViewerCount: () => number;
  private readonly estimatedNeuronsPerCall: number;

  constructor(options: {
    client?: BoundedAiClient | null;
    budget?: DurablePostgresAiBudget;
    enabled?: boolean;
    getActiveViewerCount?: () => number;
    modelName?: string;
  } = {}) {
    this.enabled = options.enabled ?? env.aiSummaryEnabled;
    this.client =
      options.client !== undefined
        ? options.client
        : this.enabled && isAnyAiConfigured()
          ? createConfiguredAiClient('commentary', {
              defaultTimeoutMs: env.aiCommentaryTimeoutMs,
              maxConcurrent: 1,
              maxQueueSize: 4,
            })
          : null;
    this.budget =
      options.budget ??
      new DurablePostgresAiBudget({
        feature: 'innings_summary',
        dailyLimit: env.aiSummaryDailyNeuronBudget,
      });
    this.getActiveViewerCount = options.getActiveViewerCount ?? (() => 1);
    this.estimatedNeuronsPerCall = estimateCloudflareNeurons(
      options.modelName ?? env.cloudflareCommentaryModel,
      400,
      120,
    );
  }

  async generateSummaryProse(
    input: InningsSummaryInput,
    facts: ComputedInningsSummaryFacts,
  ): Promise<{ summary: string; provider: string; source: InningsSummarySource; isAiGenerated: boolean }> {
    const fallback = {
      summary: facts.deterministicSummary,
      provider: SUMMARY_FALLBACK_PROVIDER,
      source: 'fallback' as const,
      isAiGenerated: false,
    };

    if (!this.enabled || !this.client || this.getActiveViewerCount() <= 0) {
      return fallback;
    }

    const claimKey = `innings_summary:${input.inningsId}`;
    const startMs = Date.now();
    const reservation = await this.budget.tryReserveForClaim(claimKey, this.estimatedNeuronsPerCall);
    if (!reservation.allowed) {
      logSummaryDiagnostic({
        provider: this.client.name,
        stage: 'budget_denied',
        outcome: 'fallback',
        code: reservation.reason ?? 'budget_exhausted',
        elapsedMs: Date.now() - startMs,
      });
      return fallback;
    }

    try {
      const response = await this.client.chat({
        format: INNINGS_SUMMARY_JSON_SCHEMA,
        think: false,
        maxTokens: 120,
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content:
              'Write ONE concise, neutral English cricket innings summary sentence using ONLY the provided facts JSON. Return ONLY valid JSON: {"summary":"..."}. Never invent player names, statistics, or numbers. Use losingMargin for "losing by X runs" and targetShortfall for "X runs short of target".',
          },
          {
            role: 'user',
            content: JSON.stringify({
              battingTeam: input.battingTeamName,
              bowlingTeam: input.bowlingTeamName,
              inningsNumber: input.inningsNumber,
              runs: input.totalRuns,
              wickets: input.wickets,
              overs: facts.overs,
              runRate: facts.runRate.toFixed(2),
              target: input.target,
              ...(facts.losingMargin !== null ? { losingMargin: facts.losingMargin } : {}),
              ...(facts.targetShortfall !== null ? { targetShortfall: facts.targetShortfall } : {}),
              fours: facts.totalFours,
              sixes: facts.totalSixes,
              extras: facts.totalExtras,
            }),
          },
        ],
      });

      const cleanedJson = stripOptionalJsonFence(response.content);
      let rawParsed: unknown;
      try {
        rawParsed = JSON.parse(cleanedJson);
      } catch {
        logSummaryDiagnostic({
          provider: response.provider,
          stage: 'parse_json',
          outcome: 'fallback',
          code: 'MALFORMED_JSON',
          elapsedMs: Date.now() - startMs,
        });
        await reservation.markClaimFailed();
        return fallback;
      }

      const parsed = aiSummaryOutputSchema.safeParse(rawParsed);
      if (!parsed.success) {
        logSummaryDiagnostic({
          provider: response.provider,
          stage: 'parse_schema',
          outcome: 'fallback',
          code: 'SCHEMA_MISMATCH',
          elapsedMs: Date.now() - startMs,
        });
        // Keep conservative reservation — upstream inference already ran.
        await reservation.markClaimFailed();
        return fallback;
      }

      const check = validateInningsSummaryProse(parsed.data.summary, facts);
      if (!check.valid) {
        logSummaryDiagnostic({
          provider: response.provider,
          stage: 'validate_grounding',
          outcome: 'fallback',
          code: check.reason ?? 'GROUNDING_REJECTED',
          elapsedMs: Date.now() - startMs,
        });
        await reservation.markClaimFailed();
        return fallback;
      }

      await reservation.reconcile(this.estimatedNeuronsPerCall);
      await reservation.markClaimCompleted();
      logSummaryDiagnostic({
        provider: response.provider,
        stage: 'ok',
        outcome: 'success',
        code: 'OK',
        elapsedMs: Date.now() - startMs,
      });
      return {
        summary: parsed.data.summary,
        provider: `${response.provider}:${response.model}`,
        source: 'ai_fresh',
        isAiGenerated: true,
      };
    } catch (error) {
      if (error instanceof AiProviderError) {
        const isTimeout = error.code === 'TIMEOUT' || error.code === 'ABORTED';
        logSummaryDiagnostic({
          provider: error.provider,
          stage: isTimeout ? 'timeout' : 'provider_error',
          outcome: 'fallback',
          code: error.code,
          httpStatus: error.statusCode,
          elapsedMs: Date.now() - startMs,
        });
        if (error.code === 'OVERLOADED') {
          await this.budget.recordRateLimitBackoff();
          await reservation.release();
        }
      } else {
        logSummaryDiagnostic({
          provider: this.client.name,
          stage: 'provider_error',
          outcome: 'fallback',
          code: 'UNEXPECTED_ERROR',
          elapsedMs: Date.now() - startMs,
        });
      }
      // On timeout / ambiguous failure, keep conservative reservation to avoid overspending.
      await reservation.markClaimFailed();
      return fallback;
    }
  }
}

export interface InningsSummaryRepository {
  getInningsInput(matchId: string, cycleNumber: number, inningsNumber: number): Promise<InningsSummaryInput | null>;
  getExistingByInningsId(inningsId: string): Promise<InningsSummaryPayload | null>;
  saveIfMissing(
    input: InningsSummaryInput,
    result: { summary: string; highlights: [string, string, string]; provider: string; source: InningsSummarySource; isAiGenerated: boolean },
  ): Promise<{ saved: InningsSummaryPayload; created: boolean }>;
  listLatestByMatch(matchId: string, limit?: number): Promise<InningsSummaryPayload[]>;
}

export function createPrismaInningsSummaryRepository(): InningsSummaryRepository {
  function toPayload(row: {
    id: string;
    summary: string;
    highlights: unknown;
    createdAt: Date;
    innings: {
      inningsNumber: number;
      totalRuns: number;
      wickets: number;
      legalBalls: number;
      target: number | null;
      battingTeam: { name: string };
      bowlingTeam: { name: string };
      matchCycle: { cycleNumber: number; matchId: string };
    };
  }): InningsSummaryPayload | null {
    const parsed = parseStoredHighlights(row.highlights);
    if (!parsed) return null;
    return {
      id: row.id,
      matchId: row.innings.matchCycle.matchId,
      cycleNumber: row.innings.matchCycle.cycleNumber,
      inningsNumber: row.innings.inningsNumber,
      battingTeamName: row.innings.battingTeam.name,
      bowlingTeamName: row.innings.bowlingTeam.name,
      totalRuns: row.innings.totalRuns,
      wickets: row.innings.wickets,
      overs: formatOversFromLegalBalls(row.innings.legalBalls),
      target: row.innings.target,
      summary: row.summary,
      highlights: parsed.items,
      provider: parsed.provider,
      source: parsed.source,
      isAiGenerated: parsed.isAiGenerated,
      createdAt: row.createdAt.toISOString(),
    };
  }

  return {
    async getInningsInput(matchId, cycleNumber, inningsNumber) {
      const prisma = getPrismaClient();
      const row = await prisma.innings.findFirst({
        where: {
          inningsNumber,
          matchCycle: { matchId, cycleNumber },
        },
        select: {
          id: true,
          inningsNumber: true,
          totalRuns: true,
          wickets: true,
          legalBalls: true,
          target: true,
          battingTeam: { select: { name: true } },
          bowlingTeam: { select: { name: true } },
          matchCycle: {
            select: {
              cycleNumber: true,
              matchId: true,
              match: { select: { oversPerInnings: true } },
            },
          },
          balls: {
            orderBy: { seq: 'asc' },
            select: {
              overNumber: true,
              batterRuns: true,
              extraRuns: true,
              extraType: true,
              totalRuns: true,
              isLegal: true,
              isWicket: true,
              wicketType: true,
              striker: { select: { name: true } },
              bowler: { select: { name: true } },
            },
          },
        },
      });
      if (!row) return null;
      return {
        inningsId: row.id,
        matchId: row.matchCycle.matchId,
        cycleNumber: row.matchCycle.cycleNumber,
        inningsNumber: row.inningsNumber,
        battingTeamName: row.battingTeam.name,
        bowlingTeamName: row.bowlingTeam.name,
        totalRuns: row.totalRuns,
        wickets: row.wickets,
        legalBalls: row.legalBalls,
        target: row.target,
        oversPerInnings: row.matchCycle.match.oversPerInnings,
        balls: row.balls.map((b) => ({
          overNumber: b.overNumber,
          batterRuns: b.batterRuns,
          extraRuns: b.extraRuns,
          extraType: b.extraType,
          totalRuns: b.totalRuns,
          isLegal: b.isLegal,
          isWicket: b.isWicket,
          wicketType: b.wicketType,
          strikerName: b.striker.name,
          bowlerName: b.bowler.name,
        })),
      };
    },

    async getExistingByInningsId(inningsId) {
      const prisma = getPrismaClient();
      const row = await prisma.inningsSummary.findUnique({
        where: { inningsId },
        include: {
          innings: {
            include: {
              battingTeam: { select: { name: true } },
              bowlingTeam: { select: { name: true } },
              matchCycle: { select: { cycleNumber: true, matchId: true } },
            },
          },
        },
      });
      return row ? toPayload(row) : null;
    },

    async saveIfMissing(input, result) {
      const existing = await this.getExistingByInningsId(input.inningsId);
      if (existing) return { saved: existing, created: false };
      const prisma = getPrismaClient();
      try {
        const created = await prisma.inningsSummary.create({
          data: {
            inningsId: input.inningsId,
            summary: result.summary,
            highlights: {
              items: result.highlights,
              provider: result.provider,
              source: result.source,
              isAiGenerated: result.isAiGenerated,
            },
          },
          include: {
            innings: {
              include: {
                battingTeam: { select: { name: true } },
                bowlingTeam: { select: { name: true } },
                matchCycle: { select: { cycleNumber: true, matchId: true } },
              },
            },
          },
        });
        return { saved: toPayload(created)!, created: true };
      } catch (error) {
        if ((error as { code?: string })?.code === 'P2002') {
          const retry = await this.getExistingByInningsId(input.inningsId);
          if (retry) return { saved: retry, created: false };
        }
        throw error;
      }
    },

    async listLatestByMatch(matchId, limit = 6) {
      const prisma = getPrismaClient();
      const rows = await prisma.inningsSummary.findMany({
        where: { innings: { matchCycle: { matchId } } },
        orderBy: [
          { innings: { matchCycle: { cycleNumber: 'desc' } } },
          { innings: { inningsNumber: 'desc' } },
        ],
        take: limit,
        include: {
          innings: {
            include: {
              battingTeam: { select: { name: true } },
              bowlingTeam: { select: { name: true } },
              matchCycle: { select: { cycleNumber: true, matchId: true } },
            },
          },
        },
      });
      return rows.map(toPayload).filter((r): r is InningsSummaryPayload => r !== null);
    },
  };
}

export class InningsSummaryService {
  private readonly repository: InningsSummaryRepository;
  private readonly generator: InningsSummaryGenerator;
  private readonly publisher: MatchEventPublisher;
  private readonly inFlight = new Set<string>();

  constructor(options: {
    repository?: InningsSummaryRepository;
    generator?: InningsSummaryGenerator;
    publisher?: MatchEventPublisher;
    getActiveViewerCount?: () => number;
  } = {}) {
    this.repository = options.repository ?? createPrismaInningsSummaryRepository();
    this.generator =
      options.generator ??
      new BudgetedAiSummaryGenerator({ getActiveViewerCount: options.getActiveViewerCount });
    this.publisher = options.publisher ?? matchEventPublisher;
  }

  async generateForCompletedInnings(input: {
    matchId: string;
    cycleNumber: number;
    inningsNumber: number;
  }): Promise<InningsSummaryPayload | null> {
    const key = `${input.matchId}:${input.cycleNumber}:${input.inningsNumber}`;
    if (this.inFlight.has(key)) return null;
    this.inFlight.add(key);

    try {
      const data = await this.repository.getInningsInput(
        input.matchId,
        input.cycleNumber,
        input.inningsNumber,
      );
      if (!data) return null;

      const existing = await this.repository.getExistingByInningsId(data.inningsId);
      if (existing) return existing;

      const facts = computeInningsFactsAndHighlights(data);
      const prose = await this.generator.generateSummaryProse(data, facts);
      const { saved, created } = await this.repository.saveIfMissing(data, {
        summary: prose.summary,
        highlights: facts.highlights,
        provider: prose.provider,
        source: prose.source,
        isAiGenerated: prose.isAiGenerated,
      });

      if (created) {
        const event: InningsSummaryEvent = {
          type: 'innings_summary',
          matchId: saved.matchId,
          cycleNumber: saved.cycleNumber,
          inningsNumber: saved.inningsNumber,
          summary: saved,
        };
        this.publisher.publish(event);
      }

      return saved;
    } finally {
      this.inFlight.delete(key);
    }
  }

  async listByMatch(matchId: string, limit = 6): Promise<InningsSummaryPayload[]> {
    return this.repository.listLatestByMatch(matchId, limit);
  }
}
