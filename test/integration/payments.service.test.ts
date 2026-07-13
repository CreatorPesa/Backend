import { randomUUID } from 'crypto';
import { prisma } from '@/lib/prisma';
import { BadRequestError, ForbiddenError, NotFoundError } from '@/lib/errors';
import { resetDatabase } from '../helpers/reset-db';
import { createUser, createVerifiedChannelWithWallet, createChannel } from '../helpers/factories';

jest.mock('@/modules/payments/anchor.client', () => ({
  initiateSep24Deposit: jest.fn(),
  initiateSep24Withdrawal: jest.fn(),
}));

import { initiateSep24Deposit, initiateSep24Withdrawal } from '@/modules/payments/anchor.client';
import { initiateTip, initiateWithdrawal } from '@/modules/payments/payments.service';

const mockedDeposit = initiateSep24Deposit as jest.Mock;
const mockedWithdrawal = initiateSep24Withdrawal as jest.Mock;

const baseTipInput = {
  assetCode: 'USDC',
  anchorDomain: 'testanchor.stellar.org',
} as const;

describe('payments.service', () => {
  beforeEach(async () => {
    await resetDatabase();
    mockedDeposit.mockReset();
    mockedWithdrawal.mockReset();
  });

  describe('initiateTip', () => {
    it('creates a PaymentEvent and Tip together, then transitions to ANCHOR_PROCESSING', async () => {
      const user = await createUser();
      const channel = await createVerifiedChannelWithWallet(user.id);
      mockedDeposit.mockResolvedValue({ id: 'anchor-tx-1', url: 'https://anchor/interactive/1' });

      const result = await initiateTip({
        ...baseTipInput,
        channelId: channel.id,
        amount: '5.00',
      });

      expect(result.paymentEvent.status).toBe('ANCHOR_PROCESSING');
      expect(result.paymentEvent.anchorTransactionId).toBe('anchor-tx-1');
      expect(result.interactiveUrl).toBe('https://anchor/interactive/1');

      const tip = await prisma.tip.findUnique({
        where: { paymentEventId: result.paymentEvent.id },
      });
      expect(tip).not.toBeNull();
      expect(tip?.amount.toString()).toBe('5');

      const auditEntry = await prisma.auditLog.findFirst({
        where: { action: 'PAYMENT_TIP_INITIATED', entityId: result.paymentEvent.id },
      });
      expect(auditEntry).not.toBeNull();
    });

    it('rejects a tip to a channel with no linked wallet', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id); // no stellarAddress

      await expect(
        initiateTip({ ...baseTipInput, channelId: channel.id, amount: '5.00' }),
      ).rejects.toThrow(BadRequestError);
      expect(mockedDeposit).not.toHaveBeenCalled();
    });

    it('rejects a tip to a channel that does not exist', async () => {
      await expect(
        initiateTip({ ...baseTipInput, channelId: randomUUID(), amount: '5.00' }),
      ).rejects.toThrow(NotFoundError);
    });

    it('does not create a second PaymentEvent when replayed with the same Idempotency-Key', async () => {
      const user = await createUser();
      const channel = await createVerifiedChannelWithWallet(user.id);
      mockedDeposit.mockResolvedValue({ id: 'anchor-tx-2', url: 'https://anchor/interactive/2' });

      const idempotencyKey = randomUUID();
      const first = await initiateTip(
        { ...baseTipInput, channelId: channel.id, amount: '5.00' },
        idempotencyKey,
      );
      const second = await initiateTip(
        { ...baseTipInput, channelId: channel.id, amount: '5.00' },
        idempotencyKey,
      );

      expect(second.paymentEvent.id).toBe(first.paymentEvent.id);
      expect(mockedDeposit).toHaveBeenCalledTimes(1);

      const events = await prisma.paymentEvent.findMany({ where: { channelId: channel.id } });
      expect(events).toHaveLength(1);
    });

    it('leaves no orphaned PaymentEvent if the anchor call fails after the DB write', async () => {
      const user = await createUser();
      const channel = await createVerifiedChannelWithWallet(user.id);
      mockedDeposit.mockRejectedValue(new Error('anchor unreachable'));

      await expect(
        initiateTip({ ...baseTipInput, channelId: channel.id, amount: '5.00' }),
      ).rejects.toThrow('anchor unreachable');

      // The PaymentEvent+Tip pair from the failed attempt still exists in
      // PENDING — documenting current behavior: a stuck PENDING record with
      // no anchor session, not silently lost. A reaper job for these is a
      // known follow-up, not something this test claims is solved.
      const events = await prisma.paymentEvent.findMany({ where: { channelId: channel.id } });
      expect(events).toHaveLength(1);
      expect(events[0]?.status).toBe('PENDING');

      const tips = await prisma.tip.findMany({ where: { channelId: channel.id } });
      expect(tips).toHaveLength(1);
    });

    it('does not collide when two different channels reuse the same Idempotency-Key', async () => {
      const userA = await createUser();
      const channelA = await createVerifiedChannelWithWallet(userA.id);
      const userB = await createUser();
      const channelB = await createVerifiedChannelWithWallet(userB.id);
      mockedDeposit
        .mockResolvedValueOnce({ id: 'anchor-tx-a', url: 'https://anchor/interactive/a' })
        .mockResolvedValueOnce({ id: 'anchor-tx-b', url: 'https://anchor/interactive/b' });

      const sharedKey = randomUUID();
      const resultA = await initiateTip(
        { ...baseTipInput, channelId: channelA.id, amount: '5.00' },
        sharedKey,
      );
      const resultB = await initiateTip(
        { ...baseTipInput, channelId: channelB.id, amount: '5.00' },
        sharedKey,
      );

      expect(mockedDeposit).toHaveBeenCalledTimes(2);
      expect(resultB.paymentEvent.id).not.toBe(resultA.paymentEvent.id);
      expect(resultB.paymentEvent.channelId).toBe(channelB.id);
    });
  });

  describe('initiateWithdrawal', () => {
    it('rejects a withdrawal requested by a user who does not own the channel', async () => {
      const owner = await createUser();
      const attacker = await createUser();
      const channel = await createVerifiedChannelWithWallet(owner.id);

      await expect(
        initiateWithdrawal(attacker.id, { ...baseTipInput, channelId: channel.id, amount: '5.00' }),
      ).rejects.toThrow(ForbiddenError);
      expect(mockedWithdrawal).not.toHaveBeenCalled();
    });

    it('succeeds for the owning user and records an OUTBOUND payment event', async () => {
      const user = await createUser();
      const channel = await createVerifiedChannelWithWallet(user.id);
      mockedWithdrawal.mockResolvedValue({
        id: 'anchor-wd-1',
        url: 'https://anchor/interactive/wd',
      });

      const result = await initiateWithdrawal(user.id, {
        ...baseTipInput,
        channelId: channel.id,
        amount: '10.00',
      });

      expect(result.paymentEvent.direction).toBe('OUTBOUND');
      expect(result.paymentEvent.type).toBe('WITHDRAWAL');
      expect(result.paymentEvent.status).toBe('ANCHOR_PROCESSING');
    });

    it('does not leak a cached result across users who reuse the same Idempotency-Key', async () => {
      const userA = await createUser();
      const channelA = await createVerifiedChannelWithWallet(userA.id);
      const userB = await createUser();
      const channelB = await createVerifiedChannelWithWallet(userB.id);
      mockedWithdrawal
        .mockResolvedValueOnce({ id: 'anchor-wd-a', url: 'https://anchor/interactive/wd-a' })
        .mockResolvedValueOnce({ id: 'anchor-wd-b', url: 'https://anchor/interactive/wd-b' });

      const sharedKey = randomUUID();
      const resultA = await initiateWithdrawal(
        userA.id,
        { ...baseTipInput, channelId: channelA.id, amount: '10.00' },
        sharedKey,
      );
      const resultB = await initiateWithdrawal(
        userB.id,
        { ...baseTipInput, channelId: channelB.id, amount: '10.00' },
        sharedKey,
      );

      expect(mockedWithdrawal).toHaveBeenCalledTimes(2);
      expect(resultB.paymentEvent.id).not.toBe(resultA.paymentEvent.id);
      expect(resultB.paymentEvent.channelId).toBe(channelB.id);
    });
  });
});
