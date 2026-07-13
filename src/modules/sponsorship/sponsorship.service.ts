import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ForbiddenError, NotFoundError, ConflictError } from '@/lib/errors';
import type { PaginationQuery } from '@/lib/pagination';
import { findDeliverableVideo } from '@/modules/sponsorship/deliverable.service';
import { verifyEscrowFunded } from '@/modules/sponsorship/escrow.service';
import { enqueueAttestDelivery } from '@/queue/on-chain-queue';
import type { CreateDealInput } from '@/modules/sponsorship/sponsorship.types';

export async function createDeal(userId: string, input: CreateDealInput) {
  const channel = await prisma.channel.findUnique({ where: { id: input.channelId } });
  if (!channel) throw new NotFoundError('Channel not found');
  if (channel.userId !== userId) throw new ForbiddenError('You do not own this channel');

  const deal = await prisma.sponsorshipDeal.create({
    data: {
      channelId: channel.id,
      brandName: input.brandName,
      brandEmail: input.brandEmail,
      amount: input.amount,
      assetCode: input.assetCode,
      deliverableSpec: input.deliverableSpec,
      disputeWindowHours: input.disputeWindowHours,
    },
  });

  await prisma.auditLog.create({
    data: {
      actorUserId: userId,
      action: 'SPONSORSHIP_DEAL_CREATED',
      entityType: 'SponsorshipDeal',
      entityId: deal.id,
      metadata: { channelId: channel.id, brandEmail: input.brandEmail, amount: input.amount },
    },
  });

  return deal;
}

export async function listDealsForUser(userId: string, pagination: PaginationQuery) {
  return prisma.sponsorshipDeal.findMany({
    where: { channel: { userId } },
    orderBy: { createdAt: 'desc' },
    take: pagination.take,
    skip: pagination.skip,
  });
}

export async function getDeal(userId: string, dealId: string) {
  const deal = await prisma.sponsorshipDeal.findUnique({
    where: { id: dealId },
    include: { channel: true },
  });
  if (!deal) throw new NotFoundError('Deal not found');
  if (deal.channel.userId !== userId) throw new ForbiddenError('You do not own this deal');
  return deal;
}

export async function attachEscrowContract(
  userId: string,
  dealId: string,
  escrowContractId: string,
) {
  const deal = await getDeal(userId, dealId);
  if (deal.status !== 'NEGOTIATING') {
    throw new ConflictError('Escrow can only be attached to a deal still under negotiation');
  }

  // Marking a deal FUNDED used to trust the caller-supplied contract id at
  // face value, with nothing checking the contract actually held anything —
  // any caller could flip a deal to FUNDED, and from there through delivery
  // attestation, without money ever moving. Read the contract's own state
  // instead of the client's word for it.
  const state = await verifyEscrowFunded({ escrowContractId, dealId });
  if (!state.funded) {
    throw new ConflictError(
      'Escrow contract is not funded yet — fund it on-chain before attaching it to this deal',
    );
  }
  if (state.amount !== undefined && !new Prisma.Decimal(state.amount).equals(deal.amount)) {
    throw new ConflictError(
      `Escrow contract funded amount (${state.amount}) does not match the agreed deal amount (${deal.amount.toString()})`,
    );
  }
  if (state.asset_code !== undefined && state.asset_code !== deal.assetCode) {
    throw new ConflictError(
      `Escrow contract funded asset (${state.asset_code}) does not match the deal's asset (${deal.assetCode})`,
    );
  }

  const updated = await prisma.sponsorshipDeal.update({
    where: { id: dealId },
    data: { escrowContractId, status: 'FUNDED', fundedAt: new Date() },
  });

  await prisma.auditLog.create({
    data: {
      actorUserId: userId,
      action: 'SPONSORSHIP_DEAL_FUNDED',
      entityType: 'SponsorshipDeal',
      entityId: dealId,
      metadata: { escrowContractId },
    },
  });

  return updated;
}

// Checks the creator's channel for the agreed deliverable and, if found,
// queues on-chain delivery attestation — the Soroban RPC call itself runs
// in the worker process (src/queue/on-chain.worker.ts). Attestation opens
// the dispute window; it never releases escrow funds directly. Deal status
// moves to DISPUTE_WINDOW once the worker confirms the write, not here —
// callers should poll GET /sponsorship/deals/:id or listen for the
// WebSocket `delivery_attested` event.
export async function detectAndAttestDelivery(userId: string, dealId: string, traceId?: string) {
  const deal = await getDeal(userId, dealId);
  if (deal.status !== 'FUNDED') {
    throw new ConflictError('Deal must be funded before delivery can be attested');
  }
  if (!deal.escrowContractId) {
    throw new ConflictError('Deal has no escrow contract attached');
  }

  const match = await findDeliverableVideo(deal.channel.youtubeChannelId, deal.deliverableSpec);
  if (!match) {
    return { deal, matched: false as const };
  }

  const evidenceUri = `https://youtube.com/watch?v=${match.videoId}`;

  const updated = await prisma.sponsorshipDeal.update({
    where: { id: dealId },
    data: { deliverableHash: match.videoId, attestationStatus: 'PENDING' },
  });

  await prisma.auditLog.create({
    data: {
      actorUserId: userId,
      action: 'SPONSORSHIP_DELIVERY_ATTESTATION_QUEUED',
      entityType: 'SponsorshipDeal',
      entityId: dealId,
      metadata: { evidenceUri, traceId },
    },
  });

  await enqueueAttestDelivery({
    dealId: deal.id,
    escrowContractId: deal.escrowContractId,
    evidenceUri,
    traceId,
  });

  return { deal: updated, matched: true as const, evidenceUri, pending: true as const };
}
