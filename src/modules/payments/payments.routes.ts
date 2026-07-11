import { Router } from 'express';
import { asyncHandler } from '@/lib/async-handler';
import { requireAuth } from '@/middleware/require-auth';
import { tippingRateLimiter } from '@/middleware/rate-limit';
import {
  createTip,
  createWithdrawal,
  getPayment,
  listMyPayments,
} from '@/modules/payments/payments.controller';

export const paymentsRouter = Router();

// Public — fans tip without an account.
paymentsRouter.post('/tips', tippingRateLimiter, asyncHandler(createTip));
paymentsRouter.get('/:id', asyncHandler(getPayment));

// Authenticated — creator payout and history.
paymentsRouter.post('/withdrawals', requireAuth, asyncHandler(createWithdrawal));
paymentsRouter.get('/', requireAuth, asyncHandler(listMyPayments));
