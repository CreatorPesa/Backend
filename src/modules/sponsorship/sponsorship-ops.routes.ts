import { Router } from 'express';
import { asyncHandler } from '@/lib/async-handler';
import { requireOpsAuth } from '@/middleware/require-ops-auth';
import {
  fileDisputeHandler,
  resolveDisputeHandler,
} from '@/modules/sponsorship/sponsorship-ops.controller';

// Separate from sponsorship.routes.ts (and its blanket requireAuth) because
// these actions have no creator or brand session to authenticate against —
// see the OPS_API_KEY comment in config/env.ts. Must be mounted ahead of
// the /sponsorship router in routes/index.ts so this more specific prefix
// is matched first.
export const sponsorshipOpsRouter = Router();

sponsorshipOpsRouter.use(requireOpsAuth);
sponsorshipOpsRouter.post('/deals/:dealId/dispute', asyncHandler(fileDisputeHandler));
sponsorshipOpsRouter.post('/deals/:dealId/resolve', asyncHandler(resolveDisputeHandler));
