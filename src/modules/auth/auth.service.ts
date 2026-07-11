import { randomUUID } from 'crypto';
import { prisma } from '@/lib/prisma';
import { UpstreamServiceError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { createOAuthClient, GOOGLE_OAUTH_SCOPES } from '@/lib/google';
import { fetchOwnedChannel } from '@/modules/auth/youtube.service';
import type { GoogleProfile } from '@/modules/auth/auth.types';
import type { User } from '@prisma/client';

export function buildGoogleAuthUrl(state: string): string {
  const client = createOAuthClient();
  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: GOOGLE_OAUTH_SCOPES,
    state,
  });
}

export function generateOAuthState(): string {
  return randomUUID();
}

async function exchangeCodeForProfile(
  code: string,
): Promise<{ profile: GoogleProfile; youtubeAccessToken: string }> {
  const client = createOAuthClient();

  let tokens;
  try {
    ({ tokens } = await client.getToken(code));
  } catch (err) {
    logger.error({ err }, 'google oauth code exchange failed');
    throw new UpstreamServiceError('Failed to exchange authorization code with Google');
  }

  if (!tokens.id_token || !tokens.access_token) {
    throw new UpstreamServiceError('Google did not return the expected OAuth tokens');
  }

  const ticket = await client.verifyIdToken({
    idToken: tokens.id_token,
    audience: process.env.GOOGLE_CLIENT_ID,
  });
  const payload = ticket.getPayload();
  if (!payload?.sub || !payload.email) {
    throw new UpstreamServiceError('Google ID token payload was incomplete');
  }

  return {
    profile: {
      googleId: payload.sub,
      email: payload.email,
      name: payload.name,
      avatarUrl: payload.picture,
    },
    youtubeAccessToken: tokens.access_token,
  };
}

async function upsertUser(profile: GoogleProfile): Promise<User> {
  return prisma.user.upsert({
    where: { googleId: profile.googleId },
    create: {
      googleId: profile.googleId,
      email: profile.email,
      name: profile.name,
      avatarUrl: profile.avatarUrl,
    },
    update: {
      email: profile.email,
      name: profile.name,
      avatarUrl: profile.avatarUrl,
    },
  });
}

// Full login flow: exchange the auth code, verify identity, verify YouTube
// channel ownership, and persist both. Channel↔wallet linking (and the
// on-chain Creator Registry write) happens separately once the creator
// connects a Freighter wallet — see channels.service.ts.
export async function completeGoogleLogin(code: string): Promise<{ user: User }> {
  const { profile, youtubeAccessToken } = await exchangeCodeForProfile(code);
  const user = await upsertUser(profile);

  const owned = await fetchOwnedChannel(youtubeAccessToken);

  const existing = await prisma.channel.findUnique({
    where: { youtubeChannelId: owned.youtubeChannelId },
  });

  if (existing && existing.userId !== user.id) {
    logger.warn(
      {
        youtubeChannelId: owned.youtubeChannelId,
        existingUserId: existing.userId,
        userId: user.id,
      },
      'youtube channel is already linked to a different user',
    );
  } else {
    await prisma.channel.upsert({
      where: { youtubeChannelId: owned.youtubeChannelId },
      create: {
        userId: user.id,
        youtubeChannelId: owned.youtubeChannelId,
        title: owned.title,
        handle: owned.handle,
        thumbnailUrl: owned.thumbnailUrl,
        stellarAddress: null, // populated when the creator links a wallet
        verifiedAt: new Date(),
      },
      update: {
        title: owned.title,
        handle: owned.handle,
        thumbnailUrl: owned.thumbnailUrl,
        verifiedAt: new Date(),
      },
    });
  }

  await prisma.auditLog.create({
    data: {
      actorUserId: user.id,
      action: 'AUTH_GOOGLE_LOGIN',
      entityType: 'User',
      entityId: user.id,
      metadata: { youtubeChannelId: owned.youtubeChannelId },
    },
  });

  return { user };
}
