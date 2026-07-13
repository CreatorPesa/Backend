import { randomBytes } from 'crypto';
import { prisma } from '@/lib/prisma';
import { BadRequestError, ForbiddenError, NotFoundError } from '@/lib/errors';
import { withIdempotency } from '@/lib/idempotency';
import type { PaginationQuery } from '@/lib/pagination';
import { initiateSep24Deposit, initiateSep24Withdrawal } from '@/modules/payments/anchor.client';
import type { InitiateTipInput, InitiateWithdrawalInput } from '@/modules/payments/payments.types';

// Stellar text memos are capped at 28 bytes — this fits with room to spare
// and is unique enough to key anchor callbacks and reconciliation off of.
function generateMemo(): string {
  return randomBytes(10).toString('hex');
}

export async function initiateTip(input: InitiateTipInput, idempotencyKey?: string) {
  // The Idempotency-Key header is caller-supplied and this endpoint is
  // public (no session to key off), so the cache key folds in the
  // recipient channel — otherwise two fans who happen to reuse the same
  // header value (e.g. a naive frontend hardcoding one) would collide and
  // one would silently get back the other's anchor deposit session.
  const scopedKey = idempotencyKey ? `${input.channelId}:${idempotencyKey}` : undefined;
  return withIdempotency('tips', scopedKey, async () => {
    const channel = await prisma.channel.findUnique({ where: { id: input.channelId } });
    if (!channel) throw new NotFoundError('Channel not found');
    if (!channel.stellarAddress) {
      throw new BadRequestError('This creator has not linked a payout wallet yet');
    }

    const memo = generateMemo();

    // PaymentEvent + Tip are created atomically — a crash between the two
    // writes previously could leave an orphaned PaymentEvent with no Tip
    // attached to it.
    const paymentEvent = await prisma.$transaction(async (tx) => {
      const event = await tx.paymentEvent.create({
        data: {
          type: 'TIP_DEPOSIT',
          direction: 'INBOUND',
          status: 'PENDING',
          channelId: channel.id,
          anchorDomain: input.anchorDomain,
          memo,
          amount: input.amount,
          assetCode: input.assetCode,
        },
      });

      await tx.tip.create({
        data: {
          channelId: channel.id,
          paymentEventId: event.id,
          fanDisplayName: input.fanDisplayName,
          message: input.message,
          amount: input.amount,
          assetCode: input.assetCode,
        },
      });

      return event;
    });

    await prisma.auditLog.create({
      data: {
        action: 'PAYMENT_TIP_INITIATED',
        entityType: 'PaymentEvent',
        entityId: paymentEvent.id,
        metadata: { channelId: channel.id, amount: input.amount, assetCode: input.assetCode },
      },
    });

    const interactive = await initiateSep24Deposit({
      anchorDomain: input.anchorDomain,
      assetCode: input.assetCode,
      destinationAccount: channel.stellarAddress,
      amount: input.amount,
      memo,
    });

    const updated = await prisma.paymentEvent.update({
      where: { id: paymentEvent.id },
      data: { status: 'ANCHOR_PROCESSING', anchorTransactionId: interactive.id },
    });

    return { paymentEvent: updated, interactiveUrl: interactive.url };
  });
}

export async function initiateWithdrawal(
  userId: string,
  input: InitiateWithdrawalInput,
  idempotencyKey?: string,
) {
  // Folds userId into the cache key for the same reason as initiateTip's
  // scopedKey — without it, two different authenticated users reusing the
  // same Idempotency-Key header would collide, and one would get back a
  // cached withdrawal (paymentEvent, interactiveUrl) that belongs to the
  // other user's channel.
  const scopedKey = idempotencyKey ? `${userId}:${idempotencyKey}` : undefined;
  return withIdempotency('withdrawals', scopedKey, async () => {
    const channel = await prisma.channel.findUnique({ where: { id: input.channelId } });
    if (!channel) throw new NotFoundError('Channel not found');
    if (channel.userId !== userId) throw new ForbiddenError('You do not own this channel');
    if (!channel.stellarAddress) {
      throw new BadRequestError('Link a payout wallet before requesting a withdrawal');
    }

    const memo = generateMemo();

    const paymentEvent = await prisma.paymentEvent.create({
      data: {
        type: 'WITHDRAWAL',
        direction: 'OUTBOUND',
        status: 'PENDING',
        channelId: channel.id,
        anchorDomain: input.anchorDomain,
        memo,
        amount: input.amount,
        assetCode: input.assetCode,
      },
    });

    await prisma.auditLog.create({
      data: {
        actorUserId: userId,
        action: 'PAYMENT_WITHDRAWAL_INITIATED',
        entityType: 'PaymentEvent',
        entityId: paymentEvent.id,
        metadata: { channelId: channel.id, amount: input.amount, assetCode: input.assetCode },
      },
    });

    const interactive = await initiateSep24Withdrawal({
      anchorDomain: input.anchorDomain,
      assetCode: input.assetCode,
      account: channel.stellarAddress,
      amount: input.amount,
      memo,
    });

    const updated = await prisma.paymentEvent.update({
      where: { id: paymentEvent.id },
      data: { status: 'ANCHOR_PROCESSING', anchorTransactionId: interactive.id },
    });

    return { paymentEvent: updated, interactiveUrl: interactive.url };
  });
}

export async function getPaymentEvent(id: string) {
  const event = await prisma.paymentEvent.findUnique({ where: { id }, include: { tip: true } });
  if (!event) throw new NotFoundError('Payment not found');
  return event;
}

export async function listPaymentsForUser(userId: string, pagination: PaginationQuery) {
  return prisma.paymentEvent.findMany({
    where: { channel: { userId } },
    orderBy: { createdAt: 'desc' },
    include: { tip: true },
    take: pagination.take,
    skip: pagination.skip,
  });
}
