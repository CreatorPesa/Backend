import { assertDatabaseConnection, disconnectPrisma } from '@/lib/prisma';
import { disconnectRedis, redis } from '@/lib/redis';
import { logger } from '@/lib/logger';
import { startIndexer } from '@/indexer';
import { startOnChainWorker } from '@/queue/on-chain.worker';
import { startDisputeWindowSweep } from '@/modules/sponsorship/dispute-window.sweep';

async function main(): Promise<void> {
  await assertDatabaseConnection();
  await redis.ping();

  const stopIndexer = await startIndexer();
  const onChainWorker = startOnChainWorker();
  const stopDisputeWindowSweep = startDisputeWindowSweep();
  logger.info('worker process ready');

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'worker shutting down');
    stopIndexer();
    stopDisputeWindowSweep();
    await onChainWorker.close();
    await Promise.all([disconnectPrisma(), disconnectRedis()]);
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error({ err }, 'fatal error during worker startup');
  process.exit(1);
});
