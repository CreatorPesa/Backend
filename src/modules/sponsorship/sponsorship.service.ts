import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ForbiddenError, NotFoundError, ConflictError } from '@/lib/errors';
import type { PaginationQuery } from '@/lib/pagination';
import { findDeliverableVideo } from '@/modules/sponsorship/deliverable.service';
import { verifyEscrowFunded } from '@/modules/sponsorship/escrow.service';
import {
  enqueueAttestDelivery,
  enqueueRefundEscrow,
  enqueueReleaseEscrow,
} from '@/queue/on-chain-queue';
import type {
  CreateDealInput,
  ResolveDisputeOutcome,
} from '@/modules/sponsorship/sponsorship.types';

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

// Files a dispute against a deal in its dispute window. There's no
// brand-facing session to authenticate this call (see the OPS_API_KEY
// comment in config/env.ts), so this is only reachable via the
// ops-guarded /sponsorship/ops routes — an operator files it on the
// brand's behalf. Filing blocks the automatic release sweep (see
// dispute-window.sweep.ts) until an ops resolution picks an outcome.
export async function fileDispute(dealId: string, reason: string, traceId?: string) {
  const deal = await prisma.sponsorshipDeal.findUnique({ where: { id: dealId } });
  if (!deal) throw new NotFoundError('Deal not found');
  if (deal.status !== 'DISPUTE_WINDOW') {
    throw new ConflictError('Deal must be in its dispute window to file a dispute');
  }

  const updated = await prisma.sponsorshipDeal.update({
    where: { id: dealId },
    data: { status: 'DISPUTED', disputeReason: reason, disputedAt: new Date() },
  });

  await prisma.auditLog.create({
    data: {
      action: 'SPONSORSHIP_DEAL_DISPUTED',
      entityType: 'SponsorshipDeal',
      entityId: dealId,
      metadata: { reason, traceId },
    },
  });

  return updated;
}

// Resolves a disputed deal one way or the other and queues the matching
// on-chain write — the Soroban call itself runs in the worker process,
// same async pattern as detectAndAttestDelivery. Ops-only, for the same
// reason as fileDispute above.
export async function resolveDispute(
  dealId: string,
  outcome: ResolveDisputeOutcome,
  notes: string | undefined,
  traceId?: string,
) {
  const deal = await prisma.sponsorshipDeal.findUnique({ where: { id: dealId } });
  if (!deal) throw new NotFoundError('Deal not found');
  if (deal.status !== 'DISPUTED') {
    throw new ConflictError('Deal must be disputed to resolve');
  }
  if (!deal.escrowContractId) {
    throw new ConflictError('Deal has no escrow contract attached');
  }

  const updated = await prisma.sponsorshipDeal.update({
    where: { id: dealId },
    data: { resolutionNotes: notes, resolvedAt: new Date(), releaseStatus: 'PENDING' },
  });

  await prisma.auditLog.create({
    data: {
      action: 'SPONSORSHIP_DEAL_RESOLUTION_QUEUED',
      entityType: 'SponsorshipDeal',
      entityId: dealId,
      metadata: { outcome, notes, traceId },
    },
  });

  if (outcome === 'RELEASE') {
    await enqueueReleaseEscrow({
      dealId: deal.id,
      escrowContractId: deal.escrowContractId,
      resolvedDispute: true,
      traceId,
    });
  } else {
    await enqueueRefundEscrow({
      dealId: deal.id,
      escrowContractId: deal.escrowContractId,
      reason: notes ?? deal.disputeReason ?? 'Dispute resolved against the creator',
      traceId,
    });
  }

  return { deal: updated, pending: true as const };
}
