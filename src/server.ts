import { createApp } from '@/app';
import { env } from '@/config/env';
import { assertDatabaseConnection, disconnectPrisma } from '@/lib/prisma';
import { disconnectRedis, redis } from '@/lib/redis';
import { logger } from '@/lib/logger';
import { attachWebSocketServer } from '@/realtime/ws-server';

async function main(): Promise<void> {
  await assertDatabaseConnection();
  await redis.ping();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'creatorpesa backend listening');
  });

  attachWebSocketServer(server);

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'shutting down');
    server.close(async () => {
      await Promise.all([disconnectPrisma(), disconnectRedis()]);
      process.exit(0);
    });
    // Force-exit if graceful shutdown hangs.
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error({ err }, 'fatal error during startup');
  process.exit(1);
});
