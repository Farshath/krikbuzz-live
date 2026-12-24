import http from 'node:http';
import { createApp } from './app';
import { disconnectDatabase } from './config/database';
import { env } from './config/env';

const app = createApp();

// Using Node's HTTP server allows attaching native WebSocket (ws) support in a future phase.
const server = http.createServer(app);

server.listen(env.port, () => {
  console.log(`[server] Krikbuzz Live API listening on http://localhost:${env.port}`);
  console.log(`[server] Environment: ${env.nodeEnv}`);
  console.log(`[server] Allowed origins: ${env.allowedOrigins.join(', ')}`);
});

let isShuttingDown = false;

function shutdown(signal: string): void {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  console.log(`[server] Received ${signal}. Closing HTTP server...`);

  const forceExitTimer = setTimeout(() => {
    console.error('[server] Forced shutdown after timeout.');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  server.close((err) => {
    void (async () => {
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
