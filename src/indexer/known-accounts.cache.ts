import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { redisSubscriber } from '@/lib/redis';
import { REALTIME_CHANNELS } from '@/realtime/pubsub';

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

export function addKnownAccount(stellarAddress: string, channelId: string): void {
  accountToChannelId.set(stellarAddress, channelId);
}

export function startKnownAccountsRefreshLoop(intervalMs = 60_000): NodeJS.Timeout {
  return setInterval(() => {
    refreshKnownAccounts().catch((err) =>
      logger.error({ err }, 'failed to refresh known accounts'),
    );
  }, intervalMs);
}

// The periodic refresh above closes any drift, but on its own it leaves a
// window of up to `intervalMs` after a wallet is linked where a payment to
// that address is dropped rather than reconciled — by the time the cache
// catches up, the Horizon cursor has already moved past the event, so it
// can never be replayed. The API process (where the wallet gets linked)
// and this indexer are separate processes, so an in-memory update in one
// doesn't reach the other on its own; publish/subscribe closes that gap
// immediately instead of waiting on the poll. See linkWalletToChannel.
export function startKnownAccountsSync(): () => void {
  const handleMessage = (redisChannel: string, message: string): void => {
    if (redisChannel !== REALTIME_CHANNELS.knownAccountLinked) return;
    try {
      const { stellarAddress, channelId } = JSON.parse(message) as {
        stellarAddress: string;
        channelId: string;
      };
      addKnownAccount(stellarAddress, channelId);
      logger.debug({ stellarAddress, channelId }, 'known account added via pub/sub sync');
    } catch (err) {
      logger.error({ err, message }, 'failed to parse known-account-linked message');
    }
  };

  void redisSubscriber.subscribe(REALTIME_CHANNELS.knownAccountLinked);
  redisSubscriber.on('message', handleMessage);

  return () => {
    redisSubscriber.off('message', handleMessage);
    void redisSubscriber.unsubscribe(REALTIME_CHANNELS.knownAccountLinked);
  };
}
