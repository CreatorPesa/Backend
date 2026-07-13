import { randomUUID } from 'crypto';
import { prisma } from '@/lib/prisma';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { redisPublisher } from '@/lib/redis';
import { REALTIME_CHANNELS } from '@/realtime/pubsub';
import { resetDatabase } from '../helpers/reset-db';
import { createChannel, createUser, fakeStellarAddress } from '../helpers/factories';

jest.mock('@/queue/on-chain-queue', () => ({
  enqueueRegisterChannel: jest.fn(),
}));

import { enqueueRegisterChannel } from '@/queue/on-chain-queue';
import { linkWalletToChannel, listChannelsForUser } from '@/modules/auth/channels.service';

const mockedEnqueue = enqueueRegisterChannel as jest.Mock;
const defaultPagination = { take: 20, skip: 0 };

describe('channels.service', () => {
  beforeEach(async () => {
    await resetDatabase();
    mockedEnqueue.mockReset();
  });

  describe('linkWalletToChannel', () => {
    it('sets the address, marks registryStatus PENDING, and queues the registry write', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const address = fakeStellarAddress();

      const updated = await linkWalletToChannel({
        userId: user.id,
        channelId: channel.id,
        stellarAddress: address,
      });

      expect(updated.stellarAddress).toBe(address);
      expect(updated.registryStatus).toBe('PENDING');
      expect(mockedEnqueue).toHaveBeenCalledWith({
        channelId: channel.id,
        youtubeChannelId: channel.youtubeChannelId,
        stellarAddress: address,
      });

      const auditEntry = await prisma.auditLog.findFirst({
        where: { action: 'CHANNEL_WALLET_LINK_REQUESTED', entityId: channel.id },
      });
      expect(auditEntry).not.toBeNull();
    });

    it('publishes a known-account-linked event so the indexer picks up the address immediately', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const address = fakeStellarAddress();
      const publishSpy = jest.spyOn(redisPublisher, 'publish');

      await linkWalletToChannel({
        userId: user.id,
        channelId: channel.id,
        stellarAddress: address,
      });

      expect(publishSpy).toHaveBeenCalledWith(
        REALTIME_CHANNELS.knownAccountLinked,
        JSON.stringify({ stellarAddress: address, channelId: channel.id }),
      );
      publishSpy.mockRestore();
    });

    it('rejects linking a wallet to a channel owned by a different user', async () => {
      const owner = await createUser();
      const attacker = await createUser();
      const channel = await createChannel(owner.id);

      await expect(
        linkWalletToChannel({
          userId: attacker.id,
          channelId: channel.id,
          stellarAddress: fakeStellarAddress(),
        }),
      ).rejects.toThrow(ForbiddenError);
      expect(mockedEnqueue).not.toHaveBeenCalled();
    });

    it('rejects linking a wallet to a channel that does not exist', async () => {
      const user = await createUser();
      await expect(
        linkWalletToChannel({
          userId: user.id,
          channelId: randomUUID(),
          stellarAddress: fakeStellarAddress(),
        }),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe('listChannelsForUser', () => {
    it('only returns channels owned by the requesting user', async () => {
      const userA = await createUser();
      const userB = await createUser();
      await createChannel(userA.id, { title: 'A channel' });
      await createChannel(userB.id, { title: 'B channel' });

      const channels = await listChannelsForUser(userA.id, defaultPagination);

      expect(channels).toHaveLength(1);
      expect(channels[0]?.title).toBe('A channel');
    });

    it('respects take/skip pagination', async () => {
      const user = await createUser();
      for (let i = 0; i < 5; i += 1) {
        await createChannel(user.id, { youtubeChannelId: `UC-page-${i}` });
      }

      const page = await listChannelsForUser(user.id, { take: 2, skip: 2 });
      expect(page).toHaveLength(2);
    });
  });
});
