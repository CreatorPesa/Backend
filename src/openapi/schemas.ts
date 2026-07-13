import '@/openapi/zod-extend';
import { z } from 'zod';

// Response-shape schemas for API documentation. These describe what the API
// returns; they are not used to validate outgoing responses at runtime (the
// Prisma models are the actual source of truth for shape). Keeping them
// separate from the request-validation schemas in each module avoids
// coupling documentation changes to runtime validation changes.

export const errorResponseSchema = z
  .object({
    error: z.object({
      code: z.string().openapi({ example: 'NOT_FOUND' }),
      message: z.string().openapi({ example: 'Channel not found' }),
      details: z.unknown().optional(),
    }),
  })
  .openapi('ErrorResponse');

export const sessionTokensSchema = z
  .object({
    accessToken: z.string(),
    refreshToken: z.string(),
  })
  .openapi('SessionTokens');

export const chainWriteStatusSchema = z.enum(['PENDING', 'CONFIRMED', 'FAILED']);

export const channelSchema = z
  .object({
    id: z.string().uuid(),
    userId: z.string().uuid(),
    youtubeChannelId: z.string(),
    handle: z.string().nullable(),
    title: z.string(),
    thumbnailUrl: z.string().nullable(),
    stellarAddress: z.string().nullable(),
    verifiedAt: z.string().datetime().nullable(),
    registryTxHash: z.string().nullable(),
    registryStatus: chainWriteStatusSchema.nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .openapi('Channel');

export const paymentEventSchema = z
  .object({
    id: z.string().uuid(),
    type: z.enum(['TIP_DEPOSIT', 'WITHDRAWAL', 'SPONSORSHIP_PAYOUT']),
    direction: z.enum(['INBOUND', 'OUTBOUND']),
    status: z.enum([
      'PENDING',
      'ANCHOR_PROCESSING',
      'ANCHOR_COMPLETE',
      'ONCHAIN_SETTLED',
      'AMOUNT_MISMATCH',
      'FAILED',
      'EXPIRED',
    ]),
    channelId: z.string().uuid(),
    anchorDomain: z.string(),
    anchorTransactionId: z.string().nullable(),
    memo: z.string(),
    amount: z.string().openapi({ example: '5.0000000' }),
    assetCode: z.string(),
    stellarTxHash: z.string().nullable(),
    errorReason: z.string().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .openapi('PaymentEvent');

export const sponsorshipDealSchema = z
  .object({
    id: z.string().uuid(),
    channelId: z.string().uuid(),
    brandName: z.string(),
    brandEmail: z.string().email(),
    amount: z.string(),
    assetCode: z.string(),
    deliverableSpec: z.string(),
    deliverableHash: z.string().nullable(),
    status: z.enum([
      'NEGOTIATING',
      'FUNDED',
      'DELIVERY_ATTESTED',
      'DISPUTE_WINDOW',
      'RELEASED',
      'DISPUTED',
      'RESOLVED',
      'REFUNDED',
    ]),
    escrowContractId: z.string().nullable(),
    disputeWindowHours: z.number().int(),
    attestationStatus: chainWriteStatusSchema.nullable(),
    releaseStatus: chainWriteStatusSchema.nullable(),
    disputeReason: z.string().nullable(),
    disputedAt: z.string().datetime().nullable(),
    resolutionNotes: z.string().nullable(),
    resolvedAt: z.string().datetime().nullable(),
    refundedAt: z.string().datetime().nullable(),
    fundedAt: z.string().datetime().nullable(),
    deliveryAttestedAt: z.string().datetime().nullable(),
    disputeWindowEndsAt: z.string().datetime().nullable(),
    releasedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .openapi('SponsorshipDeal');

export const paymentInitiationResponseSchema = z
  .object({
    paymentEvent: paymentEventSchema,
    interactiveUrl: z.string().url(),
  })
  .openapi('PaymentInitiationResponse');
