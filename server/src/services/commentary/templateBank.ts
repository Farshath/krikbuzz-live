import crypto from 'node:crypto';
import { z } from 'zod';
import type { WicketType } from '../../generated/prisma/client';
import type { CommentaryFactContext } from '../commentary.service';

export const TEMPLATE_BANK_SCHEMA_VERSION = 1;

export const COMMENTARY_OUTCOME_KEYS = [
  'dot',
  'single',
  'double',
  'triple',
  'four',
  'six',
  'wide',
  'no_ball',
  'no_ball_runs',
  'bye',
  'leg_bye',
  'wicket_bowled',
  'wicket_caught',
  'wicket_lbw',
  'wicket_run_out',
  'wicket_stumped',
  'wicket_hit_wicket',
  'wicket_generic',
  'over_end_suffix',
  'innings_end_suffix',
  'match_end_suffix',
] as const;

export type CommentaryOutcomeKey = (typeof COMMENTARY_OUTCOME_KEYS)[number];

export const ALLOWED_PLACEHOLDERS = [
  'striker',
  'bowler',
  'dismissed',
  'runs',
  'extras',
  'totalRuns',
  'score',
  'overOrd',
  'ballOrd',
  'completedOver',
  'battingTeam',
  'bowlingTeam',
  'wicketType',
] as const;

export type AllowedPlaceholder = (typeof ALLOWED_PLACEHOLDERS)[number];

const ALLOWED_PLACEHOLDER_SET = new Set<string>(ALLOWED_PLACEHOLDERS);

export const FORBIDDEN_TEMPLATE_WORDS = [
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
  'sweep',
  'hook shot',
  'pull shot',
  'upper cut',
  'scoop',
  'yorker',
  'bouncer',
  'googly',
  'doosra',
  'slower ball',
  'full toss',
  'rain',
  'sunny',
  'cloudy',
  'breeze',
  'crowd',
  'stadium roar',
  'standing ovation',
  'packed house',
  'fans go wild',
  'electrifying',
  'thunderous',
  'half-century',
  'half century',
  'century',
  'hat-trick',
  'hat trick',
  'five-for',
  'fifer',
  'mauling',
  'keeper',
  'wicketkeeper',
];

export const commentaryTemplateBankSchema = z.object({
  schemaVersion: z.number().int().positive(),
  version: z.string().trim().min(1),
  model: z.string().trim().min(1),
  generationMethod: z.enum([
    'ollama-offline-structured-json',
    'llm-generated-and-edited',
  ]),
  generatedAt: z.string().trim().min(1),
  editorialNote: z.string().trim().min(1).optional(),
  templates: z.record(z.string(), z.array(z.string().trim().min(8).max(200))),
});

export type CommentaryTemplateBank = z.infer<typeof commentaryTemplateBankSchema>;

