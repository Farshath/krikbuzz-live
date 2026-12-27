import { z } from 'zod';
import { getPrismaClient } from '../config/database';
import { env } from '../config/env';
import {
  matchEventPublisher,
  type CommentaryEvent,
  type CommentarySource,
  type MatchEventPublisher,
} from '../simulator/matchEvents';
import type { WicketType } from '../generated/prisma/client';
import type { BallEventDTO } from '../types/cricket';
import { formatOversFromLegalBalls } from '../utils/cricket';
import { createConfiguredAiClient, isAnyAiConfigured, type BoundedAiClient } from './ai/ai.client';
import { AiProviderError, type AiJsonSchema } from './ai/ai.types';
import { DailyCommentaryBudget, estimateCloudflareNeurons } from './commentary/dailyBudget';
import { renderFromTemplateBank, type CommentaryTemplateBank } from './commentary/templateBank';
import { GENERATED_TEMPLATE_BANK } from './commentary/templateBank.generated';

export const FALLBACK_PROVIDER = 'fallback';

export const COMMENTARY_JSON_SCHEMA: AiJsonSchema = {
  type: 'object',
  properties: {
    commentary: {
      type: 'string',
    },
  },
  required: ['commentary'],
  additionalProperties: false,
};

export const commentaryOutputSchema = z
  .object({
    commentary: z.string().trim().min(10).max(260),
  })
  .strict();

export interface CommentaryFactContext {
  ballId: string;
  matchId: string;
  cycleNumber: number;
  innings: number;
  seq: number;
  overNumber: number; // 0-indexed
  ballNumber: number; // 1-indexed within over
  strikerName: string;
  nonStrikerName: string;
  bowlerName: string;
  dismissedPlayerName: string | null;
  battingTeamName: string;
  bowlingTeamName: string;
  batterRuns: number;
  extraRuns: number;
  extraType: 'NONE' | 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  isFreeHit: boolean;
  wicketType: WicketType | null;
  scoreRunsAfter: number;
  scoreWicketsAfter: number;
  scoreLegalBallsAfter: number;
  target: number | null;
  isOverComplete: boolean;
  isInningsEnd: boolean;
  isMatchEnd: boolean;
  /** All other player names in the match used to catch hallucinated player mentions. */
  disallowedPlayerNames?: string[];
}

export interface PersistedCommentaryDTO {
  matchId: string;
  cycleNumber: number;
  innings: number;
  seq: number;
  content: string;
  provider: string;
  isAiGenerated: boolean;
  source: CommentarySource;
  createdAt: string;
}

export interface CommentaryValidationResult {
  valid: boolean;
  reason?: string;
}

const FORBIDDEN_INVENTED_PHRASES = [
  'cover drive',
  'straight drive',
  'on drive',
  'off drive',
  'mid-wicket',
  'midwicket',
  'long-on',
  'long on',
  'long-off',
  'long off',
  'square leg',
  'fine leg',
  'third man',
  'mid-off',
  'mid off',
  'mid-on',
  'mid on',
  'point',
  'gully',
  'slip',
  'extra cover',
  'deep cover',
  'sweep shot',
  'reverse sweep',
  'hook shot',
  'pull shot',
  'upper cut',
  'scoop',
  'rain',
  'drizzle',
  'sunny',
  'cloudy',
  'humid',
  'breeze',
  'crowd',
  'stadium roar',
  'standing ovation',
  'packed house',
  'fans go wild',
  'electrifying',
  'thunderous',
  'diving catch',
  'yorker',
  'bouncer',
  'googly',
  'doosra',
  'slower ball',
  'full toss',
  'half-century',
  'half century',
  'century',
  'hat-trick',
  'hat trick',
  'five-for',
  'fifer',
];

const ORDINAL_WORDS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
};

function toOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function formatWicketLabel(wicketType: WicketType | null): string {
  switch (wicketType) {
    case 'BOWLED':
      return 'bowled';
    case 'CAUGHT':
      return 'caught';
    case 'LBW':
      return 'lbw';
    case 'RUN_OUT':
      return 'run out';
    case 'STUMPED':
      return 'stumped';
    case 'HIT_WICKET':
      return 'hit wicket';
    default:
      return 'out';
  }
}

export function classifyCommentarySource(provider: string): CommentarySource {
  const normalized = provider.trim();
  if (!normalized || normalized === FALLBACK_PROVIDER || normalized === 'unconfigured') {
    return 'fallback';
  }
  if (
    normalized.startsWith('llm-template:') ||
    normalized.startsWith('llm-template-edited:')
  ) {
    return 'ai_template';
  }
  return 'ai_fresh';
}

export function isAiProviderName(provider: string): boolean {
  return classifyCommentarySource(provider) === 'ai_fresh';
}

/**
 * Deterministic, 100% factual commentary fallback used when Ollama is unavailable,
 * overloaded, times out, or fails grounding validation.
 * Always tagged with `provider: "fallback"` and `isAiGenerated: false`.
 */
