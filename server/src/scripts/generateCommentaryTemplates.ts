import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { env } from '../config/env';
import { OllamaChatProvider } from '../services/ai/ollama.provider';
import {
  COMMENTARY_OUTCOME_KEYS,
  TEMPLATE_BANK_SCHEMA_VERSION,
  validateCommentaryTemplate,
  type CommentaryOutcomeKey,
} from '../services/commentary/templateBank';

const responseSchema = z.object({
  templates: z.array(z.string().trim().min(10).max(180)).min(1),
});

interface OutcomeSpec {
  key: CommentaryOutcomeKey;
  description: string;
  targetCount: number;
  requiredPlaceholders: string[];
}

const OUTCOME_SPECS: OutcomeSpec[] = [
  { key: 'dot', description: 'A dot ball (0 runs scored)', targetCount: 10, requiredPlaceholders: ['{striker}', '{bowler}'] },
  { key: 'single', description: 'A single (1 run scored)', targetCount: 10, requiredPlaceholders: ['{striker}', '{bowler}'] },
  { key: 'double', description: 'Two runs scored', targetCount: 10, requiredPlaceholders: ['{striker}', '{bowler}'] },
  { key: 'triple', description: 'Three runs scored', targetCount: 8, requiredPlaceholders: ['{striker}', '{bowler}'] },
  { key: 'four', description: 'Four runs scored (do NOT assume boundary)', targetCount: 10, requiredPlaceholders: ['{striker}', '{bowler}'] },
  { key: 'six', description: 'A six (6 runs scored)', targetCount: 10, requiredPlaceholders: ['{striker}', '{bowler}'] },
  { key: 'wide', description: 'A wide ball extra', targetCount: 8, requiredPlaceholders: ['{bowler}'] },
  { key: 'no_ball', description: 'A no-ball extra with free hit next', targetCount: 8, requiredPlaceholders: ['{bowler}'] },
  { key: 'no_ball_runs', description: 'A no-ball plus runs scored off the bat', targetCount: 6, requiredPlaceholders: ['{striker}', '{bowler}', '{totalRuns}'] },
  { key: 'bye', description: 'Bye extra runs conceded', targetCount: 6, requiredPlaceholders: ['{bowler}', '{extras}'] },
  { key: 'leg_bye', description: 'Leg-bye extra runs conceded', targetCount: 6, requiredPlaceholders: ['{bowler}', '{extras}'] },
  { key: 'wicket_bowled', description: 'Batter bowled out', targetCount: 8, requiredPlaceholders: ['{dismissed}', '{bowler}'] },
  { key: 'wicket_caught', description: 'Batter caught out', targetCount: 8, requiredPlaceholders: ['{dismissed}', '{bowler}'] },
  { key: 'wicket_lbw', description: 'Batter out LBW', targetCount: 6, requiredPlaceholders: ['{dismissed}', '{bowler}'] },
  { key: 'wicket_run_out', description: 'Batter run out', targetCount: 8, requiredPlaceholders: ['{dismissed}'] },
  { key: 'wicket_stumped', description: 'Batter stumped', targetCount: 6, requiredPlaceholders: ['{dismissed}', '{bowler}'] },
  { key: 'wicket_hit_wicket', description: 'Batter out hit wicket', targetCount: 4, requiredPlaceholders: ['{dismissed}'] },
  { key: 'wicket_generic', description: 'Generic wicket dismissal', targetCount: 4, requiredPlaceholders: ['{dismissed}'] },
  { key: 'over_end_suffix', description: 'Short suffix noting end of completed over', targetCount: 5, requiredPlaceholders: ['{completedOver}'] },
  { key: 'innings_end_suffix', description: 'Short suffix noting end of innings', targetCount: 4, requiredPlaceholders: ['{battingTeam}', '{score}'] },
  { key: 'match_end_suffix', description: 'Short suffix noting match completion', targetCount: 4, requiredPlaceholders: ['{score}'] },
];

const OUTPUT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    templates: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: ['templates'],
  additionalProperties: false,
};

