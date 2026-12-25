import http from 'node:http';
import { createApp } from './app';
import { disconnectDatabase } from './config/database';
import { env } from './config/env';
import { createSimulatorService } from './services/simulator.service';
import { SimulatorScheduler } from './simulator/simulatorScheduler';
import { attachWebSocketServer } from './websocket/websocketServer';

const DEMO_MATCH_ID = 'demo';

interface ServerGlobals {
  __krikbuzzDemoScheduler?: SimulatorScheduler;
}
const globalForScheduler = globalThis as unknown as ServerGlobals;

const app = createApp();

// Using Node's HTTP server allows attaching native WebSocket (ws) support on the same port.
const server = http.createServer(app);
const wsHub = attachWebSocketServer(server);

let scheduler: SimulatorScheduler | null = null;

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

server.listen(env.port, () => {
  console.log(`[server] Krikbuzz Live API listening on http://localhost:${env.port}`);
  console.log(`[server] WebSocket endpoint ready at ws://localhost:${env.port}/ws?matchId=demo&since=0`);
  console.log(`[server] Environment: ${env.nodeEnv}`);
  console.log(`[server] Allowed origins: ${env.allowedOrigins.join(', ')}`);
  startDemoSimulator();
});

let isShuttingDown = false;

function shutdown(signal: string): void {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  console.log(`[server] Received ${signal}. Stopping simulator and closing HTTP server...`);

  if (scheduler) {
    scheduler.stop();
    scheduler = null;
  }
  if (globalForScheduler.__krikbuzzDemoScheduler) {
    globalForScheduler.__krikbuzzDemoScheduler.stop();
    globalForScheduler.__krikbuzzDemoScheduler = undefined;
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
