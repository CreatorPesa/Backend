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

type OnChainJobPayload = RegisterChannelJob | AttestDeliveryJob;
type OnChainJobName = 'register-channel' | 'attest-delivery';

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
