import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import type { PaginationQuery } from '@/lib/pagination';
import { redisPublisher } from '@/lib/redis';
import { REALTIME_CHANNELS } from '@/realtime/pubsub';
import { enqueueRegisterChannel } from '@/queue/on-chain-queue';

export const linkWalletSchema = z.object({
  stellarAddress: z
    .string()
    .regex(/^G[A-Z2-7]{55}$/, 'Must be a valid Stellar public address (G...)'),
});

export async function listChannelsForUser(userId: string, pagination: PaginationQuery) {
  return prisma.channel.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: pagination.take,
    skip: pagination.skip,
  });
}

// Links a wallet and queues the Creator Registry write — the on-chain call
// itself runs in the worker process (src/queue/on-chain.worker.ts), not
// here, since a Soroban RPC round trip has no place blocking an HTTP
// response. Callers should treat the returned channel's `registryStatus`
// as PENDING until a later read (or the WebSocket `registry_confirmed`
// event) shows CONFIRMED.
export async function linkWalletToChannel(params: {
  userId: string;
  channelId: string;
  stellarAddress: string;
  traceId?: string;
}) {
  const { userId, channelId, stellarAddress, traceId } = params;

  const channel = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!channel) throw new NotFoundError('Channel not found');
  if (channel.userId !== userId) throw new ForbiddenError('You do not own this channel');

  const updated = await prisma.channel.update({
    where: { id: channelId },
    data: { stellarAddress, registryStatus: 'PENDING' },
  });

  // Tells the indexer process about this address immediately, ahead of its
  // periodic refresh — otherwise a payment landing in that window is
  // dropped rather than reconciled. See known-accounts.cache.ts.
  await redisPublisher.publish(
    REALTIME_CHANNELS.knownAccountLinked,
    JSON.stringify({ stellarAddress, channelId: channel.id }),
  );

  await enqueueRegisterChannel({
    channelId: channel.id,
    youtubeChannelId: channel.youtubeChannelId,
    stellarAddress,
    traceId,
  });

  await prisma.auditLog.create({
    data: {
      actorUserId: userId,
      action: 'CHANNEL_WALLET_LINK_REQUESTED',
      entityType: 'Channel',
      entityId: channelId,
      metadata: { stellarAddress, traceId },
    },
  });

  return updated;
}
