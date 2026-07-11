import { rpc, scValToNative } from '@stellar/stellar-sdk';
import { env } from '@/config/env';
import { logger } from '@/lib/logger';
import { prisma } from '@/lib/prisma';
import type { DealStatus } from '@prisma/client';

const server = new rpc.Server(env.STELLAR_SOROBAN_RPC_URL);

// Soroban event topic (first symbol) → SponsorshipDeal status transition.
// TODO: confirm exact topic names/argument order once contracts/escrow.rs
// lands — this assumes events.rs emits a topic0 matching these names with
// the deal id as the first data argument, matching the escrow lifecycle
// (Funded → DeliveryAttested → DisputeWindow → Released, or Disputed →
// Resolved/Refunded).
const ESCROW_EVENT_TO_STATUS: Record<string, DealStatus> = {
  funded: 'FUNDED',
  delivery_attested: 'DELIVERY_ATTESTED',
  dispute_opened: 'DISPUTED',
  released: 'RELEASED',
  resolved: 'RESOLVED',
  refunded: 'REFUNDED',
};

let lastLedger: number | undefined;

async function pollOnce(): Promise<void> {
  if (!env.ESCROW_CONTRACT_ID) return;

  const latest = await server.getLatestLedger();
  const startLedger = lastLedger ?? Math.max(latest.sequence - 100, 1);

  const { events } = await server.getEvents({
    startLedger,
    filters: [{ type: 'contract', contractIds: [env.ESCROW_CONTRACT_ID] }],
    limit: 100,
  });

  for (const event of events) {
    try {
      const topic0 = event.topic[0] ? (scValToNative(event.topic[0]) as string) : undefined;
      const status = topic0 ? ESCROW_EVENT_TO_STATUS[topic0] : undefined;
      if (!status) continue;

      const dealId = scValToNative(event.value) as string;
      await prisma.sponsorshipDeal.updateMany({
        where: { escrowContractId: dealId },
        data: {
          status,
          ...(status === 'DELIVERY_ATTESTED' ? { deliveryAttestedAt: new Date() } : {}),
          ...(status === 'RELEASED' ? { releasedAt: new Date() } : {}),
        },
      });
      logger.info({ dealId, status }, 'sponsorship deal status updated from escrow event');
    } catch (err) {
      logger.error({ err, event }, 'failed processing soroban escrow event');
    }
  }

  lastLedger = latest.sequence;
}

export function startSorobanEventPoller(intervalMs = 15_000): () => void {
  const interval = setInterval(() => {
    pollOnce().catch((err) => logger.error({ err }, 'soroban event poll failed'));
  }, intervalMs);
  return () => clearInterval(interval);
}