export function buildDeterministicFallbackCommentary(ctx: CommentaryFactContext): string {
  const overLabel = `${ctx.overNumber}.${ctx.ballNumber}`;
  const scoreLabel = `${ctx.scoreRunsAfter}/${ctx.scoreWicketsAfter}`;
  const suffix = ctx.isMatchEnd
    ? ` Match complete at ${scoreLabel}.`
    : ctx.isInningsEnd
      ? ` End of innings at ${scoreLabel}.`
      : ctx.isOverComplete
        ? ` End of over ${ctx.overNumber + 1}; score ${scoreLabel}.`
        : '';

  if (ctx.isWicket) {
    const outName = ctx.dismissedPlayerName ?? ctx.strikerName;
    const method = formatWicketLabel(ctx.wicketType);
    return `${overLabel}: WICKET! ${outName} is ${method} off ${ctx.bowlerName}. Score moves to ${scoreLabel}.${suffix}`;
  }

  if (ctx.extraType === 'WIDE') {
    return `${overLabel}: Wide ball from ${ctx.bowlerName}, ${ctx.totalRuns} extra ${ctx.totalRuns === 1 ? 'run' : 'runs'} added. Score ${scoreLabel}.${suffix}`;
  }
  if (ctx.extraType === 'NO_BALL') {
    return `${overLabel}: No-ball from ${ctx.bowlerName}, ${ctx.totalRuns} ${ctx.totalRuns === 1 ? 'run' : 'runs'} added and a free hit follows. Score ${scoreLabel}.${suffix}`;
  }
  if (ctx.extraType === 'BYE') {
    return `${overLabel}: ${ctx.extraRuns} ${ctx.extraRuns === 1 ? 'bye' : 'byes'} off ${ctx.bowlerName} with ${ctx.strikerName} facing. Score ${scoreLabel}.${suffix}`;
  }
  if (ctx.extraType === 'LEG_BYE') {
    return `${overLabel}: ${ctx.extraRuns} leg-${ctx.extraRuns === 1 ? 'bye' : 'byes'} off ${ctx.bowlerName} with ${ctx.strikerName} facing. Score ${scoreLabel}.${suffix}`;
  }
  if (ctx.batterRuns === 6) {
    return `${overLabel}: SIX! ${ctx.strikerName} hits ${ctx.bowlerName} for 6 runs. Score ${scoreLabel}.${suffix}`;
  }
  if (ctx.batterRuns === 4) {
    return `${overLabel}: FOUR! ${ctx.strikerName} hits ${ctx.bowlerName} for 4 runs. Score ${scoreLabel}.${suffix}`;
  }
  if (ctx.batterRuns === 0) {
    return `${overLabel}: Dot ball from ${ctx.bowlerName} to ${ctx.strikerName}, no run. Score ${scoreLabel}.${suffix}`;
  }
  return `${overLabel}: ${ctx.strikerName} scores ${ctx.batterRuns} ${ctx.batterRuns === 1 ? 'run' : 'runs'} off ${ctx.bowlerName}. Score ${scoreLabel}.${suffix}`;
}

