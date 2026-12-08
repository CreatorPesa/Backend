import { z } from 'zod';
import { allowedAnchorDomains, env } from '@/config/env';

// Server-side sanity bounds, independent of whatever limits the anchor
// itself enforces — guards against dust amounts below typical anchor fee
// floors and against fat-fingered/absurd amounts reaching the anchor at all.
const MIN_AMOUNT = 0.1;
const MAX_AMOUNT = 50_000;

const decimalAmountSchema = z
  .string()
  .regex(/^\d+(\.\d{1,7})?$/, 'Amount must be a positive decimal string')
  .refine((value) => Number(value) >= MIN_AMOUNT, `Amount must be at least ${MIN_AMOUNT}`)
  .refine((value) => Number(value) <= MAX_AMOUNT, `Amount must be at most ${MAX_AMOUNT}`);

// Only anchors this deployment is configured for (DEFAULT_ANCHOR_DOMAIN
// plus ANCHOR_DOMAINS). The domain decides which host the backend fetches
// stellar.toml from and, through that file, which endpoints it then calls
// with the platform's SEP-10 token, so it can't be left to the caller.
const anchorDomainSchema = z
  .string()
  .default(env.DEFAULT_ANCHOR_DOMAIN)
  .transform((value) => value.trim().toLowerCase())
  .refine((value) => allowedAnchorDomains.has(value), {
    message: 'Unsupported anchor domain',
  });

// Strips control/non-printable characters — this text gets broadcast live
// to the OBS overlay and dashboard over the WebSocket gateway, so it's
// sanitized at the boundary rather than trusted through to a render target
// this backend doesn't control.
const broadcastTextSchema = (maxLength: number) =>
  z
    .string()
    .max(maxLength)
    .transform((value) => value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim())
    .optional();

export const initiateTipSchema = z.object({
  channelId: z.string().uuid(),
  amount: decimalAmountSchema,
  assetCode: z.string().default(env.ASSET_CODE),
  anchorDomain: anchorDomainSchema,
  fanDisplayName: broadcastTextSchema(80),
  message: broadcastTextSchema(280),
});
export type InitiateTipInput = z.infer<typeof initiateTipSchema>;

export const initiateWithdrawalSchema = z.object({
  channelId: z.string().uuid(),
  amount: decimalAmountSchema,
  assetCode: z.string().default(env.ASSET_CODE),
  anchorDomain: anchorDomainSchema,
});
export type InitiateWithdrawalInput = z.infer<typeof initiateWithdrawalSchema>;
