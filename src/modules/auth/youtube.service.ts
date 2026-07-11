import { getYoutubeClient } from '@/lib/google';
import { UpstreamServiceError, ConflictError } from '@/lib/errors';
import { logger } from '@/lib/logger';

export interface VerifiedChannel {
  youtubeChannelId: string;
  title: string;
  handle: string | null;
  thumbnailUrl: string | null;
}

// Confirms channel ownership the only way that's actually trustworthy: ask
// the YouTube Data API for the channel(s) owned by *this* access token
// (mine=true), rather than trusting a channel ID the client hands us.
export async function fetchOwnedChannel(accessToken: string): Promise<VerifiedChannel> {
  const youtube = getYoutubeClient(accessToken);

  let response;
  try {
    response = await youtube.channels.list({
      part: ['snippet'],
      mine: true,
      maxResults: 1,
    });
  } catch (err) {
    logger.error({ err }, 'youtube channels.list failed');
    throw new UpstreamServiceError('Could not reach YouTube Data API');
  }

  const channel = response.data.items?.[0];
  if (!channel?.id || !channel.snippet) {
    throw new UpstreamServiceError('No YouTube channel found for this Google account');
  }

  return {
    youtubeChannelId: channel.id,
    title: channel.snippet.title ?? 'Untitled channel',
    handle: channel.snippet.customUrl ?? null,
    thumbnailUrl: channel.snippet.thumbnails?.default?.url ?? null,
  };
}

export class ChannelAlreadyLinkedError extends ConflictError {
  constructor() {
    super('This YouTube channel is already linked to a different CreatorPesa account');
  }
}