export function buildCommentaryPrompt(ctx: CommentaryFactContext): {
  system: string;
  user: string;
} {
  const oversAfter = formatOversFromLegalBalls(ctx.scoreLegalBallsAfter);
  const humanOver = ctx.overNumber + 1;
  const facts: Record<string, unknown> = {
    deliveryDescription: `${toOrdinal(ctx.ballNumber)} ball of the ${toOrdinal(humanOver)} over`,
    innings: ctx.innings,
    battingTeam: ctx.battingTeamName,
    bowlingTeam: ctx.bowlingTeamName,
    striker: ctx.strikerName,
    bowler: ctx.bowlerName,
    outcome: ctx.isWicket
      ? `WICKET (${formatWicketLabel(ctx.wicketType)})`
      : ctx.extraType === 'NO_BALL'
        ? 'NO_BALL'
        : ctx.extraType === 'WIDE'
          ? 'WIDE'
          : ctx.extraType === 'BYE'
            ? 'BYE'
            : ctx.extraType === 'LEG_BYE'
              ? 'LEG_BYE'
              : ctx.batterRuns === 0
                ? 'DOT_BALL'
                : `${ctx.batterRuns}_RUNS`,
    batterRunsOnBall: ctx.batterRuns,
    extrasOnBall: ctx.extraRuns,
    extraType: ctx.extraType,
    totalRunsOnBall: ctx.totalRuns,
    isWicketOnThisBall: ctx.isWicket,
    ...(ctx.isWicket
      ? {
          dismissedPlayer: ctx.dismissedPlayerName ?? ctx.strikerName,
          wicketType: formatWicketLabel(ctx.wicketType),
        }
      : {}),
    teamScoreAfter: `${ctx.scoreRunsAfter}/${ctx.scoreWicketsAfter}`,
    oversAfter,
    ...(ctx.isOverComplete ? { completedOverNumber: humanOver } : {}),
    ...(ctx.isInningsEnd ? { inningsEnded: true } : {}),
    ...(ctx.isMatchEnd ? { matchEnded: true } : {}),
    ...(ctx.target !== null && ctx.innings === 2 ? { chaseTarget: ctx.target } : {}),
  };

  return {
    system: [
      'You are a precise cricket ball-by-ball commentator.',
      'Write EXACTLY ONE concise natural English sentence describing ONLY the JSON facts provided.',
      'STRICT FACTUAL RULES:',
      '- Refer to the over and ball ONLY using deliveryDescription (e.g. "10th over", "6th ball").',
      '- Use ONLY the provided player names, team names, runs, extras, wickets, and teamScoreAfter.',
      '- NEVER confuse total team runs with batterRunsOnBall, and NEVER invent shot directions, fielding positions, bowling types, weather, crowd reactions, or milestones.',
      '- On WICKET balls, explicitly name dismissedPlayer and the exact wicketType (e.g., caught, bowled, lbw, run out, stumped).',
      '- On NO_BALL deliveries, explicitly include the phrase "no-ball".',
      '- On DOT_BALL deliveries, explicitly include "dot ball" or "no run".',
      '- Do NOT include extra sentences, markdown, or emojis.',
      'Respond strictly with JSON: {"commentary":"..."}',
    ].join('\n'),
    user: JSON.stringify(facts),
  };
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function collectAllowedNumbers(ctx: CommentaryFactContext): Set<number> {
  const allowed = new Set<number>([
    ctx.overNumber,
    ctx.overNumber + 1,
    ctx.ballNumber,
    ctx.innings,
    ctx.batterRuns,
    ctx.extraRuns,
    ctx.totalRuns,
    ctx.scoreRunsAfter,
    ctx.scoreWicketsAfter,
    Math.floor(ctx.scoreLegalBallsAfter / 6),
    ctx.scoreLegalBallsAfter % 6,
  ]);
  if (ctx.target !== null) {
    allowed.add(ctx.target);
    allowed.add(Math.max(0, ctx.target - ctx.scoreRunsAfter));
  }
  return allowed;
}

/**
 * Strictly validates generated AI commentary against authoritative ball facts.
 * Rejects invented directions/weather/crowd/bowling types, wrong numbers, other players,
 * multi-sentence outputs, and mismatched outcomes.
 */
export function validateCommentaryGrounding(
  content: string,
  ctx: CommentaryFactContext,
): CommentaryValidationResult {
  const trimmed = content.trim();
  if (trimmed.length < 12 || trimmed.length > 240) {
    return { valid: false, reason: 'Length outside allowed range (12-240 chars)' };
  }
  if (/[\r\n]/.test(trimmed)) {
    return { valid: false, reason: 'Commentary must be a single line' };
  }
  if (/[{}<>]/.test(trimmed)) {
    return { valid: false, reason: 'Commentary contains markup or JSON characters' };
  }

  // Enforce single concise sentence (ignoring decimal over notation like "12.4").
  const withoutDecimals = trimmed.replace(/\d+\.\d+/g, '0');
  const sentenceEndings = withoutDecimals.match(/[.!?](?:\s+|$)/g) ?? [];
  if (sentenceEndings.length > 2) {
    return { valid: false, reason: 'Commentary contains too many sentences' };
  }

  const lower = trimmed.toLowerCase();

  for (const phrase of FORBIDDEN_INVENTED_PHRASES) {
    const pattern = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, 'i');
    if (pattern.test(lower)) {
      return { valid: false, reason: `Contains unsupported detail: ${phrase}` };
    }
  }

  // --- Semantic factual binding (prevents assigning allowed numbers to wrong nouns) ---
  const humanOver = ctx.overNumber + 1;
  const completedOvers = Math.floor(ctx.scoreLegalBallsAfter / 6);
  const oversAfter = formatOversFromLegalBalls(ctx.scoreLegalBallsAfter);
  const ballNotation = `${ctx.overNumber}.${ctx.ballNumber}`;

  // 1. Score notation X/Y must match authoritative team score exactly.
  for (const m of trimmed.matchAll(/\b(\d+)\s*\/\s*(\d+)\b/g)) {
    const claimedRuns = Number(m[1]);
    const claimedWickets = Number(m[2]);
    if (claimedRuns !== ctx.scoreRunsAfter || claimedWickets !== ctx.scoreWicketsAfter) {
      return {
        valid: false,
        reason: `Score mismatch: claimed ${claimedRuns}/${claimedWickets}, expected ${ctx.scoreRunsAfter}/${ctx.scoreWicketsAfter}`,
      };
    }
  }

  // 2. Decimal over notation A.B must match delivery notation or oversAfter.
  for (const m of trimmed.matchAll(/\b(\d+)\.(\d+)\b/g)) {
    const token = `${m[1]}.${m[2]}`;
    if (token !== ballNotation && token !== oversAfter) {
      return {
        valid: false,
        reason: `Over notation mismatch: claimed ${token}, expected ${ballNotation} or ${oversAfter}`,
      };
    }
  }

  // 3. Numeric & word ordinal overs must equal humanOver (overNumber + 1).
  for (const m of lower.matchAll(/\b(\d+)(?:st|nd|rd|th)\s+over\b/g)) {
    const claimed = Number(m[1]);
    if (claimed !== humanOver) {
      return { valid: false, reason: `Incorrect ordinal over: ${claimed}th (expected ${humanOver}th)` };
    }
  }
  for (const m of lower.matchAll(/\bover\s+(\d+)\b/g)) {
    const claimed = Number(m[1]);
    if (claimed !== humanOver) {
      return { valid: false, reason: `Incorrect over number: ${claimed} (expected ${humanOver})` };
    }
  }
  for (const [word, val] of Object.entries(ORDINAL_WORDS)) {
    if (new RegExp(`\\b${word}\\s+over\\b`, 'i').test(lower) && val !== humanOver) {
      return { valid: false, reason: `Incorrect ordinal over word: ${word} (expected ${toOrdinal(humanOver)})` };
    }
  }

  // 4. Integer completed-overs count (not preceded by a decimal point) must match completedOvers.
  for (const m of lower.matchAll(/(?<![.\d])(\d+)\s+overs\b/g)) {
    const claimed = Number(m[1]);
    if (claimed !== completedOvers && !(ctx.isOverComplete && claimed === humanOver)) {
      return { valid: false, reason: `Incorrect completed overs count: ${claimed} (expected ${completedOvers})` };
    }
  }

  // 5. Numeric & word ordinal ball numbers must match ctx.ballNumber.
  for (const m of lower.matchAll(/\b(\d+)(?:st|nd|rd|th)\s+ball\b/g)) {
    const claimed = Number(m[1]);
    if (claimed !== ctx.ballNumber) {
      return { valid: false, reason: `Incorrect ordinal ball: ${claimed}th (expected ${ctx.ballNumber}th)` };
    }
  }
  for (const m of lower.matchAll(/\bball\s+(\d+)\b/g)) {
    const claimed = Number(m[1]);
    if (claimed !== ctx.ballNumber) {
      return { valid: false, reason: `Incorrect ball number: ${claimed} (expected ${ctx.ballNumber})` };
    }
  }
  for (const [word, val] of Object.entries(ORDINAL_WORDS)) {
    if (new RegExp(`\\b${word}\\s+ball\\b`, 'i').test(lower) && val !== ctx.ballNumber) {
      return { valid: false, reason: `Incorrect ordinal ball word: ${word} (expected ${toOrdinal(ctx.ballNumber)})` };
    }
  }

  // 6. Wickets claims must match total wickets lost OR this ball's wicket count (0/1).
  for (const m of lower.matchAll(/\b(\d+)\s+wickets?\b/g)) {
    const claimed = Number(m[1]);
    const validBallWicket = ctx.isWicket ? 1 : 0;
    if (claimed !== ctx.scoreWicketsAfter && claimed !== validBallWicket) {
      return { valid: false, reason: `Incorrect wicket count: ${claimed} (expected ${ctx.scoreWicketsAfter} or ${validBallWicket})` };
    }
  }

  // 7. Runs claims must match ball runs, team score, or target-remaining (never wickets/over).
  const allowedRunClaims = new Set<number>([
    ctx.totalRuns,
    ctx.batterRuns,
    ctx.extraRuns,
    ctx.scoreRunsAfter,
  ]);
  if (ctx.target !== null && ctx.innings === 2) {
    allowedRunClaims.add(Math.max(0, ctx.target - ctx.scoreRunsAfter));
  }
  for (const m of lower.matchAll(/\b(\d+)\s+runs?\b/g)) {
    const claimed = Number(m[1]);
    if (!allowedRunClaims.has(claimed)) {
      return { valid: false, reason: `Incorrect runs claim: ${claimed}` };
    }
  }

  // 8. Extras claims must match ctx.extraRuns.
  for (const m of lower.matchAll(/\b(\d+)\s+extras?\b/g)) {
    const claimed = Number(m[1]);
    if (claimed !== ctx.extraRuns) {
      return { valid: false, reason: `Incorrect extras claim: ${claimed} (expected ${ctx.extraRuns})` };
    }
  }

  // 9. Target claims allowed only in 2nd innings with exact authoritative target.
  for (const m of lower.matchAll(/\btarget\s+(?:of\s+)?(\d+)\b/g)) {
    const claimed = Number(m[1]);
    if (ctx.innings !== 2 || ctx.target === null || claimed !== ctx.target) {
      return { valid: false, reason: `Unsupported target claim: ${claimed}` };
    }
  }

  // 10. Non-wicket balls must never claim a dismissal occurred.
  if (!ctx.isWicket) {
    if (/\b(was bowled|was caught|is out|lbw|stumped|run[\s-]?out|hit[\s-]?wicket|dismissed)\b/i.test(lower)) {
      return { valid: false, reason: 'Claims a dismissal on a non-wicket delivery' };
    }
  }

  // 11. Every remaining numeric token must still belong to authoritative facts.
  const allowedNumbers = collectAllowedNumbers(ctx);
  const numberTokens = trimmed.match(/\d+/g) ?? [];
  for (const token of numberTokens) {
    const n = Number(token);
    if (!Number.isFinite(n) || !allowedNumbers.has(n)) {
      return { valid: false, reason: `Contains unsupported number: ${token}` };
    }
  }

  // Catch hallucinated player names from the match who were not involved in this ball.
  if (ctx.disallowedPlayerNames && ctx.disallowedPlayerNames.length > 0) {
    for (const otherName of ctx.disallowedPlayerNames) {
      const normalized = otherName.trim();
      if (normalized.length < 3) continue;
      if (new RegExp(`\\b${escapeRegExp(normalized)}\\b`, 'i').test(trimmed)) {
        return { valid: false, reason: `Mentions uninvolved player: ${normalized}` };
      }
    }
  }

  // Verify the headline outcome matches the authoritative ball event.
  if (ctx.isWicket) {
    if (!/(wicket|out|dismiss|bowled|caught|lbw|stumped|run out|hit wicket)/i.test(lower)) {
      return { valid: false, reason: 'Missing wicket outcome mention' };
    }
    if (ctx.dismissedPlayerName) {
      const dismissedEsc = escapeRegExp(ctx.dismissedPlayerName.trim());
      if (dismissedEsc && !new RegExp(`\\b${dismissedEsc}\\b`, 'i').test(trimmed)) {
        return { valid: false, reason: 'Missing dismissed player name' };
      }
    }
    const wicketConflicts: Partial<Record<WicketType, RegExp[]>> = {
      BOWLED: [/\bcaught\b/i, /\blbw\b/i, /\brun[\s-]?out\b/i, /\bstumped\b/i, /\bhit[\s-]?wicket\b/i],
      CAUGHT: [/\blbw\b/i, /\brun[\s-]?out\b/i, /\bstumped\b/i, /\bhit[\s-]?wicket\b/i],
      LBW: [/\bcaught\b/i, /\bbowled\b/i, /\brun[\s-]?out\b/i, /\bstumped\b/i, /\bhit[\s-]?wicket\b/i],
      RUN_OUT: [/\bcaught\b/i, /\bbowled\b/i, /\blbw\b/i, /\bstumped\b/i, /\bhit[\s-]?wicket\b/i],
      STUMPED: [/\bcaught\b/i, /\bbowled\b/i, /\blbw\b/i, /\brun[\s-]?out\b/i, /\bhit[\s-]?wicket\b/i],
      HIT_WICKET: [/\bcaught\b/i, /\blbw\b/i, /\brun[\s-]?out\b/i, /\bstumped\b/i],
    };
    const conflicts = ctx.wicketType ? wicketConflicts[ctx.wicketType] : undefined;
    if (conflicts) {
      for (const conflict of conflicts) {
        if (conflict.test(lower)) {
          return { valid: false, reason: `Conflicting dismissal type for ${ctx.wicketType}` };
        }
      }
    }
  } else if (ctx.extraType === 'WIDE') {
    if (!/\bwide\b/i.test(lower)) {
      return { valid: false, reason: 'Missing wide extra mention' };
    }
  } else if (ctx.extraType === 'NO_BALL') {
    if (!/\bno[\s-]?ball\b/i.test(lower)) {
      return { valid: false, reason: 'Missing no-ball extra mention' };
    }
  } else if (ctx.extraType === 'BYE') {
    if (!/\bbyes?\b/i.test(lower)) {
      return { valid: false, reason: 'Missing bye extra mention' };
    }
  } else if (ctx.extraType === 'LEG_BYE') {
    if (!/\bleg[\s-]?byes?\b/i.test(lower)) {
      return { valid: false, reason: 'Missing leg-bye extra mention' };
    }
  } else if (ctx.batterRuns === 6) {
    if (!/\b(six|6)\b/i.test(lower)) {
      return { valid: false, reason: 'Missing six outcome mention' };
    }
  } else if (ctx.batterRuns === 4) {
    if (!/\b(four|4)\b/i.test(lower)) {
      return { valid: false, reason: 'Missing four outcome mention' };
    }
  } else if (ctx.batterRuns === 0) {
    if (!/(dot|no run|zero|0|scoreless|blocked|defend|leaves?)/i.test(lower)) {
      return { valid: false, reason: 'Missing dot-ball outcome mention' };
    }
  } else if (ctx.batterRuns === 1) {
    if (!/\b(single|one|1)\b/i.test(lower)) {
      return { valid: false, reason: 'Missing single run mention' };
    }
  } else if (ctx.batterRuns === 2) {
    if (!/\b(two|double|couple|2)\b/i.test(lower)) {
      return { valid: false, reason: 'Missing two-run mention' };
    }
  } else if (ctx.batterRuns === 3) {
    if (!/\b(three|triple|3)\b/i.test(lower)) {
      return { valid: false, reason: 'Missing three-run mention' };
    }
  }

  return { valid: true };
}

