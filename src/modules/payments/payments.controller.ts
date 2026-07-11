import type { Request, Response } from 'express';
import { UnauthorizedError } from '@/lib/errors';
import { paginationQuerySchema } from '@/lib/pagination';
import {
  getPaymentEvent,
  initiateTip,
  initiateWithdrawal,
  listPaymentsForUser,
} from '@/modules/payments/payments.service';
import { initiateTipSchema, initiateWithdrawalSchema } from '@/modules/payments/payments.types';

function idempotencyKeyFrom(req: Request): string | undefined {
  const header = req.header('Idempotency-Key');
  return header && header.length > 0 ? header : undefined;
}

export async function createTip(req: Request, res: Response): Promise<void> {
  const input = initiateTipSchema.parse(req.body);
  const result = await initiateTip(input, idempotencyKeyFrom(req));
  res.status(201).json(result);
}

export async function createWithdrawal(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const input = initiateWithdrawalSchema.parse(req.body);
  const result = await initiateWithdrawal(req.user.sub, input, idempotencyKeyFrom(req));
  res.status(201).json(result);
}

export async function getPayment(req: Request, res: Response): Promise<void> {
  const paymentEvent = await getPaymentEvent(req.params.id as string);
  res.status(200).json({ paymentEvent });
}

export async function listMyPayments(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const pagination = paginationQuerySchema.parse(req.query);
  const paymentEvents = await listPaymentsForUser(req.user.sub, pagination);
  res.status(200).json({ paymentEvents, pagination });
}
