import type { Request, Response } from 'express';
import { fileDispute, resolveDispute } from '@/modules/sponsorship/sponsorship.service';
import { fileDisputeSchema, resolveDisputeSchema } from '@/modules/sponsorship/sponsorship.types';

export async function fileDisputeHandler(req: Request, res: Response): Promise<void> {
  const { reason } = fileDisputeSchema.parse(req.body);
  const traceId = req.id !== undefined ? String(req.id) : undefined;
  const deal = await fileDispute(req.params.dealId as string, reason, traceId);
  res.status(200).json({ deal });
}

export async function resolveDisputeHandler(req: Request, res: Response): Promise<void> {
  const { outcome, notes } = resolveDisputeSchema.parse(req.body);
  const traceId = req.id !== undefined ? String(req.id) : undefined;
  const result = await resolveDispute(req.params.dealId as string, outcome, notes, traceId);
  res.status(202).json(result);
}
