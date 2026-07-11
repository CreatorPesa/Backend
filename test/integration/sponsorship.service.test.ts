import { randomUUID } from 'crypto';
import { prisma } from '@/lib/prisma';
import { ConflictError, ForbiddenError, NotFoundError } from '@/lib/errors';
import { resetDatabase } from '../helpers/reset-db';
import { createChannel, createUser } from '../helpers/factories';

jest.mock('@/modules/sponsorship/deliverable.service', () => ({
  findDeliverableVideo: jest.fn(),
}));
jest.mock('@/queue/on-chain-queue', () => ({
  enqueueAttestDelivery: jest.fn(),
}));

import { findDeliverableVideo } from '@/modules/sponsorship/deliverable.service';
import { enqueueAttestDelivery } from '@/queue/on-chain-queue';
import {
  attachEscrowContract,
  createDeal,
  detectAndAttestDelivery,
} from '@/modules/sponsorship/sponsorship.service';

const mockedFindDeliverable = findDeliverableVideo as jest.Mock;
const mockedEnqueueAttest = enqueueAttestDelivery as jest.Mock;

const dealInput = (channelId: string) => ({
  channelId,
  brandName: 'Acme Corp',
  brandEmail: 'sponsor@acme.test',
  amount: '500.00',
  assetCode: 'USDC',
  deliverableSpec: 'https://track.creatorpesa.app/acme-deal-42',
  disputeWindowHours: 72,
});

describe('sponsorship.service', () => {
  beforeEach(async () => {
    await resetDatabase();
    mockedFindDeliverable.mockReset();
    mockedEnqueueAttest.mockReset();
  });

  describe('createDeal', () => {
    it('creates a deal in NEGOTIATING status for the owning user', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);

      const deal = await createDeal(user.id, dealInput(channel.id));

      expect(deal.status).toBe('NEGOTIATING');
      expect(deal.channelId).toBe(channel.id);

      const auditEntry = await prisma.auditLog.findFirst({
        where: { action: 'SPONSORSHIP_DEAL_CREATED', entityId: deal.id },
      });
      expect(auditEntry).not.toBeNull();
    });

    it('rejects creating a deal for a channel the user does not own', async () => {
      const owner = await createUser();
      const attacker = await createUser();
      const channel = await createChannel(owner.id);

      await expect(createDeal(attacker.id, dealInput(channel.id))).rejects.toThrow(ForbiddenError);
    });
  });

  describe('attachEscrowContract', () => {
    it('moves a NEGOTIATING deal to FUNDED', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDeal(user.id, dealInput(channel.id));

      const updated = await attachEscrowContract(user.id, deal.id, 'CONTRACT_ID_1');

      expect(updated.status).toBe('FUNDED');
      expect(updated.escrowContractId).toBe('CONTRACT_ID_1');
      expect(updated.fundedAt).not.toBeNull();
    });

    it('refuses to attach escrow to a deal that is not NEGOTIATING', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDeal(user.id, dealInput(channel.id));
      await attachEscrowContract(user.id, deal.id, 'CONTRACT_ID_1');

      await expect(attachEscrowContract(user.id, deal.id, 'CONTRACT_ID_2')).rejects.toThrow(
        ConflictError,
      );
    });

    it('rejects a non-existent deal', async () => {
      const user = await createUser();
      await expect(attachEscrowContract(user.id, randomUUID(), 'X')).rejects.toThrow(NotFoundError);
    });
  });

  describe('detectAndAttestDelivery', () => {
    it('requires the deal to be FUNDED first', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDeal(user.id, dealInput(channel.id)); // still NEGOTIATING

      await expect(detectAndAttestDelivery(user.id, deal.id)).rejects.toThrow(ConflictError);
      expect(mockedFindDeliverable).not.toHaveBeenCalled();
    });

    it('returns matched:false and queues nothing when no deliverable is found', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDeal(user.id, dealInput(channel.id));
      await attachEscrowContract(user.id, deal.id, 'CONTRACT_ID_1');
      mockedFindDeliverable.mockResolvedValue(null);

      const result = await detectAndAttestDelivery(user.id, deal.id);

      expect(result.matched).toBe(false);
      expect(mockedEnqueueAttest).not.toHaveBeenCalled();

      const unchanged = await prisma.sponsorshipDeal.findUniqueOrThrow({ where: { id: deal.id } });
      expect(unchanged.attestationStatus).toBeNull();
    });

    it('queues attestation and marks attestationStatus PENDING when a deliverable is found', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDeal(user.id, dealInput(channel.id));
      await attachEscrowContract(user.id, deal.id, 'CONTRACT_ID_1');
      mockedFindDeliverable.mockResolvedValue({
        videoId: 'abc123',
        title: 'Sponsored video',
        publishedAt: new Date().toISOString(),
      });

      const result = await detectAndAttestDelivery(user.id, deal.id);

      expect(result.matched).toBe(true);
      expect(result.pending).toBe(true);
      expect(mockedEnqueueAttest).toHaveBeenCalledWith(
        expect.objectContaining({ dealId: deal.id, escrowContractId: 'CONTRACT_ID_1' }),
      );

      const updated = await prisma.sponsorshipDeal.findUniqueOrThrow({ where: { id: deal.id } });
      expect(updated.attestationStatus).toBe('PENDING');
      expect(updated.deliverableHash).toBe('abc123');
      // status only moves to DISPUTE_WINDOW once the worker confirms —
      // not here, on the synchronous request path.
      expect(updated.status).toBe('FUNDED');
    });
  });
});
