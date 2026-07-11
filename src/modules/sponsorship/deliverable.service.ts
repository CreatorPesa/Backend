import { google } from 'googleapis';
import { env } from '@/config/env';
import { logger } from '@/lib/logger';

const youtube = google.youtube({ version: 'v3', auth: env.YOUTUBE_API_KEY });

export interface DeliverableMatch {
  videoId: string;
  title: string;
  publishedAt: string;
}

// Polls a channel's recent uploads for a video whose description contains
// the agreed deliverable spec (typically a tracking link or required
// phrase). This is an oracle assertion, not proof — the video could be
// deleted or edited later — so detection triggers attestation plus a
// dispute window, never an instant payout.
export async function findDeliverableVideo(
  youtubeChannelId: string,
  deliverableSpec: string,
): Promise<DeliverableMatch | null> {
  let response;
  try {
    response = await youtube.search.list({
      part: ['snippet'],
      channelId: youtubeChannelId,
      order: 'date',
      type: ['video'],
      maxResults: 10,
    });
  } catch (err) {
    logger.error(
      { err, youtubeChannelId },
      'youtube search.list failed during deliverable detection',
    );
    return null;
  }

  for (const item of response.data.items ?? []) {
    const description = item.snippet?.description ?? '';
    if (item.id?.videoId && description.includes(deliverableSpec)) {
      return {
        videoId: item.id.videoId,
        title: item.snippet?.title ?? 'Untitled video',
        publishedAt: item.snippet?.publishedAt ?? new Date().toISOString(),
      };
    }
  }

  return null;
}
