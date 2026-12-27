import { Router } from 'express';
import { getPrismaClient } from '../config/database';
import { getHealth } from '../controllers/health.controller';

export const healthRouter = Router();

// Required competition contract: always HTTP 200 {"status":"ok"} (DB-independent).
healthRouter.get('/health', getHealth);

// Read-only server clock endpoint for client-side latency calibration (DB-independent).
healthRouter.get('/time', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ serverTimeMs: Date.now() });
});

// Lightweight readiness probe for container orchestrators / load balancers.
// Checks database reachability without exposing credentials, URLs, or stack traces.
healthRouter.get('/ready', (_req, res) => {
  void (async () => {
    try {
      const prisma = getPrismaClient();
      await prisma.$queryRaw`SELECT 1`;
      res.status(200).json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'not_ready' });
    }
  })();
});
