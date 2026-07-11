import { PrismaClient } from '@prisma/client';
import { isProduction } from '@/config/env';
import { logger } from '@/lib/logger';

export const prisma = new PrismaClient({
  log: isProduction ? ['error', 'warn'] : ['warn', 'error'],
});

export async function disconnectPrisma(): Promise<void> {
  await prisma.$disconnect();
}

export async function assertDatabaseConnection(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
  logger.info('database connection established');
}
