import { prisma } from '@/lib/prisma';
import { resetDatabase } from '../helpers/reset-db';
import { createChannel, createUser, fakeMemo, fakeStellarAddress } from '../helpers/factories';

jest.mock('@/indexer/known-accounts.cache', () => ({
  lookupChannelId: jest.fn(),
}));

import { lookupChannelId } from '@/indexer/known-accounts.cache';
import { handleIncomingPayment } from '@/indexer/handlers/payment-received.handler';

const mockedLookup = lookupChannelId as jest.Mock;

describe('handleIncomingPayment', () => {
  beforeEach(async () => {
    await resetDatabase();
    mockedLookup.mockReset();
  });

  async function createPendingPaymentEvent(channelId: string, amount: string, memo: string) {
    return prisma.paymentEvent.create({
      data: {
        type: 'TIP_DEPOSIT',
        direction: 'INBOUND',
        status: 'ANCHOR_PROCESSING',
        channelId,
        anchorDomain: 'testanchor.stellar.org',
        memo,
        amount,
        assetCode: 'USDC',
      },
    });
  }

  it('settles when the received amount matches exactly', async () => {
    const user = await createUser();
    const channel = await createChannel(user.id, { stellarAddress: fakeStellarAddress() });
    const memo = fakeMemo();
    const event = await createPendingPaymentEvent(channel.id, '5.0000000', memo);
    mockedLookup.mockReturnValue(channel.id);

    await handleIncomingPayment({
      to: channel.stellarAddress!,
      from: 'GSOMEFAN',
      assetCode: 'USDC',
      amount: '5',
      transactionHash: 'txhash1',
      memo,
    });

    const updated = await prisma.paymentEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(updated.status).toBe('ONCHAIN_SETTLED');
    expect(updated.stellarTxHash).toBe('txhash1');
    expect(updated.receivedAmount?.toString()).toBe('5');
  });

  it('settles on overpayment but does not throw', async () => {
    const user = await createUser();
    const channel = await createChannel(user.id, { stellarAddress: fakeStellarAddress() });
    const memo = fakeMemo();
    const event = await createPendingPaymentEvent(channel.id, '5.0000000', memo);
    mockedLookup.mockReturnValue(channel.id);

    await handleIncomingPayment({
      to: channel.stellarAddress!,
      from: 'GSOMEFAN',
      assetCode: 'USDC',
      amount: '5.5',
      transactionHash: 'txhash2',
      memo,
    });

    const updated = await prisma.paymentEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(updated.status).toBe('ONCHAIN_SETTLED');
    // The ledger keeps the real received figure, not the originally
    // expected amount — otherwise the overpaid surplus is unaccounted for.
    expect(updated.receivedAmount?.toString()).toBe('5.5');
  });

  it('flags AMOUNT_MISMATCH instead of settling on underpayment', async () => {
    const user = await createUser();
    const channel = await createChannel(user.id, { stellarAddress: fakeStellarAddress() });
    const memo = fakeMemo();
    const event = await createPendingPaymentEvent(channel.id, '5.0000000', memo);
    mockedLookup.mockReturnValue(channel.id);

    await handleIncomingPayment({
      to: channel.stellarAddress!,
      from: 'GSOMEFAN',
      assetCode: 'USDC',
      amount: '0.01',
      transactionHash: 'txhash3',
      memo,
    });

    const updated = await prisma.paymentEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(updated.status).toBe('AMOUNT_MISMATCH');
    expect(updated.errorReason).toContain('Expected 5');
    expect(updated.stellarTxHash).toBe('txhash3'); // recorded for investigation
    expect(updated.receivedAmount?.toString()).toBe('0.01');
  });

  it('is a no-op when the destination account is not a known creator wallet', async () => {
    mockedLookup.mockReturnValue(undefined);

    await expect(
      handleIncomingPayment({
        to: 'GUNRELATED',
        from: 'GSOMEFAN',
        assetCode: 'USDC',
        amount: '5',
        transactionHash: 'txhash4',
        memo: fakeMemo(),
      }),
    ).resolves.toBeUndefined();
  });

  it('is a no-op when no PaymentEvent matches the memo', async () => {
    const user = await createUser();
    const channel = await createChannel(user.id, { stellarAddress: fakeStellarAddress() });
    mockedLookup.mockReturnValue(channel.id);

    await expect(
      handleIncomingPayment({
        to: channel.stellarAddress!,
        from: 'GSOMEFAN',
        assetCode: 'USDC',
        amount: '5',
        transactionHash: 'txhash5',
        memo: fakeMemo(), // no PaymentEvent created for this memo
      }),
    ).resolves.toBeUndefined();
  });

  it('does not re-process an already-settled PaymentEvent', async () => {
    const user = await createUser();
    const channel = await createChannel(user.id, { stellarAddress: fakeStellarAddress() });
    const memo = fakeMemo();
    const event = await prisma.paymentEvent.create({
      data: {
        type: 'TIP_DEPOSIT',
        direction: 'INBOUND',
        status: 'ONCHAIN_SETTLED',
        channelId: channel.id,
        anchorDomain: 'testanchor.stellar.org',
        memo,
        amount: '5.0000000',
        assetCode: 'USDC',
        stellarTxHash: 'original-hash',
      },
    });
    mockedLookup.mockReturnValue(channel.id);

    await handleIncomingPayment({
      to: channel.stellarAddress!,
      from: 'GSOMEFAN',
      assetCode: 'USDC',
      amount: '5',
      transactionHash: 'a-different-hash',
      memo,
    });

    const unchanged = await prisma.paymentEvent.findUniqueOrThrow({ where: { id: event.id } });
    expect(unchanged.stellarTxHash).toBe('original-hash'); // untouched
  });
});
