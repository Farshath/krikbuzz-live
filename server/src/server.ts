import http from 'node:http';
import { createApp } from './app';
import { disconnectDatabase, getPrismaClient } from './config/database';
import { env } from './config/env';
import { isOllamaConfigured, logAiStartupDiagnostics, warmupOllamaModel } from './services/ai/ai.client';
import { CommentaryWorker } from './services/commentary.service';
import { InningsSummaryService } from './services/inningsSummary.service';
import { createPredictionService } from './services/prediction.service';
import { PushNotificationService } from './services/push.service';
import { createSimulatorService } from './services/simulator.service';
import { matchEventPublisher } from './simulator/matchEvents';
import { SimulatorScheduler } from './simulator/simulatorScheduler';
import { attachWebSocketServer } from './websocket/websocketServer';

const DEMO_MATCH_ID = 'demo';

interface ServerGlobals {
  __krikbuzzDemoScheduler?: SimulatorScheduler;
  __krikbuzzPredictionUnsub?: () => void;
  __krikbuzzCommentaryUnsub?: () => void;
  __krikbuzzCommentaryWorker?: CommentaryWorker;
}
const globalForScheduler = globalThis as unknown as ServerGlobals;

const app = createApp();

// Using Node's HTTP server allows attaching native WebSocket (ws) support on the same port.
const server = http.createServer(app);
const wsHub = attachWebSocketServer(server);
const predictionService = createPredictionService();
const inningsSummaryService = new InningsSummaryService({
  getActiveViewerCount: () => wsHub.getStats().totalConnections,
});
const pushNotificationService = new PushNotificationService({
  async resolveBattingTeamName(ball) {
    const prisma = getPrismaClient();
    const inn = await prisma.innings.findFirst({
      where: {
        inningsNumber: ball.innings,
        matchCycle: { matchId: ball.matchId, cycleNumber: ball.cycleNumber },
      },
      select: { battingTeam: { select: { name: true } } },
    });
    return inn?.battingTeam.name ?? null;
  },
});

// Clean up any stale commentary worker across hot reloads.
if (globalForScheduler.__krikbuzzCommentaryUnsub) {
  globalForScheduler.__krikbuzzCommentaryUnsub();
}
if (globalForScheduler.__krikbuzzCommentaryWorker) {
  globalForScheduler.__krikbuzzCommentaryWorker.stop();
}
const commentaryWorker =
  env.simulatorEnabled && !env.isTest
    ? new CommentaryWorker({
        getActiveViewerCount: () => wsHub.getStats().totalConnections,
      })
    : null;
globalForScheduler.__krikbuzzCommentaryWorker = commentaryWorker ?? undefined;

if (commentaryWorker) {
  globalForScheduler.__krikbuzzCommentaryUnsub = matchEventPublisher.subscribe((event) => {
    if (event.type === 'ball') {
      // Strictly non-blocking enqueue — never delays simulator or ball WebSocket broadcast.
      commentaryWorker.enqueue(event.matchId, event.seq);
    }
  });
}

// Attach ONE shared post-commit listener to score completed overs and finalize innings
// WITHOUT adding any database work inside the simulator's FOR UPDATE ball transaction.
if (globalForScheduler.__krikbuzzPredictionUnsub) {
  globalForScheduler.__krikbuzzPredictionUnsub();
}
globalForScheduler.__krikbuzzPredictionUnsub = matchEventPublisher.subscribe((event) => {
  if (event.type === 'ball' && event.isWicket) {
    void pushNotificationService.notifyWicket(event).catch(() => {
      // Never log subscription endpoints or keys; push errors never affect simulator.
    });
  }
  if (event.type === 'ball' && event.isLegal && event.scoreAfter.legalBalls > 0 && event.scoreAfter.legalBalls % 6 === 0) {
    const completedOver = event.scoreAfter.legalBalls / 6;
    void predictionService
      .scoreCompletedOver({ matchId: event.matchId, innings: event.innings, over: completedOver })
      .catch((err) => {
        console.error(
          '[predictions] Failed to score completed over:',
          err instanceof Error ? err.message : 'Unknown error',
        );
      });
  } else if (event.type === 'innings_end') {
    void predictionService
      .finalizeInningsPredictions({ matchId: event.matchId, innings: event.innings })
      .catch((err) => {
        console.error(
          '[predictions] Failed to finalize innings predictions:',
          err instanceof Error ? err.message : 'Unknown error',
        );
      });
    // Non-blocking async summary generation after delivery commit.
    void inningsSummaryService
      .generateForCompletedInnings({
        matchId: event.matchId,
        cycleNumber: event.cycleNumber,
        inningsNumber: event.innings,
      })
      .catch((err) => {
        console.error(
          '[innings-summary] Failed to generate summary:',
          err instanceof Error ? err.message : 'Unknown error',
        );
      });
  }
});

let scheduler: SimulatorScheduler | null = null;
let warmupController: AbortController | null = null;