export function parseCommentaryJson(rawContent: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawContent.trim());
  } catch {
    return null;
  }
  const validated = commentaryOutputSchema.safeParse(parsed);
  return validated.success ? validated.data.commentary : null;
}

export interface CommentaryGeneratorResult {
  content: string;
  provider: string;
  isAiGenerated: boolean;
  validationFailure?: string;
}

export interface CommentaryGenerator {
  readonly enabled: boolean;
  generate(
    ctx: CommentaryFactContext,
    options?: { signal?: AbortSignal },
  ): Promise<CommentaryGeneratorResult>;
}

/**
 * Generates grounded single-sentence cricket commentary using our reusable
 * `BoundedAiClient` + Ollama (`qwen3:1.7b`), with bounded retry (max 1 retry)
 * and honest deterministic fallback (`provider: "fallback"`).
 */
export class OllamaCommentaryGenerator implements CommentaryGenerator {
  readonly enabled = true;
  private readonly client: BoundedAiClient;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(
    client: BoundedAiClient = createConfiguredAiClient('commentary', {
      maxConcurrent: env.aiCommentaryMaxConcurrent,
      maxQueueSize: env.aiCommentaryQueueSize,
      defaultTimeoutMs: env.aiCommentaryTimeoutMs,
    }),
    options?: { timeoutMs?: number; maxRetries?: number },
  ) {
    this.client = client;
    this.timeoutMs = options?.timeoutMs ?? env.aiCommentaryTimeoutMs;
    this.maxRetries = Math.min(1, Math.max(0, options?.maxRetries ?? 1));
  }

