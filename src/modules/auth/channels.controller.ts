import type { Request, Response } from 'express';
import {
  linkWalletSchema,
  linkWalletToChannel,
  listChannelsForUser,
} from '@/modules/auth/channels.service';
import { UnauthorizedError } from '@/lib/errors';
import { paginationQuerySchema } from '@/lib/pagination';

export async function listMyChannels(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const pagination = paginationQuerySchema.parse(req.query);
  const channels = await listChannelsForUser(req.user.sub, pagination);
  res.status(200).json({ channels, pagination });
}

export async function linkWallet(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new UnauthorizedError();
  const { stellarAddress } = linkWalletSchema.parse(req.body);
  const channelId = req.params.channelId as string;

  const channel = await linkWalletToChannel({
    userId: req.user.sub,
    channelId,
    stellarAddress,
    traceId: req.id !== undefined ? String(req.id) : undefined,
  });
  // 202: the Creator Registry write is queued, not confirmed yet — poll
  // GET /channels/me or listen for the registry_confirmed WebSocket event.
  res.status(202).json({ channel });
}