function startDemoSimulator(): void {
  if (!env.simulatorEnabled) {
    console.log('[simulator] Automatic simulation disabled (SIMULATOR_ENABLED=false or test mode).');
    return;
  }

  // Stop any stale timer retained across hot reloads so duplicate timers never run.
  if (globalForScheduler.__krikbuzzDemoScheduler) {
    globalForScheduler.__krikbuzzDemoScheduler.stop();
  }

  const simulatorService = createSimulatorService();
  scheduler = new SimulatorScheduler({
    matchId: DEMO_MATCH_ID,
    intervalMs: env.simulatorIntervalMs,
    tick: async () => {
      const ball = await simulatorService.simulateOneDelivery(DEMO_MATCH_ID);
      console.log(
        `[simulator] seq=${ball.seq} cycle=${ball.cycleNumber} inn=${ball.innings} ${ball.over}.${ball.ball} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs})`,
      );
    },
    onTickMeasured: (elapsedMs) => {
      if (elapsedMs !== null && elapsedMs > 3000) {
        console.warn(
          `[simulator] Notice: committed delivery interval was ${elapsedMs}ms (>3000ms target).`,
        );
      }
    },
    onError: (error) => {
      console.error(
        '[simulator] Delivery tick failed (will retry):',
        error instanceof Error ? error.message : 'Unknown error',
      );
    },
  });

  globalForScheduler.__krikbuzzDemoScheduler = scheduler;
  scheduler.start(0);
  console.log(
    `[simulator] Always-live demo simulator started (match="${DEMO_MATCH_ID}", interval=${env.simulatorIntervalMs}ms).`,
  );
}

server.listen(env.port, env.host, () => {
  console.log(`[server] Krikbuzz Live API listening on http://${env.host}:${env.port}`);
  console.log(`[server] WebSocket endpoint ready at ws://${env.host}:${env.port}/ws?matchId=demo&since=0`);
  console.log(`[server] Environment: ${env.nodeEnv}`);
  console.log(`[server] Allowed origins: ${env.allowedOrigins.join(', ')}`);
  logAiStartupDiagnostics();
  void predictionService.recoverPendingPredictions(DEMO_MATCH_ID).catch((err) => {
    console.error(
      '[predictions] Startup recovery skipped:',
      err instanceof Error ? err.message : 'Unknown error',
    );
  });
  if (isOllamaConfigured() && !env.isTest) {
    warmupController = new AbortController();
    void warmupOllamaModel({ timeoutMs: 25_000, signal: warmupController.signal }).then((res) => {
      if (res.ok) {
        console.log(`[ai] Local moderation model warmed up in ${res.durationMs}ms.`);
      } else {
        console.warn(
          `[ai] Local moderation warm-up skipped (${res.errorCode ?? 'UNKNOWN'}) after ${res.durationMs}ms.`,
        );
      }
      if (commentaryWorker) {
        void commentaryWorker.recoverPending(DEMO_MATCH_ID, 10).catch((err) => {
          console.error(
            '[commentary] Startup recovery skipped:',
            err instanceof Error ? err.message : 'Unknown error',
          );
        });
      }
    });
  } else if (commentaryWorker) {
    void commentaryWorker.recoverPending(DEMO_MATCH_ID, 10).catch((err) => {
      console.error(
        '[commentary] Startup recovery skipped:',
        err instanceof Error ? err.message : 'Unknown error',
      );
    });
  }
  startDemoSimulator();
});

let isShuttingDown = false;

function shutdown(signal: string): void {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  console.log(`[server] Received ${signal}. Stopping simulator and closing HTTP server...`);

  if (warmupController) {
    warmupController.abort();
    warmupController = null;
  }
  if (scheduler) {
    scheduler.stop();
    scheduler = null;
  }
  if (globalForScheduler.__krikbuzzDemoScheduler) {
    globalForScheduler.__krikbuzzDemoScheduler.stop();
    globalForScheduler.__krikbuzzDemoScheduler = undefined;
  }
  if (globalForScheduler.__krikbuzzPredictionUnsub) {
    globalForScheduler.__krikbuzzPredictionUnsub();
    globalForScheduler.__krikbuzzPredictionUnsub = undefined;
  }
  if (globalForScheduler.__krikbuzzCommentaryUnsub) {
    globalForScheduler.__krikbuzzCommentaryUnsub();
    globalForScheduler.__krikbuzzCommentaryUnsub = undefined;
  }
  if (globalForScheduler.__krikbuzzCommentaryWorker) {
    globalForScheduler.__krikbuzzCommentaryWorker.stop();
    globalForScheduler.__krikbuzzCommentaryWorker = undefined;
  }

  const forceExitTimer = setTimeout(() => {
    console.error('[server] Forced shutdown after timeout.');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  server.close((err) => {
    void (async () => {
      try {
        await wsHub.close();
      } catch (wsErr) {
        console.error(
          '[server] Error while closing WebSocket hub:',
          wsErr instanceof Error ? wsErr.message : 'Unknown error',
        );
      }

      try {
        await disconnectDatabase();
      } catch (dbErr) {
        console.error(
          '[server] Error while closing database pool:',
          dbErr instanceof Error ? dbErr.message : 'Unknown error',
        );
      }

      if (err) {
        console.error('[server] Error while closing HTTP server:', err.message);
        process.exit(1);
      }
      console.log('[server] HTTP server closed cleanly.');
      process.exit(0);
    })();
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error(
    '[server] Unhandled promise rejection:',
    reason instanceof Error ? reason.message : 'Unknown error',
  );
});