export function toOrdinalLabel(n: number): string {
  const safe = Math.max(1, Math.floor(n));
  const mod100 = safe % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${safe}th`;
  switch (safe % 10) {
    case 1:
      return `${safe}st`;
    case 2:
      return `${safe}nd`;
    case 3:
      return `${safe}rd`;
    default:
      return `${safe}th`;
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasDuplicatePlaceholder(template: string, token: AllowedPlaceholder): boolean {
  const matches = template.match(new RegExp(`\\{${token}\\}`, 'g'));
  return (matches?.length ?? 0) > 1;
}

/**
 * Strictly validates a single reusable commentary template against outcome-specific
 * cricket semantics, placeholder allowlists, and forbidden unsupported claims.
 *
 * NOTE: Automated validation catches structural and known semantic errors; it cannot
 * guarantee zero hallucinations on arbitrary free-form LLM text without review.
 */
export function validateCommentaryTemplate(
  template: string,
  outcome: CommentaryOutcomeKey,
): { valid: boolean; reason?: string } {
  const trimmed = template.trim();
  if (trimmed.length < 10 || trimmed.length > 180) {
    return { valid: false, reason: 'Template length outside 10-180 chars' };
  }
  if (/[\r\n<>]/.test(trimmed)) {
    return { valid: false, reason: 'Template contains newlines or angle brackets' };
  }

  const isWicketOutcome = outcome.startsWith('wicket_');
  const isSuffixOutcome = outcome.endsWith('_suffix');

  // Validate all {placeholder} tokens belong to the strict allowlist.
  const tokens: string[] = [];
  for (const match of trimmed.matchAll(/\{([a-zA-Z0-9_]+)\}/g)) {
    const token = match[1];
    if (!ALLOWED_PLACEHOLDER_SET.has(token)) {
      return { valid: false, reason: `Unsupported placeholder: {${token}}` };
    }
    if (token === 'dismissed' && !isWicketOutcome) {
      return { valid: false, reason: 'Template uses {dismissed} on a non-wicket outcome' };
    }
    tokens.push(token);
  }

  // Reject stray unmatched braces.
  const withoutValidTokens = trimmed.replace(/\{[a-zA-Z0-9_]+\}/g, '');
  if (/[{}]/.test(withoutValidTokens)) {
    return { valid: false, reason: 'Malformed brace syntax' };
  }

  // Prevent duplicated player name placeholders in a single line.
  for (const p of ['striker', 'bowler', 'dismissed'] as const) {
    if (hasDuplicatePlaceholder(trimmed, p)) {
      return { valid: false, reason: `Duplicate {${p}} placeholder` };
    }
  }

  // Disallow awkward articles before player names.
  if (/\b(a|an|the)\s+\{(striker|bowler|dismissed)\}/i.test(trimmed)) {
    return { valid: false, reason: 'Awkward article before player placeholder' };
  }

  const lower = withoutValidTokens.toLowerCase();
  for (const word of FORBIDDEN_TEMPLATE_WORDS) {
    if (new RegExp(`\\b${escapeRegExp(word)}\\b`, 'i').test(lower)) {
      return { valid: false, reason: `Contains forbidden unsupported phrase: ${word}` };
    }
  }

  // Disallow bare numeric digits (all numbers must come from placeholders).
  if (/\d/.test(withoutValidTokens)) {
    return { valid: false, reason: 'Template contains hardcoded digit' };
  }

  // Non-wicket outcomes must never mention dismissals or wickets.
  if (!isWicketOutcome && !isSuffixOutcome) {
    if (
      /\b(wicket|wickets|dismissed|dismissal|caught|bowled out|lbw|stumped|run out|ran out|was out|being out|to be out|out for|took .* out|hitting a out)\b/i.test(
        lower,
      )
    ) {
      return { valid: false, reason: 'Non-wicket outcome mentions a dismissal or wicket' };
    }
  }

  // Dot balls cannot claim any runs.
  if (outcome === 'dot') {
    if (
      /\b(single|double|triple|two runs|three runs|four runs|six runs|scored a|scores|adds|collects)\b/i.test(
        lower,
      )
    ) {
      return { valid: false, reason: 'Dot ball template claims runs were scored' };
    }
    if (tokens.includes('runs') || tokens.includes('extras') || tokens.includes('totalRuns')) {
      return { valid: false, reason: 'Dot ball template should not interpolate run counts' };
    }
  }

  // Byes and leg-byes are extras, never credited to the batter.
  if (outcome === 'bye' || outcome === 'leg_bye') {
    if (tokens.includes('striker') || tokens.includes('runs')) {
      return { valid: false, reason: 'Bye/leg-bye template must not credit runs to the batter' };
    }
  }

  // Do not claim boundary unconditionally on four.
  if (outcome === 'four' && /\bboundary\b/i.test(lower)) {
    return { valid: false, reason: 'Avoid claiming boundary unconditionally' };
  }

  // Wicket-specific attribution rules.
  if (isWicketOutcome && !tokens.includes('dismissed')) {
    return { valid: false, reason: 'Wicket template must identify {dismissed}' };
  }
  if (outcome === 'wicket_run_out') {
    if (tokens.includes('bowler')) {
      return { valid: false, reason: 'Run-out template must not credit {bowler}' };
    }
  }
  if (outcome === 'wicket_stumped') {
    if (/\bstumped by\s+\{bowler\}/i.test(trimmed)) {
      return { valid: false, reason: 'Stumping must not claim the bowler stumped the batter' };
    }
  }
  if (outcome === 'wicket_caught') {
    if (/\{bowler\}\s+caught/i.test(trimmed) || /\bcaught by\s+\{bowler\}/i.test(trimmed)) {
      return { valid: false, reason: 'Caught template must not claim the bowler took the catch' };
    }
  }
  if (outcome === 'wicket_lbw') {
    if (/\b(caught|run out|ran out|stumped|hit wicket)\b/i.test(lower)) {
      return { valid: false, reason: 'LBW template mentions a conflicting dismissal type' };
    }
  }
  if (outcome === 'wicket_bowled') {
    if (/\b(caught|lbw|run out|ran out|stumped|hit wicket)\b/i.test(lower)) {
      return { valid: false, reason: 'Bowled template mentions a conflicting dismissal type' };
    }
  }

  // Regular delivery outcomes must not claim over/innings/match completion.
  if (!isSuffixOutcome) {
    if (
      /\b(final ball|last ball|ending the over|over completed|over complete|next over|completing over|finishing over|victory|remained tied|not completed|not dismissed|not run out|concluded|finished the innings)\b/i.test(
        lower,
      )
    ) {
      return { valid: false, reason: 'Delivery template claims unsupported over/match state' };
    }
  }

  // Innings end can happen via overs or target chase — do not assume a wicket fell.
  if (outcome === 'innings_end_suffix' && /\b(wicket|bowler|dismissed)\b/i.test(lower)) {
    return { valid: false, reason: 'Innings-end suffix must not assume a wicket ended the innings' };
  }

  return { valid: true };
}

export function resolveOutcomeKey(ctx: CommentaryFactContext): CommentaryOutcomeKey {
  if (ctx.isWicket) {
    const byType: Partial<Record<WicketType, CommentaryOutcomeKey>> = {
      BOWLED: 'wicket_bowled',
      CAUGHT: 'wicket_caught',
      LBW: 'wicket_lbw',
      RUN_OUT: 'wicket_run_out',
      STUMPED: 'wicket_stumped',
      HIT_WICKET: 'wicket_hit_wicket',
    };
    return (ctx.wicketType && byType[ctx.wicketType]) || 'wicket_generic';
  }
  if (ctx.extraType === 'WIDE') return 'wide';
  if (ctx.extraType === 'NO_BALL') return ctx.batterRuns > 0 ? 'no_ball_runs' : 'no_ball';
  if (ctx.extraType === 'BYE') return 'bye';
  if (ctx.extraType === 'LEG_BYE') return 'leg_bye';
  if (ctx.batterRuns === 6) return 'six';
  if (ctx.batterRuns === 4) return 'four';
  if (ctx.batterRuns === 3) return 'triple';
  if (ctx.batterRuns === 2) return 'double';
  if (ctx.batterRuns === 1) return 'single';
  return 'dot';
}

function deterministicIndex(seed: string, length: number): number {
  const digest = crypto.createHash('sha256').update(seed).digest();
  const value = digest.readUInt32BE(0);
  return value % Math.max(1, length);
}

function formatWicketWord(wicketType: WicketType | null): string {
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

export function bindTemplateSlots(template: string, ctx: CommentaryFactContext): string {
  const values: Record<AllowedPlaceholder, string> = {
    striker: ctx.strikerName,
    bowler: ctx.bowlerName,
    dismissed: ctx.dismissedPlayerName ?? ctx.strikerName,
    runs: String(ctx.batterRuns),
    extras: String(ctx.extraRuns),
    totalRuns: String(ctx.totalRuns),
    score: `${ctx.scoreRunsAfter}/${ctx.scoreWicketsAfter}`,
    overOrd: toOrdinalLabel(ctx.overNumber + 1),
    ballOrd: toOrdinalLabel(ctx.ballNumber),
    completedOver: String(ctx.overNumber + 1),
    battingTeam: ctx.battingTeamName,
    bowlingTeam: ctx.bowlingTeamName,
    wicketType: formatWicketWord(ctx.wicketType),
  };

  return template
    .replace(/\{([a-zA-Z0-9_]+)\}/g, (_full, key: string) => {
      if (key in values) {
        return values[key as AllowedPlaceholder];
      }
      return '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export interface RenderedTemplateCommentary {
  content: string;
  provider: string;
  source: 'ai_template';
  isAiGenerated: false;
  outcomeKey: CommentaryOutcomeKey;
  templateIndex: number;
}

/**
 * Renders deterministic, replay-stable commentary from a curated template bank.
 * Same `(matchId, cycleNumber, innings, seq, bankVersion)` ALWAYS picks the same variation.
 * Concise delivery lines avoid repeating score/over already shown in the dashboard.
 */
export function renderFromTemplateBank(
  ctx: CommentaryFactContext,
  bank: CommentaryTemplateBank,
  explicitIndex?: number,
): RenderedTemplateCommentary | null {
  const key = resolveOutcomeKey(ctx);
  const candidates = bank.templates[key];
  if (!candidates || candidates.length === 0) {
    return null;
  }

  const seed = `${ctx.matchId}:${ctx.cycleNumber}:${ctx.innings}:${ctx.seq}:${bank.version}:${key}`;
  const idx =
    explicitIndex !== undefined
      ? Math.abs(explicitIndex) % candidates.length
      : deterministicIndex(seed, candidates.length);
  let text = bindTemplateSlots(candidates[idx], ctx);

  // Append concise simultaneous extra note if a wicket also included extras (e.g., wide + stumped).
  if (ctx.isWicket && ctx.extraType !== 'NONE' && ctx.extraRuns > 0) {
    const extraLabel =
      ctx.extraType === 'WIDE'
        ? 'wide'
        : ctx.extraType === 'NO_BALL'
          ? 'no-ball'
          : ctx.extraType === 'BYE'
            ? 'bye'
            : 'leg-bye';
    text = `${text} Also ${ctx.extraRuns} ${extraLabel} extra added.`;
  }

  // Append lifecycle suffix cleanly only when the event actually occurs.
  const suffixKey: CommentaryOutcomeKey | null = ctx.isMatchEnd
    ? 'match_end_suffix'
    : ctx.isInningsEnd
      ? 'innings_end_suffix'
      : ctx.isOverComplete
        ? 'over_end_suffix'
        : null;

  if (suffixKey) {
    const suffixList = bank.templates[suffixKey];
    if (suffixList && suffixList.length > 0) {
      const sIdx = deterministicIndex(`${seed}:suffix`, suffixList.length);
      const suffixText = bindTemplateSlots(suffixList[sIdx], ctx);
      const scoreToken = `${ctx.scoreRunsAfter}/${ctx.scoreWicketsAfter}`;
      const avoidsDuplicateScore =
        !text.includes(scoreToken) || !suffixText.includes(scoreToken);
      if (avoidsDuplicateScore && suffixText.length > 0) {
        text = `${text} ${suffixText}`.trim();
      }
    }
  }

  const methodTag =
    bank.generationMethod === 'llm-generated-and-edited' ? 'llm-template-edited' : 'llm-template';

  return {
    content: text.trim(),
    provider: `${methodTag}:${bank.model}:v${bank.version}`,
    source: 'ai_template',
    isAiGenerated: false,
    outcomeKey: key,
    templateIndex: idx,
  };
}
