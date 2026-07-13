import { Worker, type Job } from 'bullmq';
import type { Logger } from 'pino';
import { bullMQConnectionOptions, redisPublisher } from '@/lib/redis';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { REALTIME_CHANNELS } from '@/realtime/pubsub';
import { registerChannelOnChain } from '@/modules/auth/registry.service';
import {
  attestDeliveryOnChain,
  refundOnChain,
  releaseFundsOnChain,
} from '@/modules/sponsorship/escrow.service';
import {
  ON_CHAIN_QUEUE_NAME,
  type AttestDeliveryJob,
  type RefundEscrowJob,
  type RegisterChannelJob,
  type ReleaseEscrowJob,
} from '@/queue/on-chain-queue';

async function processRegisterChannel(payload: RegisterChannelJob, log: Logger): Promise<void> {
  const { channelId, youtubeChannelId, stellarAddress, traceId } = payload;
  const { txHash } = await registerChannelOnChain({ youtubeChannelId, stellarAddress });

  const channel = await prisma.channel.update({
    where: { id: channelId },
    data: { registryTxHash: txHash, registryStatus: 'CONFIRMED' },
  });

  await prisma.auditLog.create({
    data: {
      action: 'CHANNEL_REGISTRY_CONFIRMED',
      entityType: 'Channel',
      entityId: channelId,
      metadata: { stellarAddress, txHash, traceId },
    },
  });

  log.info({ channelId, txHash }, 'channel registry write confirmed');

  await redisPublisher.publish(
    REALTIME_CHANNELS.channelUpdates(channel.id),
    JSON.stringify({ type: 'registry_confirmed', channelId: channel.id, txHash }),
  );
}

async function processAttestDelivery(payload: AttestDeliveryJob, log: Logger): Promise<void> {
  const { dealId, escrowContractId, evidenceUri, traceId } = payload;
  const deal = await prisma.sponsorshipDeal.findUniqueOrThrow({ where: { id: dealId } });

  const { txHash } = await attestDeliveryOnChain({ escrowContractId, dealId, evidenceUri });
  const disputeWindowEndsAt = new Date(Date.now() + deal.disputeWindowHours * 60 * 60 * 1000);

  const updated = await prisma.sponsorshipDeal.update({
    where: { id: dealId },
    data: {
      status: 'DISPUTE_WINDOW',
      attestationStatus: 'CONFIRMED',
      deliveryAttestedAt: new Date(),
      disputeWindowEndsAt,
    },
  });

  await prisma.auditLog.create({
    data: {
      action: 'SPONSORSHIP_DELIVERY_ATTESTED',
      entityType: 'SponsorshipDeal',
      entityId: dealId,
      metadata: { txHash, evidenceUri, traceId },
    },
  });

  log.info({ dealId, txHash }, 'delivery attestation confirmed');

  await redisPublisher.publish(
    REALTIME_CHANNELS.channelUpdates(updated.channelId),
    JSON.stringify({ type: 'delivery_attested', dealId, txHash, disputeWindowEndsAt }),
  );
}

// Release covers both an undisputed dispute window elapsing (RELEASED) and
// an ops resolution ruling for the creator (RESOLVED) — resolvedDispute
// picks which terminal status the confirmed write lands on.
async function processReleaseEscrow(payload: ReleaseEscrowJob, log: Logger): Promise<void> {
  const { dealId, escrowContractId, resolvedDispute, traceId } = payload;
  const { txHash } = await releaseFundsOnChain({ escrowContractId, dealId });

  const updated = await prisma.sponsorshipDeal.update({
    where: { id: dealId },
    data: {
      status: resolvedDispute ? 'RESOLVED' : 'RELEASED',
      releaseStatus: 'CONFIRMED',
      releasedAt: new Date(),
    },
  });

  await prisma.auditLog.create({
    data: {
      action: 'SPONSORSHIP_ESCROW_RELEASED',
      entityType: 'SponsorshipDeal',
      entityId: dealId,
      metadata: { txHash, resolvedDispute, traceId },
    },
  });

  log.info({ dealId, txHash, status: updated.status }, 'escrow release confirmed');

  await redisPublisher.publish(
    REALTIME_CHANNELS.channelUpdates(updated.channelId),
    JSON.stringify({ type: 'escrow_released', dealId, txHash, status: updated.status }),
  );
}

