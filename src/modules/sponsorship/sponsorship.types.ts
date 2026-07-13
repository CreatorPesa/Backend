import { z } from 'zod';
import { env } from '@/config/env';

export const createDealSchema = z.object({
  channelId: z.string().uuid(),
  brandName: z.string().min(1).max(120),
  brandEmail: z.string().email(),
  amount: z.string().regex(/^\d+(\.\d{1,7})?$/, 'Amount must be a positive decimal string'),
  assetCode: z.string().default(env.ASSET_CODE),
  deliverableSpec: z.string().min(1).max(2000),
  disputeWindowHours: z
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(72),
});
export type CreateDealInput = z.infer<typeof createDealSchema>;

export const attachEscrowSchema = z.object({
  escrowContractId: z.string().min(1),
});

export const fileDisputeSchema = z.object({
  reason: z.string().min(1).max(2000),
});

export const resolveDisputeSchema = z.object({
  outcome: z.enum(['RELEASE', 'REFUND']),
  notes: z.string().max(2000).optional(),
});
export type ResolveDisputeOutcome = z.infer<typeof resolveDisputeSchema>['outcome'];
