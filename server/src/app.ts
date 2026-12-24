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

export function createApp(deps: AppDependencies = {}): Express {
  const app = express();

  app.disable('x-powered-by');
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

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