  async generate(
    ctx: CommentaryFactContext,
    options?: { signal?: AbortSignal },
  ): Promise<CommentaryGeneratorResult> {
    const prompt = buildCommentaryPrompt(ctx);
    let lastReason = 'AI commentary unavailable';

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      if (options?.signal?.aborted) {
        break;
      }

      try {
        const response = await this.client.chat(
          {
            messages: [
              { role: 'system', content: prompt.system },
              { role: 'user', content: prompt.user },
            ],
            temperature: attempt === 0 ? 0.15 : 0,
            maxTokens: 80,
            think: false,
            format: COMMENTARY_JSON_SCHEMA,
            signal: options?.signal,
          },
          this.timeoutMs,
        );

        const parsed = parseCommentaryJson(response.content);
        if (!parsed) {
          lastReason = 'Invalid structured JSON from AI provider';
          continue;
        }

        const check = validateCommentaryGrounding(parsed, ctx);
        if (!check.valid) {
          lastReason = check.reason ?? 'Failed factual grounding validation';
          continue;
        }

        return {
          content: parsed,
          provider: `${response.provider}:${response.model}`,
          isAiGenerated: true,
        };
      } catch (error) {
        if (error instanceof AiProviderError) {
          lastReason = error.code;
          if (error.code === 'OVERLOADED' || error.code === 'ABORTED' || error.code === 'MODEL_MISSING') {
            break;
          }
        } else {
          lastReason = 'Unexpected AI provider error';
        }
      }
    }

    return {
      content: buildDeterministicFallbackCommentary(ctx),
      provider: FALLBACK_PROVIDER,
      isAiGenerated: false,
      validationFailure: lastReason,
    };
  }
}

export class FallbackOnlyCommentaryGenerator implements CommentaryGenerator {
  readonly enabled = false;

  async generate(ctx: CommentaryFactContext): Promise<CommentaryGeneratorResult> {
    return {
      content: buildDeterministicFallbackCommentary(ctx),
      provider: FALLBACK_PROVIDER,
      isAiGenerated: false,
      validationFailure: 'AI commentary disabled',
    };
  }
}

export function isSignificantDelivery(ctx: CommentaryFactContext): boolean {
  return (
    ctx.isWicket ||
    ctx.batterRuns === 4 ||
    ctx.batterRuns === 6 ||
    ctx.isOverComplete ||
    ctx.isInningsEnd ||
    ctx.isMatchEnd
  );
}

/**
 * Serves genuine LLM-authored reusable templates with 100% deterministic server-bound facts.
 * Zero ongoing neuron usage, zero hallucinations, replay-stable by delivery identity.
 */
