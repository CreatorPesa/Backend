import { randomUUID } from 'crypto';
import { prisma } from '@/lib/prisma';
import { ConflictError, ForbiddenError, NotFoundError } from '@/lib/errors';
import { resetDatabase } from '../helpers/reset-db';
import { createChannel, createUser } from '../helpers/factories';

jest.mock('@/modules/sponsorship/deliverable.service', () => ({
  findDeliverableVideo: jest.fn(),
}));
jest.mock('@/modules/sponsorship/escrow.service', () => ({
  verifyEscrowFunded: jest.fn(),
}));
jest.mock('@/queue/on-chain-queue', () => ({
  enqueueAttestDelivery: jest.fn(),
  enqueueReleaseEscrow: jest.fn(),
  enqueueRefundEscrow: jest.fn(),
}));

import { findDeliverableVideo } from '@/modules/sponsorship/deliverable.service';
import { verifyEscrowFunded } from '@/modules/sponsorship/escrow.service';
import {
  enqueueAttestDelivery,
  enqueueRefundEscrow,
  enqueueReleaseEscrow,
} from '@/queue/on-chain-queue';
import {
  attachEscrowContract,
  createDeal,
  detectAndAttestDelivery,
  fileDispute,
  resolveDispute,
} from '@/modules/sponsorship/sponsorship.service';

const mockedFindDeliverable = findDeliverableVideo as jest.Mock;
const mockedVerifyEscrowFunded = verifyEscrowFunded as jest.Mock;
const mockedEnqueueAttest = enqueueAttestDelivery as jest.Mock;
const mockedEnqueueRelease = enqueueReleaseEscrow as jest.Mock;
const mockedEnqueueRefund = enqueueRefundEscrow as jest.Mock;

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
    mockedEnqueueRelease.mockReset();
    mockedEnqueueRefund.mockReset();
    mockedVerifyEscrowFunded.mockReset();
    mockedVerifyEscrowFunded.mockResolvedValue({
      funded: true,
      amount: '500.00',
      asset_code: 'USDC',
    });
  });

  async function createDealInDisputeWindow(userId: string, channelId: string) {
    const deal = await createDeal(userId, dealInput(channelId));
    await attachEscrowContract(userId, deal.id, 'CONTRACT_ID_1');
    return prisma.sponsorshipDeal.update({
      where: { id: deal.id },
      data: {
        status: 'DISPUTE_WINDOW',
        disputeWindowEndsAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
  }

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
    it('moves a NEGOTIATING deal to FUNDED when the contract is verified funded on-chain', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDeal(user.id, dealInput(channel.id));

      const updated = await attachEscrowContract(user.id, deal.id, 'CONTRACT_ID_1');

      expect(mockedVerifyEscrowFunded).toHaveBeenCalledWith({
        escrowContractId: 'CONTRACT_ID_1',
        dealId: deal.id,
      });
      expect(updated.status).toBe('FUNDED');
      expect(updated.escrowContractId).toBe('CONTRACT_ID_1');
      expect(updated.fundedAt).not.toBeNull();
    });

    it('refuses to trust a client-supplied contract id that is not actually funded on-chain', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDeal(user.id, dealInput(channel.id));
      mockedVerifyEscrowFunded.mockResolvedValue({ funded: false });

      await expect(attachEscrowContract(user.id, deal.id, 'CONTRACT_ID_1')).rejects.toThrow(
        ConflictError,
      );

      const unchanged = await prisma.sponsorshipDeal.findUniqueOrThrow({ where: { id: deal.id } });
      expect(unchanged.status).toBe('NEGOTIATING');
    });

    it('refuses when the on-chain funded amount does not match the agreed deal amount', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDeal(user.id, dealInput(channel.id)); // agreed amount 500.00
      mockedVerifyEscrowFunded.mockResolvedValue({
        funded: true,
        amount: '250.00',
        asset_code: 'USDC',
      });

      await expect(attachEscrowContract(user.id, deal.id, 'CONTRACT_ID_1')).rejects.toThrow(
        ConflictError,
      );
    });

    it('refuses when the on-chain funded asset does not match the deal asset', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDeal(user.id, dealInput(channel.id));
      mockedVerifyEscrowFunded.mockResolvedValue({
        funded: true,
        amount: '500.00',
        asset_code: 'EURC',
      });

      await expect(attachEscrowContract(user.id, deal.id, 'CONTRACT_ID_1')).rejects.toThrow(
        ConflictError,
      );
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

  describe('fileDispute', () => {
    it('moves a deal from DISPUTE_WINDOW to DISPUTED', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDealInDisputeWindow(user.id, channel.id);

      const updated = await fileDispute(deal.id, 'Video was taken down before the window ended');

      expect(updated.status).toBe('DISPUTED');
      expect(updated.disputeReason).toBe('Video was taken down before the window ended');
      expect(updated.disputedAt).not.toBeNull();

      const auditEntry = await prisma.auditLog.findFirst({
        where: { action: 'SPONSORSHIP_DEAL_DISPUTED', entityId: deal.id },
      });
      expect(auditEntry).not.toBeNull();
    });

    it('refuses to dispute a deal outside its dispute window', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDeal(user.id, dealInput(channel.id)); // still NEGOTIATING

      await expect(fileDispute(deal.id, 'too early')).rejects.toThrow(ConflictError);
    });

    it('rejects a non-existent deal', async () => {
      await expect(fileDispute(randomUUID(), 'reason')).rejects.toThrow(NotFoundError);
    });
  });

  describe('resolveDispute', () => {
    it('queues a release with resolvedDispute:true when ruling for the creator', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDealInDisputeWindow(user.id, channel.id);
      await fileDispute(deal.id, 'brand claims deliverable was late');

      const result = await resolveDispute(deal.id, 'RELEASE', 'Delivered within the agreed spec');

      expect(result.pending).toBe(true);
      expect(result.deal.releaseStatus).toBe('PENDING');
      expect(result.deal.resolutionNotes).toBe('Delivered within the agreed spec');
      expect(mockedEnqueueRelease).toHaveBeenCalledWith(
        expect.objectContaining({ dealId: deal.id, resolvedDispute: true }),
      );
      expect(mockedEnqueueRefund).not.toHaveBeenCalled();
    });

    it('queues a refund with the resolution reason when ruling against the creator', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDealInDisputeWindow(user.id, channel.id);
      await fileDispute(deal.id, 'brand claims deliverable was late');

      const result = await resolveDispute(deal.id, 'REFUND', 'Deliverable missed the spec');

      expect(result.deal.releaseStatus).toBe('PENDING');
      expect(mockedEnqueueRefund).toHaveBeenCalledWith(
        expect.objectContaining({ dealId: deal.id, reason: 'Deliverable missed the spec' }),
      );
      expect(mockedEnqueueRelease).not.toHaveBeenCalled();
    });

    it('refuses to resolve a deal that is not disputed', async () => {
      const user = await createUser();
      const channel = await createChannel(user.id);
      const deal = await createDealInDisputeWindow(user.id, channel.id); // DISPUTE_WINDOW, not DISPUTED

      await expect(resolveDispute(deal.id, 'RELEASE', undefined)).rejects.toThrow(ConflictError);
      expect(mockedEnqueueRelease).not.toHaveBeenCalled();
    });

    it('rejects a non-existent deal', async () => {
      await expect(resolveDispute(randomUUID(), 'RELEASE', undefined)).rejects.toThrow(
        NotFoundError,
      );
    });
  });
});
