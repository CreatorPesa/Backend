import { Router } from 'express';
import { asyncHandler } from '@/lib/async-handler';
import { requireAuth } from '@/middleware/require-auth';
import {
  attachEscrowHandler,
  createDealHandler,
  detectDeliveryHandler,
  getDealHandler,
  listDealsHandler,
} from '@/modules/sponsorship/sponsorship.controller';

export const sponsorshipRouter = Router();

sponsorshipRouter.use(requireAuth);
sponsorshipRouter.post('/deals', asyncHandler(createDealHandler));
sponsorshipRouter.get('/deals', asyncHandler(listDealsHandler));
sponsorshipRouter.get('/deals/:dealId', asyncHandler(getDealHandler));
sponsorshipRouter.post('/deals/:dealId/escrow', asyncHandler(attachEscrowHandler));
sponsorshipRouter.post('/deals/:dealId/detect-delivery', asyncHandler(detectDeliveryHandler));