export class TemplateCommentaryGenerator implements CommentaryGenerator {
  readonly enabled = true;
  private readonly bank: CommentaryTemplateBank;

  constructor(bank: CommentaryTemplateBank = GENERATED_TEMPLATE_BANK) {
    this.bank = bank;
  }

  async generate(ctx: CommentaryFactContext): Promise<CommentaryGeneratorResult> {
    const rendered = renderFromTemplateBank(ctx, this.bank);
    if (rendered) {
      return {
        content: rendered.content,
        provider: rendered.provider,
        isAiGenerated: false,
      };
    }
    return {
      content: buildDeterministicFallbackCommentary(ctx),
      provider: FALLBACK_PROVIDER,
      isAiGenerated: false,
      validationFailure: 'No matching template variation available',
    };
  }
}

/**
 * Hybrid commentary generator (Phase 10F.1 Option C):
 * - Always produces validated LLM-authored template commentary (`ai_template`) with 0 ongoing neurons.
 * - Upgrades significant deliveries to fresh LLM commentary (`ai_fresh`) ONLY when:
 *   1) fresh AI generator is configured,
 *   2) active viewers > 0 (when `requireViewers` is true), AND
 *   3) atomic daily neuron budget reservation succeeds.
 */
export class HybridCommentaryGenerator implements CommentaryGenerator {
  readonly enabled = true;
  private readonly templateGenerator: TemplateCommentaryGenerator;
  private readonly freshGenerator: CommentaryGenerator | null;
  private readonly budget: DailyCommentaryBudget;
  private readonly getActiveViewerCount: () => number;
  private readonly requireViewers: boolean;
  private readonly estimatedNeuronsPerCall: number;

  constructor(options: {
    templateGenerator?: TemplateCommentaryGenerator;
    freshGenerator?: CommentaryGenerator | null;
    budget: DailyCommentaryBudget;
    getActiveViewerCount?: () => number;
    requireViewers?: boolean;
    modelName?: string;
  }) {
    this.templateGenerator = options.templateGenerator ?? new TemplateCommentaryGenerator();
    this.freshGenerator = options.freshGenerator ?? null;
    this.budget = options.budget;
    this.getActiveViewerCount = options.getActiveViewerCount ?? (() => 0);
    this.requireViewers = options.requireViewers ?? true;
    this.estimatedNeuronsPerCall = estimateCloudflareNeurons(
      options.modelName ?? env.cloudflareCommentaryModel,
      360,
      60,
    );
  }

  async generate(
    ctx: CommentaryFactContext,
    options?: { signal?: AbortSignal },
  ): Promise<CommentaryGeneratorResult> {
    const canTryFresh =
      this.freshGenerator !== null &&
      isSignificantDelivery(ctx) &&
      (!this.requireViewers || this.getActiveViewerCount() > 0);

    if (canTryFresh && this.freshGenerator) {
      const reservation = this.budget.tryReserve(this.estimatedNeuronsPerCall);
      if (reservation.allowed) {
        try {
          const fresh = await this.freshGenerator.generate(ctx, options);
          if (fresh.isAiGenerated) {
            reservation.reconcile(this.estimatedNeuronsPerCall);
            return fresh;
          }
          if (fresh.validationFailure === 'OVERLOADED') {
            this.budget.recordRateLimitBackoff();
          }
          // Fall back gracefully to LLM-authored template when fresh fails grounding/provider.
          return this.templateGenerator.generate(ctx);
        } catch {
          reservation.release();
          return this.templateGenerator.generate(ctx);
        }
      }
    }

    return this.templateGenerator.generate(ctx);
  }
}

export interface CommentaryRepository {
  getBallContextBySeq(matchId: string, seq: number): Promise<CommentaryFactContext | null>;
  getExistingByBallId(ballId: string): Promise<PersistedCommentaryDTO | null>;
  saveIfMissing(
    ctx: CommentaryFactContext,
    content: string,
    provider: string,
  ): Promise<{ saved: PersistedCommentaryDTO; created: boolean }>;
  getByMatch(input: {
    matchId: string;
    since?: number;
    limit: number;
  }): Promise<PersistedCommentaryDTO[]>;
  getPendingBallSeqs(matchId: string, limit: number): Promise<number[]>;
}

