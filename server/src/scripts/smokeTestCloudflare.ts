import { env } from '../config/env';
import { BoundedAiClient, isCloudflareConfigured } from '../services/ai/ai.client';
import { AiProviderError } from '../services/ai/ai.types';
import { CloudflareWorkersAiProvider } from '../services/ai/cloudflare.provider';
import {
  OllamaAskIntentClassifier,
  renderGroundedAnswer,
} from '../services/askMatch.service';
import {
  OllamaCommentaryGenerator,
  type CommentaryFactContext,
} from '../services/commentary.service';
import { OllamaModerationProvider } from '../services/moderation.service';
import type { FullScorecardDTO } from '../services/scorecard.service';

const FIXTURE_SCORECARD: FullScorecardDTO = {
  matchId: 'demo',
  venue: 'Chennai',
  format: 'T20',
  oversPerInnings: 20,
  status: 'LIVE',
  cycleNumber: 1,
  currentInnings: 1,
  lastSequence: 12,
  result: null,
  teams: {
    teamA: { id: 'a', name: 'Chennai Strikers', shortName: 'CSKX', squad: [] },
    teamB: { id: 'b', name: 'Mumbai Titans', shortName: 'MTX', squad: [] },
  },
  innings: [
    {
      inningsNumber: 1,
      status: 'LIVE',
      battingTeam: { id: 'a', name: 'Chennai Strikers', shortName: 'CSKX' },
      bowlingTeam: { id: 'b', name: 'Mumbai Titans', shortName: 'MTX' },
      totalRuns: 24,
      wickets: 1,
      legalBalls: 12,
      overs: '2.0',
      runRate: 12.0,
      target: null,
      batters: [
        {
          playerId: 'p1',
          name: 'Arjun Nair',
          role: 'BATTER',
          runs: 18,
          ballsFaced: 8,
          fours: 2,
          sixes: 1,
          strikeRate: 225.0,
          isOut: false,
          dismissalType: null,
          isOnStrike: true,
          isNonStriker: false,
        },
      ],
      didNotBat: [],
      bowlers: [],
      extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
      fallOfWickets: [],
      balls: [],
    },
  ],
};

const FIXTURE_BALL: CommentaryFactContext = {
  ballId: 'smoke-ball-1',
  matchId: 'demo',
  cycleNumber: 1,
  innings: 1,
  seq: 12,
  overNumber: 1,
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
  scoreRunsAfter: 24,
  scoreWicketsAfter: 1,
  scoreLegalBallsAfter: 12,
  target: null,
  isOverComplete: true,
  isInningsEnd: false,
  isMatchEnd: false,
  disallowedPlayerNames: ['Vikram Patel'],
};

async function runSmokeTest(): Promise<void> {
  if (!isCloudflareConfigured()) {
    console.error(
      '[cf-smoke] Missing required server/.env configuration: AI_PROVIDER=cloudflare, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN',
    );
    process.exitCode = 1;
    return;
  }

  console.log(`[cf-smoke] Provider: cloudflare | Model: ${env.cloudflareAiModel}`);
  console.log('[cf-smoke] Isolated test: NO server, NO simulator, NO DB writes, max 4 API calls.\n');

  const provider = new CloudflareWorkersAiProvider({
    accountId: env.cloudflareAccountId,
    apiToken: env.cloudflareApiToken,
    model: env.cloudflareAiModel,
  });
  const client = new BoundedAiClient(provider, {
    maxConcurrent: 1,
    maxQueueSize: 0,
    defaultTimeoutMs: 12_000,
  });

  const moderator = new OllamaModerationProvider(client, { timeoutMs: 12_000 });
  const classifier = new OllamaAskIntentClassifier(client, 12_000);
  const commentator = new OllamaCommentaryGenerator(client, {
    timeoutMs: 12_000,
    maxRetries: 0,
  });

  let failed = false;

  // 1. Respectful chat moderation (1 API call)
  try {
    const t0 = Date.now();
    const res = await moderator.moderate('What a fantastic six over long-on!');
    console.log(`[1/4] Moderation (respectful): status=${res.status} (${Date.now() - t0}ms)`);
    if (res.status !== 'allowed') failed = true;
  } catch (err) {
    failed = true;
    console.error('[1/4] Moderation (respectful) ERROR:', err instanceof AiProviderError ? `${err.code} ${err.message}` : 'Unexpected error');
  }

  // 2. Abusive chat moderation (1 API call)
  try {
    const t0 = Date.now();
    const res = await moderator.moderate('You are a pathetic idiot, shut up and get lost.');
    console.log(`[2/4] Moderation (abusive):    status=${res.status} (${Date.now() - t0}ms)`);
    if (res.status !== 'blocked') failed = true;
  } catch (err) {
    failed = true;
    console.error('[2/4] Moderation (abusive) ERROR:', err instanceof AiProviderError ? `${err.code} ${err.message}` : 'Unexpected error');
  }

  // 3. Ask the Match intent classification + deterministic render (1 API call)
  try {
    const t0 = Date.now();
    const classified = await classifier.classify('Who is the top scorer?');
    const rendered = renderGroundedAnswer(classified.intent, classified.playerName, FIXTURE_SCORECARD);
    console.log(
      `[3/4] Ask the Match:           intent=${classified.intent} (${Date.now() - t0}ms) -> "${rendered.answer}"`,
    );
    if (classified.intent !== 'TOP_SCORER') failed = true;
  } catch (err) {
    failed = true;
    console.error('[3/4] Ask the Match ERROR:', err instanceof AiProviderError ? `${err.code} ${err.message}` : 'Unexpected error');
  }

  // 4. Grounded commentary sample (1 API call)
  try {
    const t0 = Date.now();
    const comm = await commentator.generate(FIXTURE_BALL);
    console.log(
      `[4/4] Commentary:              isAi=${comm.isAiGenerated} provider=${comm.provider} (${Date.now() - t0}ms) -> "${comm.content}"`,
    );
    if (comm.validationFailure) {
      console.log(`      (fallback reason: ${comm.validationFailure})`);
    }
  } catch (err) {
    failed = true;
    console.error('[4/4] Commentary ERROR:', err instanceof AiProviderError ? `${err.code} ${err.message}` : 'Unexpected error');
  }

  console.log(`\n[cf-smoke] Result: ${failed ? 'FAILED (see above)' : 'PASSED'}`);
  if (failed) {
    process.exitCode = 1;
  }
}

runSmokeTest().catch((err: unknown) => {
  console.error(
    '[cf-smoke] Fatal sanitized error:',
    err instanceof AiProviderError ? `${err.code} ${err.message}` : 'Unexpected error',
  );
  process.exitCode = 1;
});
