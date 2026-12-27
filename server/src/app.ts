import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler } from './middleware/error.middleware';
import { notFoundHandler } from './middleware/notFound.middleware';
import { createAdminRouter, createAuthRouter, type AuthRouterOptions } from './routes/auth.routes';
import { healthRouter } from './routes/health.routes';
import { createMatchRouter, type MatchRouterOptions } from './routes/match.routes';

export interface AppDependencies {
  auth?: AuthRouterOptions;
  matches?: MatchRouterOptions;
}

function resolveClientDistDir(): string | null {
  // Works from both compiled server/dist/app.js and tsx server/src/app.ts.
  const candidate = path.resolve(__dirname, '../../client/dist');
  const indexHtml = path.join(candidate, 'index.html');
  return fs.existsSync(indexHtml) ? candidate : null;
}

export function createApp(deps: AppDependencies = {}): Express {
  const app = express();

  app.disable('x-powered-by');
  if (env.trustProxy !== false) {
    app.set('trust proxy', env.trustProxy);
  }
  app.use(helmet());

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || env.allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '100kb' }));

  if (env.isDevelopment) {
    app.use((req, res, next) => {
      const startTime = Date.now();
      res.on('finish', () => {
        const durationMs = Date.now() - startTime;
        console.log(`[http] ${req.method} ${req.path} ${res.statusCode} - ${durationMs}ms`);
      });
      next();
    });
  }

  app.use('/api', healthRouter);
  app.use('/api/auth', createAuthRouter(deps.auth));
  app.use('/api/admin', createAdminRouter(deps.auth));
  app.use(
    '/api/matches',
    createMatchRouter({
      ...deps.matches,
      authService: deps.matches?.authService ?? deps.auth?.authService,
    }),
  );

  // Unknown API routes always return JSON 404 (never index.html).
  app.use('/api', notFoundHandler);

  // Single-service production mode: serve compiled React frontend from client/dist.
  if (env.isProduction) {
    const clientDist = resolveClientDistDir();
    if (clientDist) {
      app.use(
        express.static(clientDist, {
          index: false,
          fallthrough: true,
          setHeaders(res, filePath) {
            if (filePath.endsWith(`${path.sep}sw.js`) || filePath.endsWith('/sw.js')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        }),
      );

      // Express 5 compatible SPA fallback for HTML deep links (/match/demo, /login, /signup).
      // Missing static files with extensions (.js, .css, .png, etc.) return a real 404.
      app.get('/{*splat}', (req, res, next) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
          next();
          return;
        }
        if (path.extname(req.path)) {
          res.status(404).type('text/plain').send('Not Found');
          return;
        }
        res.sendFile(path.join(clientDist, 'index.html'));
      });
    }
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
