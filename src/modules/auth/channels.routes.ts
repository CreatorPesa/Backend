import { Router } from 'express';
import { asyncHandler } from '@/lib/async-handler';
import { requireAuth } from '@/middleware/require-auth';
import { linkWallet, listMyChannels } from '@/modules/auth/channels.controller';

export const channelsRouter = Router();

channelsRouter.get('/me', requireAuth, asyncHandler(listMyChannels));
channelsRouter.post('/:channelId/link-wallet', requireAuth, asyncHandler(linkWallet));
