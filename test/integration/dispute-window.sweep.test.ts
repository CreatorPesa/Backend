import { prisma } from '@/lib/prisma';
import { resetDatabase } from '../helpers/reset-db';
import { createChannel, createUser } from '../helpers/factories';

jest.mock('@/queue/on-chain-queue', () => ({
  enqueueReleaseEscrow: jest.fn(),
}));

import { enqueueReleaseEscrow } from '@/queue/on-chain-queue';
import { sweepExpiredDisputeWindows } from '@/modules/sponsorship/dispute-window.sweep';

const mockedEnqueueRelease = enqueueReleaseEscrow as jest.Mock;

async function createDeal(overrides: Parameters<typeof prisma.sponsorshipDeal.create>[0]['data']) {
  const user = await createUser();
  const channel = await createChannel(user.id);
  return prisma.sponsorshipDeal.create({
    data: {
      channelId: channel.id,
      brandName: 'Acme Corp',
      brandEmail: 'sponsor@acme.test',
      amount: '500.00',
      assetCode: 'USDC',
      deliverableSpec: 'https://track.creatorpesa.app/acme-deal-42',
      escrowContractId: 'CONTRACT_ID_1',
      ...overrides,
    },
  });
}

describe('sweepExpiredDisputeWindows', () => {
  beforeEach(async () => {
    await resetDatabase();
    mockedEnqueueRelease.mockReset();
  });

  it('queues an undisputed release for a deal whose window has elapsed', async () => {
    const deal = await createDeal({
      status: 'DISPUTE_WINDOW',
      disputeWindowEndsAt: new Date(Date.now() - 60_000),
    });

    await sweepExpiredDisputeWindows();

    expect(mockedEnqueueRelease).toHaveBeenCalledWith(
      expect.objectContaining({
        dealId: deal.id,
        escrowContractId: 'CONTRACT_ID_1',
        resolvedDispute: false,
      }),
    );

    const updated = await prisma.sponsorshipDeal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(updated.releaseStatus).toBe('PENDING');
  });

  it('leaves a deal whose window has not elapsed alone', async () => {
    await createDeal({
      status: 'DISPUTE_WINDOW',
      disputeWindowEndsAt: new Date(Date.now() + 60_000),
    });

    await sweepExpiredDisputeWindows();

    expect(mockedEnqueueRelease).not.toHaveBeenCalled();
  });

  it('does not re-queue a deal already queued for release', async () => {
    await createDeal({
      status: 'DISPUTE_WINDOW',
      disputeWindowEndsAt: new Date(Date.now() - 60_000),
      releaseStatus: 'PENDING',
    });

    await sweepExpiredDisputeWindows();

    expect(mockedEnqueueRelease).not.toHaveBeenCalled();
  });

  it('does not touch a disputed deal even if its window has elapsed', async () => {
    await createDeal({
      status: 'DISPUTED',
      disputeWindowEndsAt: new Date(Date.now() - 60_000),
    });

    await sweepExpiredDisputeWindows();

    expect(mockedEnqueueRelease).not.toHaveBeenCalled();
  });
});
