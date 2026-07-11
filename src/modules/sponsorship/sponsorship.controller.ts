import type { Request, Response } from 'express';
import { UnauthorizedError } from '@/lib/errors';
import { paginationQuerySchema } from '@/lib/pagination';
import {
  attachEscrowContract,
  createDeal,
  detectAndAttestDelivery,
  getDeal,
  listDealsForUser,
} from '@/modules/sponsorship/sponsorship.service';
import { attachEscrowSchema, createDealSchema } from '@/modules/sponsorship/sponsorship.types';

export async function createDealHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const input = createDealSchema.parse(req.body);
  const deal = await createDeal(req.user.sub, input);
  res.status(201).json({ deal });
}

export async function listDealsHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const pagination = paginationQuerySchema.parse(req.query);
  const deals = await listDealsForUser(req.user.sub, pagination);
  res.status(200).json({ deals, pagination });
}

export async function getDealHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const deal = await getDeal(req.user.sub, req.params.dealId as string);
  res.status(200).json({ deal });
}

export async function attachEscrowHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const { escrowContractId } = attachEscrowSchema.parse(req.body);
  const deal = await attachEscrowContract(
    req.user.sub,
    req.params.dealId as string,
    escrowContractId,
  );
  res.status(200).json({ deal });
}

export async function detectDeliveryHandler(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const traceId = req.id !== undefined ? String(req.id) : undefined;
  const result = await detectAndAttestDelivery(req.user.sub, req.params.dealId as string, traceId);
  // 202 when a deliverable was found and attestation is queued (not yet
  // confirmed on-chain); 200 when no matching video was found this check.
  res.status(result.matched ? 202 : 200).json(result);
}
