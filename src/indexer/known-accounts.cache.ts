import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';

// Horizon's payments stream is global; rather than opening one stream per
// creator (won't scale past a handful of accounts), the indexer streams
// everything and filters in-process against this refreshed lookup.
const accountToChannelId = new Map<string, string>();

export async function refreshKnownAccounts(): Promise<void> {
  const channels = await prisma.channel.findMany({
    where: { stellarAddress: { not: null } },
    select: { id: true, stellarAddress: true },
  });

  accountToChannelId.clear();
  for (const channel of channels) {
    if (channel.stellarAddress) accountToChannelId.set(channel.stellarAddress, channel.id);
  }
  logger.debug({ count: accountToChannelId.size }, 'refreshed known creator accounts cache');
}

export function lookupChannelId(stellarAddress: string): string | undefined {
  return accountToChannelId.get(stellarAddress);
}

export function startKnownAccountsRefreshLoop(intervalMs = 60_000): NodeJS.Timeout {
  return setInterval(() => {
    refreshKnownAccounts().catch((err) =>
      logger.error({ err }, 'failed to refresh known accounts'),
    );
  }, intervalMs);
}