async function generateForOutcome(
  provider: OllamaChatProvider,
  spec: OutcomeSpec,
): Promise<{ accepted: string[]; rejected: number }> {
  const accepted: string[] = [];
  const seen = new Set<string>();
  let rejected = 0;

  for (let round = 0; round < 3 && accepted.length < spec.targetCount; round += 1) {
    const needed = Math.max(4, spec.targetCount - accepted.length + 2);
    const system = [
      'You are writing reusable English cricket commentary templates for Krikbuzz Live.',
      `Generate ${needed} varied, natural, concise single-sentence templates for: ${spec.description}.`,
      `Allowed placeholders ONLY: {striker}, {bowler}, {dismissed}, {runs}, {extras}, {totalRuns}, {score}, {overOrd}, {ballOrd}, {completedOver}, {battingTeam}, {bowlingTeam}, {wicketType}.`,
      `Every template MUST include: ${spec.requiredPlaceholders.join(', ')}.`,
      'STRICT RULES:',
      '- NEVER include raw digits (0-9). Use placeholders instead.',
      '- NEVER mention shot directions, fielding positions, bowling types (yorker/bouncer/googly), weather, crowd reactions, or milestones.',
      '- Do NOT write "boundary" for fours.',
      '- Return strictly JSON: {"templates":["..."]}',
    ].join('\n');

    const res = await provider.chat({
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: `Generate ${needed} unique templates for outcome "${spec.key}".` },
      ],
      temperature: 0.7,
      maxTokens: 600,
      think: false,
      format: OUTPUT_JSON_SCHEMA,
    });

    let parsed: unknown;
    try {
      parsed = JSON.parse(res.content);
    } catch {
      rejected += 1;
      continue;
    }
    const valid = responseSchema.safeParse(parsed);
    if (!valid.success) {
      rejected += 1;
      continue;
    }

    for (const raw of valid.data.templates) {
      const cleaned = raw.trim();
      const norm = cleaned.toLowerCase();
      if (seen.has(norm)) continue;
      if (spec.requiredPlaceholders.some((ph) => !cleaned.includes(ph))) {
        rejected += 1;
        continue;
      }
      const check = validateCommentaryTemplate(cleaned, spec.key);
      if (!check.valid) {
        rejected += 1;
        continue;
      }
      seen.add(norm);
      accepted.push(cleaned);
      if (accepted.length >= spec.targetCount) break;
    }
  }

  return { accepted, rejected };
}

async function run(): Promise<void> {
  const model = env.ollamaModel;
  const provider = new OllamaChatProvider({
    baseUrl: env.ollamaBaseUrl,
    model,
  });

  console.log(`[gen-templates] Generating LLM commentary template bank via local Ollama (${model})...`);
  console.log('[gen-templates] Zero Cloudflare quota used. Zero DB writes.\n');

  const templates: Record<string, string[]> = {};
  let totalAccepted = 0;
  let totalRejected = 0;

  for (const spec of OUTCOME_SPECS) {
    const { accepted, rejected } = await generateForOutcome(provider, spec);
    templates[spec.key] = accepted;
    totalAccepted += accepted.length;
    totalRejected += rejected;
    console.log(
      `  ${spec.key.padEnd(20)} accepted=${String(accepted.length).padStart(2)}/${spec.targetCount} rejected=${rejected}`,
    );
  }

  // Ensure every COMMENTARY_OUTCOME_KEYS entry exists cleanly.
  for (const key of COMMENTARY_OUTCOME_KEYS) {
    if (!templates[key]) templates[key] = [];
  }

  const bank = {
    schemaVersion: TEMPLATE_BANK_SCHEMA_VERSION,
    version: '1.0.0',
    model,
    generationMethod: 'ollama-offline-structured-json' as const,
    generatedAt: new Date().toISOString(),
    templates,
  };

  const outPath = path.resolve(__dirname, '../services/commentary/templateBank.generated.ts');
  const fileContent = [
    '// AUTO-GENERATED OFFLINE by server/src/scripts/generateCommentaryTemplates.ts',
    `// Model: ${bank.model} | Method: ${bank.generationMethod} | Generated: ${bank.generatedAt}`,
    "import type { CommentaryTemplateBank } from './templateBank';",
    '',
    `export const GENERATED_TEMPLATE_BANK: CommentaryTemplateBank = ${JSON.stringify(bank, null, 2)};`,
    '',
  ].join('\n');

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, fileContent, 'utf8');

  console.log(`\n[gen-templates] DONE: ${totalAccepted} validated templates saved, ${totalRejected} rejected.`);
  console.log(`[gen-templates] Output: ${outPath}`);
}

run().catch((err: unknown) => {
  console.error('[gen-templates] FAILED:', err instanceof Error ? err.message : 'Unknown error');
  process.exitCode = 1;
});
