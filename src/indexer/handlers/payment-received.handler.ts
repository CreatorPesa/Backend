import { Prisma, type UnmatchedPaymentReason } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { redisPublisher } from '@/lib/redis';
import { lookupChannelId } from '@/indexer/known-accounts.cache';
import { REALTIME_CHANNELS } from '@/realtime/pubsub';
import { env } from '@/config/env';

export interface IncomingPayment {
  to: string;
  from: string;
  assetCode?: string;
  assetIssuer?: string;
  amount: string;
  transactionHash: string;
  memo?: string;
}

// Persists a payment to a known creator wallet that couldn't be reconciled,
// instead of leaving it recoverable only from a log line. These are rare
// relative to the full Horizon payments stream — this only ever runs once
// `channelId` has already resolved, i.e. for our own creators' wallets.
async function recordUnmatchedPayment(
  channelId: string,
  payment: IncomingPayment,
  reason: UnmatchedPaymentReason,
): Promise<void> {
  await prisma.unmatchedPayment.create({
    data: {
      channelId,
      stellarAddress: payment.to,
      fromAddress: payment.from,
      amount: new Prisma.Decimal(payment.amount),
      assetCode: payment.assetCode,
      memo: payment.memo,
      transactionHash: payment.transactionHash,
      reason,
    },
  });
}

// Reconciles a confirmed on-chain payment against the PaymentEvent created
// when the anchor deposit was initiated (matched by memo), and fans the
// update out over Redis pub/sub to WebSocket subscribers (dashboard, OBS
// overlay).
export async function handleIncomingPayment(payment: IncomingPayment): Promise<void> {
  if (payment.assetCode && payment.assetCode !== env.ASSET_CODE) return;
  // An asset code is not unique on Stellar: anyone can issue their own
  // "USDC". Without this check, a worthless token sent with a tip's memo to
  // a creator who trusts more than one issuer would settle the tip. Only
  // enforced when ASSET_ISSUER is configured.
  if (env.ASSET_ISSUER && payment.assetIssuer !== env.ASSET_ISSUER) {
    logger.warn(
      { payment, expectedIssuer: env.ASSET_ISSUER },
      'ignoring payment in an asset with the right code but the wrong issuer',
    );
    return;
  }

  const channelId = lookupChannelId(payment.to);
  if (!channelId) return; // not one of our creators' wallets

  if (!payment.memo) {
    logger.warn(
      { payment },
      'incoming payment to known creator wallet has no memo — cannot reconcile',
    );
    await recordUnmatchedPayment(channelId, payment, 'NO_MEMO');
    return;
  }

  const paymentEvent = await prisma.paymentEvent.findUnique({ where: { memo: payment.memo } });
  if (!paymentEvent) {
    logger.warn({ memo: payment.memo }, 'no matching payment event for incoming payment memo');
    await recordUnmatchedPayment(channelId, payment, 'NO_MATCHING_PAYMENT_EVENT');
    return;
  }

  if (paymentEvent.status === 'ONCHAIN_SETTLED') return; // already reconciled

  // A matching memo alone is not proof of a correct payment — someone could
  // observe a memo and submit a payment for less than what the anchor
  // session was opened for. Never settle on memo match without also
  // checking the amount actually received.
  const receivedAmount = new Prisma.Decimal(payment.amount);
  const expectedAmount = paymentEvent.amount;

  if (receivedAmount.lessThan(expectedAmount)) {
    const mismatched = await prisma.paymentEvent.update({
      where: { id: paymentEvent.id },
      data: {
        status: 'AMOUNT_MISMATCH',
        stellarTxHash: payment.transactionHash,
        receivedAmount,
        errorReason: `Expected ${expectedAmount.toString()} ${paymentEvent.assetCode}, received ${receivedAmount.toString()}`,
      },
    });
    logger.error(
      {
        paymentEventId: mismatched.id,
        expected: expectedAmount.toString(),
        received: receivedAmount.toString(),
      },
      'on-chain payment underpaid relative to payment event — flagged for manual review',
    );
    return;
  }

  if (receivedAmount.greaterThan(expectedAmount)) {
    logger.warn(
      {
        paymentEventId: paymentEvent.id,
        expected: expectedAmount.toString(),
        received: receivedAmount.toString(),
      },
      'on-chain payment overpaid relative to payment event — settling anyway',
    );
  }

  const updated = await prisma.paymentEvent.update({
    where: { id: paymentEvent.id },
    data: { status: 'ONCHAIN_SETTLED', stellarTxHash: payment.transactionHash, receivedAmount },
  });

  logger.info(
    { paymentEventId: updated.id, channelId, txHash: payment.transactionHash },
    'payment reconciled on-chain',
  );

  await redisPublisher.publish(
    REALTIME_CHANNELS.channelUpdates(channelId),
    JSON.stringify({ type: 'payment_settled', paymentEventId: updated.id, amount: payment.amount }),
  );
}
