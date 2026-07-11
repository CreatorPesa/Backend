import { Router } from 'express';
import { healthRouter } from '@/routes/health.routes';
import { docsRouter } from '@/routes/docs.routes';
import { authRouter } from '@/modules/auth/auth.routes';
import { channelsRouter } from '@/modules/auth/channels.routes';
import { paymentsRouter } from '@/modules/payments/payments.routes';
import { sponsorshipRouter } from '@/modules/sponsorship/sponsorship.routes';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use(docsRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/channels', channelsRouter);
apiRouter.use('/payments', paymentsRouter);
apiRouter.use('/sponsorship', sponsorshipRouter);
