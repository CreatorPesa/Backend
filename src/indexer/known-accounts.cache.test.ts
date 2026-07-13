import { randomUUID } from 'crypto';
import { redisPublisher } from '@/lib/redis';
import { REALTIME_CHANNELS } from '@/realtime/pubsub';
import {
  addKnownAccount,
  lookupChannelId,
  startKnownAccountsSync,
} from '@/indexer/known-accounts.cache';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('known-accounts.cache', () => {
  it('addKnownAccount makes an address immediately resolvable', () => {
    const stellarAddress = `G${randomUUID().replace(/-/g, '').slice(0, 55).toUpperCase()}`;
    const channelId = randomUUID();

    expect(lookupChannelId(stellarAddress)).toBeUndefined();
    addKnownAccount(stellarAddress, channelId);
    expect(lookupChannelId(stellarAddress)).toBe(channelId);
  });

  describe('startKnownAccountsSync', () => {
    it('adds an account to the cache when a known-account-linked message arrives', async () => {
      const stop = startKnownAccountsSync();
      await sleep(100); // let the subscription confirm before publishing

      try {
        const stellarAddress = `G${randomUUID().replace(/-/g, '').slice(0, 55).toUpperCase()}`;
        const channelId = randomUUID();

        await redisPublisher.publish(
          REALTIME_CHANNELS.knownAccountLinked,
          JSON.stringify({ stellarAddress, channelId }),
        );
        await sleep(200); // delivery is async

        expect(lookupChannelId(stellarAddress)).toBe(channelId);
      } finally {
        stop();
      }
    });

    it('ignores malformed messages instead of throwing', async () => {
      const stop = startKnownAccountsSync();
      await sleep(100);

      try {
        await expect(
          redisPublisher.publish(REALTIME_CHANNELS.knownAccountLinked, 'not-json'),
        ).resolves.not.toThrow();
        await sleep(200);
      } finally {
        stop();
      }
    });
  });
});