// Only reachable via an ops resolution ruling against the creator — see
// resolveDispute in sponsorship.service.ts.
async function processRefundEscrow(payload: RefundEscrowJob, log: Logger): Promise<void> {
  const { dealId, escrowContractId, reason, traceId } = payload;
  const { txHash } = await refundOnChain({ escrowContractId, dealId, reason });

  const updated = await prisma.sponsorshipDeal.update({
    where: { id: dealId },
    data: { status: 'REFUNDED', releaseStatus: 'CONFIRMED', refundedAt: new Date() },
  });

  await prisma.auditLog.create({
    data: {
      action: 'SPONSORSHIP_ESCROW_REFUNDED',
      entityType: 'SponsorshipDeal',
      entityId: dealId,
      metadata: { txHash, reason, traceId },
    },
  });

  log.info({ dealId, txHash }, 'escrow refund confirmed');

  await redisPublisher.publish(
    REALTIME_CHANNELS.channelUpdates(updated.channelId),
    JSON.stringify({ type: 'escrow_refunded', dealId, txHash }),
  );
}

async function handleJob(job: Job): Promise<void> {
  const traceId = (job.data as { traceId?: string }).traceId;
  const log = logger.child({ traceId, jobId: job.id, jobName: job.name });

  if (job.name === 'register-channel') {
    await processRegisterChannel(job.data as RegisterChannelJob, log);
    return;
  }
  if (job.name === 'attest-delivery') {
    await processAttestDelivery(job.data as AttestDeliveryJob, log);
    return;
  }
  if (job.name === 'release-escrow') {
    await processReleaseEscrow(job.data as ReleaseEscrowJob, log);
    return;
  }
  if (job.name === 'refund-escrow') {
    await processRefundEscrow(job.data as RefundEscrowJob, log);
    return;
  }
  log.warn('unknown on-chain job type — skipping');
}

export function startOnChainWorker(): Worker {
  const worker = new Worker(ON_CHAIN_QUEUE_NAME, handleJob, {
    connection: bullMQConnectionOptions(),
    concurrency: 5,
  });

  worker.on('completed', (job) => {
    const traceId = (job.data as { traceId?: string }).traceId;
    logger.info({ jobId: job.id, jobName: job.name, traceId }, 'on-chain job completed');
  });

  worker.on('failed', (job, err) => {
    const traceId = (job?.data as { traceId?: string } | undefined)?.traceId;
    logger.error(
      { jobId: job?.id, jobName: job?.name, attemptsMade: job?.attemptsMade, traceId, err },
      'on-chain job failed',
    );

    // Out of retries — mark the record so it's visible instead of stuck in
    // PENDING forever with no signal to the operator or the creator.
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      void markJobPermanentlyFailed(job).catch((markErr) =>
        logger.error({ markErr, jobId: job.id }, 'failed to record permanent job failure'),
      );
    }
  });

  return worker;
}

async function markJobPermanentlyFailed(job: Job): Promise<void> {
  if (job.name === 'register-channel') {
    const { channelId } = job.data as RegisterChannelJob;
    await prisma.channel.update({ where: { id: channelId }, data: { registryStatus: 'FAILED' } });
  } else if (job.name === 'attest-delivery') {
    const { dealId } = job.data as AttestDeliveryJob;
    await prisma.sponsorshipDeal.update({
      where: { id: dealId },
      data: { attestationStatus: 'FAILED' },
    });
  } else if (job.name === 'release-escrow' || job.name === 'refund-escrow') {
    const { dealId } = job.data as ReleaseEscrowJob | RefundEscrowJob;
    await prisma.sponsorshipDeal.update({
      where: { id: dealId },
      data: { releaseStatus: 'FAILED' },
    });
  }
}