export function createPrismaCommentaryRepository(): CommentaryRepository {
  async function loadMatchPlayerNames(matchId: string): Promise<string[]> {
    const prisma = getPrismaClient();
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: {
        teamA: { select: { players: { select: { name: true } } } },
        teamB: { select: { players: { select: { name: true } } } },
      },
    });
    if (!match) return [];
    return [
      ...match.teamA.players.map((p) => p.name),
      ...match.teamB.players.map((p) => p.name),
    ];
  }

  return {
    async getBallContextBySeq(matchId, seq) {
      const prisma = getPrismaClient();
      const ball = await prisma.ball.findUnique({
        where: { matchId_seq: { matchId, seq } },
        select: {
          id: true,
          matchId: true,
          seq: true,
          overNumber: true,
          ballNumber: true,
          batterRuns: true,
          extraRuns: true,
          extraType: true,
          totalRuns: true,
          isLegal: true,
          isWicket: true,
          isFreeHit: true,
          wicketType: true,
          scoreRunsAfter: true,
          scoreWicketsAfter: true,
          scoreLegalBallsAfter: true,
          striker: { select: { name: true } },
          nonStriker: { select: { name: true } },
          bowler: { select: { name: true } },
          dismissedPlayer: { select: { name: true } },
          innings: {
            select: {
              inningsNumber: true,
              target: true,
              status: true,
              battingTeam: { select: { name: true } },
              bowlingTeam: { select: { name: true } },
              matchCycle: {
                select: {
                  cycleNumber: true,
                  status: true,
                  match: { select: { oversPerInnings: true } },
                },
              },
            },
          },
        },
      });
      if (!ball) return null;

      const involved = new Set(
        [
          ball.striker.name,
          ball.nonStriker.name,
          ball.bowler.name,
          ball.dismissedPlayer?.name ?? '',
        ]
          .filter(Boolean)
          .map((n) => n.toLowerCase()),
      );
      const allNames = await loadMatchPlayerNames(matchId);
      const disallowedPlayerNames = allNames.filter((n) => !involved.has(n.toLowerCase()));

      const maxBalls = ball.innings.matchCycle.match.oversPerInnings * 6;
      const reachedTarget =
        ball.innings.inningsNumber === 2 &&
        ball.innings.target !== null &&
        ball.scoreRunsAfter >= ball.innings.target;
      const isInningsEnd =
        ball.scoreWicketsAfter >= 10 || ball.scoreLegalBallsAfter >= maxBalls || reachedTarget;
      const isMatchEnd = ball.innings.inningsNumber === 2 && isInningsEnd;

      return {
        ballId: ball.id,
        matchId: ball.matchId,
        cycleNumber: ball.innings.matchCycle.cycleNumber,
        innings: ball.innings.inningsNumber,
        seq: ball.seq,
        overNumber: ball.overNumber,
        ballNumber: ball.ballNumber,
        strikerName: ball.striker.name,
        nonStrikerName: ball.nonStriker.name,
        bowlerName: ball.bowler.name,
        dismissedPlayerName: ball.dismissedPlayer?.name ?? null,
        battingTeamName: ball.innings.battingTeam.name,
        bowlingTeamName: ball.innings.bowlingTeam.name,
        batterRuns: ball.batterRuns,
        extraRuns: ball.extraRuns,
        extraType: ball.extraType,
        totalRuns: ball.totalRuns,
        isLegal: ball.isLegal,
        isWicket: ball.isWicket,
        isFreeHit: ball.isFreeHit,
        wicketType: ball.wicketType,
        scoreRunsAfter: ball.scoreRunsAfter,
        scoreWicketsAfter: ball.scoreWicketsAfter,
        scoreLegalBallsAfter: ball.scoreLegalBallsAfter,
        target: ball.innings.target,
        isOverComplete: ball.isLegal && ball.scoreLegalBallsAfter > 0 && ball.scoreLegalBallsAfter % 6 === 0,
        isInningsEnd,
        isMatchEnd,
        disallowedPlayerNames,
      };
    },

    async getExistingByBallId(ballId) {
      const prisma = getPrismaClient();
      const row = await prisma.commentary.findUnique({
        where: { ballId },
        select: {
          content: true,
          provider: true,
          createdAt: true,
          ball: {
            select: {
              matchId: true,
              seq: true,
              innings: {
                select: {
                  inningsNumber: true,
                  matchCycle: { select: { cycleNumber: true } },
                },
              },
            },
          },
        },
      });
      if (!row) return null;
      return {
        matchId: row.ball.matchId,
        cycleNumber: row.ball.innings.matchCycle.cycleNumber,
        innings: row.ball.innings.inningsNumber,
        seq: row.ball.seq,
        content: row.content,
        provider: row.provider,
        isAiGenerated: isAiProviderName(row.provider),
        source: classifyCommentarySource(row.provider),
        createdAt: row.createdAt.toISOString(),
      };
    },

    async saveIfMissing(ctx, content, provider) {
      const prisma = getPrismaClient();
      try {
        const created = await prisma.commentary.create({
          data: {
            ballId: ctx.ballId,
            content,
            provider,
          },
          select: {
            content: true,
            provider: true,
            createdAt: true,
          },
        });
        return {
          created: true,
          saved: {
            matchId: ctx.matchId,
            cycleNumber: ctx.cycleNumber,
            innings: ctx.innings,
            seq: ctx.seq,
            content: created.content,
            provider: created.provider,
            isAiGenerated: isAiProviderName(created.provider),
            source: classifyCommentarySource(created.provider),
            createdAt: created.createdAt.toISOString(),
          },
        };
      } catch (error) {
        const prismaErr = error as { code?: string };
        if (prismaErr?.code === 'P2002') {
          const existing = await this.getExistingByBallId(ctx.ballId);
          if (existing) {
            return { created: false, saved: existing };
          }
        }
        throw error;
      }
    },

    async getByMatch({ matchId, since, limit }) {
      const prisma = getPrismaClient();
      const rows = await prisma.commentary.findMany({
        where: {
          ball: {
            matchId,
            ...(since !== undefined ? { seq: { gt: since } } : {}),
          },
        },
        orderBy: { ball: { seq: 'desc' } },
        take: limit,
        select: {
          content: true,
          provider: true,
          createdAt: true,
          ball: {
            select: {
              matchId: true,
              seq: true,
              innings: {
                select: {
                  inningsNumber: true,
                  matchCycle: { select: { cycleNumber: true } },
                },
              },
            },
          },
        },
      });
      return rows
        .map((row) => ({
          matchId: row.ball.matchId,
          cycleNumber: row.ball.innings.matchCycle.cycleNumber,
          innings: row.ball.innings.inningsNumber,
          seq: row.ball.seq,
          content: row.content,
          provider: row.provider,
          source: classifyCommentarySource(row.provider),
          isAiGenerated: isAiProviderName(row.provider),
          createdAt: row.createdAt.toISOString(),
        }))
        .reverse();
    },

    async getPendingBallSeqs(matchId, limit) {
      const prisma = getPrismaClient();
      const balls = await prisma.ball.findMany({
        where: {
          matchId,
          commentary: null,
        },
        orderBy: { seq: 'desc' },
        take: limit,
        select: { seq: true },
      });
      return balls.map((b) => b.seq).reverse();
    },
  };
}

/**
 * Non-blocking asynchronous commentary worker with bounded queue,
 * deduplication, graceful shutdown, and startup recovery.
 * NEVER blocks the simulator loop or live ball WebSocket broadcasts.
 */
