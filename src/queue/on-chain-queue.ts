import { Queue } from 'bullmq';
import { bullMQConnectionOptions } from '@/lib/redis';

export const ON_CHAIN_QUEUE_NAME = 'on-chain-writes';

export interface RegisterChannelJob {
  channelId: string;
  youtubeChannelId: string;
  stellarAddress: string;
  // The originating HTTP request's id (pino-http's req.id), carried across
  // the process boundary so a log line in the worker can be traced back to
  // the request that triggered it — the one thing that gets lost once work
  // leaves the request/response cycle for a queue.
  traceId?: string;
}

export interface AttestDeliveryJob {
  dealId: string;
  escrowContractId: string;
  evidenceUri: string;
  traceId?: string;
}

export interface ReleaseEscrowJob {
  dealId: string;
  escrowContractId: string;
  // Set only when release follows an ops dispute resolution rather than an
  // undisputed dispute window elapsing — the worker uses this to pick
  // which deal status the confirmed write lands on (RESOLVED vs RELEASED).
  resolvedDispute?: boolean;
  traceId?: string;
}

export interface RefundEscrowJob {
  dealId: string;
  escrowContractId: string;
  reason: string;
  traceId?: string;
}

type OnChainJobPayload =
  RegisterChannelJob | AttestDeliveryJob | ReleaseEscrowJob | RefundEscrowJob;
type OnChainJobName = 'register-channel' | 'attest-delivery' | 'release-escrow' | 'refund-escrow';

// Registry writes and escrow attestations hit Soroban RPC, which has no
// place in an HTTP request/response cycle — this queue moves them into the
// worker process (src/worker.ts) so a slow or flaky RPC never holds open a
// client connection.
export const onChainQueue = new Queue<OnChainJobPayload, void, OnChainJobName>(
  ON_CHAIN_QUEUE_NAME,
  {
    connection: bullMQConnectionOptions(),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: { age: 24 * 60 * 60 },
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    },
  },
);

export async function enqueueRegisterChannel(payload: RegisterChannelJob): Promise<void> {
  await onChainQueue.add('register-channel', payload);
}

export async function enqueueAttestDelivery(payload: AttestDeliveryJob): Promise<void> {
  await onChainQueue.add('attest-delivery', payload);
}

export async function enqueueReleaseEscrow(payload: ReleaseEscrowJob): Promise<void> {
  await onChainQueue.add('release-escrow', payload);
}

export async function enqueueRefundEscrow(payload: RefundEscrowJob): Promise<void> {
  await onChainQueue.add('refund-escrow', payload);
}
