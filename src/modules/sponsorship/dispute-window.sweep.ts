import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { enqueueReleaseEscrow } from '@/queue/on-chain-queue';

// A deal that reaches DISPUTE_WINDOW and is never disputed should release
// to the creator on its own once the window elapses — nothing else in this
// codebase drives that transition (fileDispute only moves DISPUTE_WINDOW to
// DISPUTED; it never releases). releaseStatus null is the "not yet queued"
// guard, same convention as attestationStatus in detectAndAttestDelivery,
// so a deal already queued (or disputed, which leaves status DISPUTED) is
// never picked up twice.
export async function sweepExpiredDisputeWindows(): Promise<void> {
  const expired = await prisma.sponsorshipDeal.findMany({
    where: {
      status: 'DISPUTE_WINDOW',
      releaseStatus: null,
      disputeWindowEndsAt: { lte: new Date() },
    },
  });

  for (const deal of expired) {
    if (!deal.escrowContractId) continue;

    try {
      await prisma.sponsorshipDeal.update({
        where: { id: deal.id },
        data: { releaseStatus: 'PENDING' },
      });

      await prisma.auditLog.create({
        data: {
          action: 'SPONSORSHIP_DEAL_RELEASE_QUEUED',
          entityType: 'SponsorshipDeal',
          entityId: deal.id,
          metadata: { reason: 'dispute_window_elapsed' },
        },
      });

      await enqueueReleaseEscrow({
        dealId: deal.id,
        escrowContractId: deal.escrowContractId,
        resolvedDispute: false,
      });
    } catch (err) {
      logger.error({ err, dealId: deal.id }, 'failed to queue automatic escrow release');
    }
  }
}

export function startDisputeWindowSweep(intervalMs = 5 * 60_000): () => void {
  const interval = setInterval(() => {
    sweepExpiredDisputeWindows().catch((err) =>
      logger.error({ err }, 'dispute window sweep failed'),
    );
  }, intervalMs);
  return () => clearInterval(interval);
}