export class CommentaryWorker {
  private readonly repository: CommentaryRepository;
  private readonly generator: CommentaryGenerator;
  private readonly eventPublisher: MatchEventPublisher;
  private readonly maxQueueSize: number;
  private readonly inFlightKeys = new Set<string>();
  private readonly queue: Array<{ matchId: string; seq: number }> = [];
  private activeCount = 0;
  private readonly maxConcurrent: number;
  private stopped = false;
  private readonly shutdownController = new AbortController();

  constructor(options: {
    repository?: CommentaryRepository;
    generator?: CommentaryGenerator;
    eventPublisher?: MatchEventPublisher;
    maxQueueSize?: number;
    maxConcurrent?: number;
    getActiveViewerCount?: () => number;
  } = {}) {
    this.repository = options.repository ?? createPrismaCommentaryRepository();
    if (options.generator) {
      this.generator = options.generator;
    } else if (!env.aiCommentaryEnabled && env.aiCommentaryMode === 'factual') {
      this.generator = new FallbackOnlyCommentaryGenerator();
    } else if (env.aiCommentaryMode === 'template') {
      this.generator = new TemplateCommentaryGenerator();
    } else if (env.aiCommentaryMode === 'hybrid') {
      const hasDurableBudgetState =
        env.aiProvider !== 'cloudflare' || !env.isProduction || Boolean(env.aiBudgetStatePath);
      const canUseFreshInHybrid =
        env.aiCommentaryEnabled && isAnyAiConfigured() && hasDurableBudgetState;
      if (env.aiCommentaryEnabled && env.aiProvider === 'cloudflare' && !hasDurableBudgetState) {
        console.warn(
          '[commentary:config] Hybrid fresh AI disabled in production without persistent AI_BUDGET_STATE_PATH; serving template commentary safely.',
        );
      }
      const fresh = canUseFreshInHybrid ? new OllamaCommentaryGenerator() : null;
      this.generator = new HybridCommentaryGenerator({
        freshGenerator: fresh,
        budget: new DailyCommentaryBudget({
          dailyLimit: env.aiCommentaryDailyNeuronBudget,
          statePath: env.aiBudgetStatePath,
        }),
        getActiveViewerCount: options.getActiveViewerCount,
        requireViewers: env.aiCommentaryRequireViewers,
      });
    } else if (isAnyAiConfigured() && env.aiCommentaryEnabled) {
      this.generator = new OllamaCommentaryGenerator();
    } else {
      this.generator = new TemplateCommentaryGenerator();
    }
    this.eventPublisher = options.eventPublisher ?? matchEventPublisher;
    this.maxQueueSize = options.maxQueueSize ?? env.aiCommentaryQueueSize;
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? env.aiCommentaryMaxConcurrent);
  }

  getQueueDepth(): number {
    return this.queue.length;
  }

  enqueue(matchId: string, seq: number): boolean {
    if (this.stopped) return false;
    const key = `${matchId}:${seq}`;
    if (this.inFlightKeys.has(key)) return false;
    if (this.queue.length >= this.maxQueueSize) {
      // Bound memory strictly — drop oldest excess item when overloaded.
      return false;
    }

    this.inFlightKeys.add(key);
    this.queue.push({ matchId, seq });
    this.drain();
    return true;
  }

  async recoverPending(matchId: string, limit = 15): Promise<number> {
    if (this.stopped) return 0;
    const seqs = await this.repository.getPendingBallSeqs(matchId, limit);
    let queued = 0;
    for (const seq of seqs) {
      if (this.enqueue(matchId, seq)) {
        queued += 1;
      }
    }
    return queued;
  }

  stop(): void {
    this.stopped = true;
    this.shutdownController.abort();
    this.queue.length = 0;
  }

  private drain(): void {
    while (!this.stopped && this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next) break;
      this.activeCount += 1;
      void this.processOne(next.matchId, next.seq).finally(() => {
        this.activeCount = Math.max(0, this.activeCount - 1);
        this.inFlightKeys.delete(`${next.matchId}:${next.seq}`);
        this.drain();
      });
    }
  }

  private async processOne(matchId: string, seq: number): Promise<void> {
    try {
      const ctx = await this.repository.getBallContextBySeq(matchId, seq);
      if (!ctx || this.stopped) return;

      const existing = await this.repository.getExistingByBallId(ctx.ballId);
      if (existing) {
        return;
      }

      // Generate commentary strictly outside any database transaction.
      const generated = await this.generator.generate(ctx, {
        signal: this.shutdownController.signal,
      });
      if (this.stopped) return;

      const { saved } = await this.repository.saveIfMissing(
        ctx,
        generated.content,
        generated.provider,
      );

      const event: CommentaryEvent = {
        type: 'commentary',
        matchId: saved.matchId,
        cycleNumber: saved.cycleNumber,
        innings: saved.innings,
        seq: saved.seq,
        commentary: {
          content: saved.content,
          provider: saved.provider,
          isAiGenerated: saved.isAiGenerated,
          source: saved.source,
          createdAt: saved.createdAt,
        },
      };
      this.eventPublisher.publish(event);
    } catch (error) {
      console.error(
        `[commentary] Failed to process seq=${seq}:`,
        error instanceof Error ? error.message : 'Unknown error',
      );
    }
  }
}

export function createCommentaryControllerDeps(
  repository: CommentaryRepository = createPrismaCommentaryRepository(),
) {
  return {
    async listByMatch(matchId: string, since?: number, limit = 50): Promise<PersistedCommentaryDTO[]> {
      return repository.getByMatch({ matchId, since, limit });
    },
  };
}

export function ballEventMatchesCommentary(ball: BallEventDTO, commentary: CommentaryEvent): boolean {
  return ball.matchId === commentary.matchId && ball.seq === commentary.seq;
}
