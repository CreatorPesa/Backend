import { Router } from 'express';
import { prisma } from '@/lib/prisma';
import { redis } from '@/lib/redis';
import { asyncHandler } from '@/lib/async-handler';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  res.status(200).json({ status: 'ok', service: 'creatorpesa-backend' });
});

// Deep check for orchestration/readiness probes — verifies the process can
// actually reach its dependencies, not just that the HTTP server is up.
healthRouter.get(
  '/ready',
  asyncHandler(async (_req, res) => {
    const [dbOk, redisOk] = await Promise.all([
      prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
      redis
        .ping()
        .then(() => true)
        .catch(() => false),
    ]);

    const ready = dbOk && redisOk;
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', dbOk, redisOk });
  }),
);
