import { onChainQueue } from '@/queue/on-chain-queue';
import { disconnectRedis } from '@/lib/redis';
import { disconnectPrisma } from '@/lib/prisma';

// Queue/Redis/Prisma clients are created as module-level singletons the
// moment anything imports app.ts, so a test file that never explicitly
// opens a connection can still leave one dangling — Jest's "did not exit"
// warning was this queue's Redis connection. Closed here so every test
// file's isolated module registry tears down cleanly.
afterAll(async () => {
  await onChainQueue.close();
  await disconnectRedis();
  await disconnectPrisma();
});
