import { createHmac, timingSafeEqual } from 'crypto';
import { env } from '@/config/env';
import { verifyAccessToken } from '@/lib/jwt';
import { prisma } from '@/lib/prisma';

// Close codes in the 4000-4999 range are reserved for applications (RFC 6455
// §7.4.2). Mirroring HTTP 401/403 makes them easy to recognise client-side:
// 4401 means "get a new token", 4403 means "this token can't see that channel".
export const WS_CLOSE = {
  missingChannelId: 4000,
  unauthenticated: 4401,
  forbidden: 4403,
} as const;

export type ChannelSubscriptionAuth =
  { ok: true; via: 'access-token' | 'overlay-token' } | { ok: false; code: number; reason: string };

// `${expiresAt}.${hex HMAC-SHA256 of "${channelId}.${expiresAt}"}`: the same
// format the Frontend signs its OBS overlay URLs with
// (CreatorPesa/Frontend src/lib/auth/overlayToken.ts), so the token in the
// overlay URL can be passed straight through to this socket. A JWT never
// matches this pattern (it has three dot-separated parts), so the two token
// kinds can't be confused.
const OVERLAY_TOKEN_PATTERN = /^(\d{1,12})\.([0-9a-f]{64})$/;

function overlaySignature(channelId: string, expiresAt: string, secret: string): string {
  return createHmac('sha256', secret).update(`${channelId}.${expiresAt}`).digest('hex');
}

export function signOverlayToken(
  channelId: string,
  secret: string,
  ttlSeconds: number,
  nowMs: number = Date.now(),
): string {
  const expiresAt = String(Math.floor(nowMs / 1000) + ttlSeconds);
  return `${expiresAt}.${overlaySignature(channelId, expiresAt, secret)}`;
}

export function verifyOverlayToken(
  channelId: string,
  token: string,
  secret: string,
  nowMs: number = Date.now(),
): boolean {
  const match = OVERLAY_TOKEN_PATTERN.exec(token);
  const expiresAt = match?.[1];
  const signature = match?.[2];
  if (!expiresAt || !signature) return false;
  if (Number(expiresAt) < Math.floor(nowMs / 1000)) return false;

  const expected = Buffer.from(overlaySignature(channelId, expiresAt, secret), 'hex');
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export function isOverlayToken(token: string): boolean {
  return OVERLAY_TOKEN_PATTERN.test(token);
}

/**
 * Decides whether a WebSocket client may receive a channel's events.
 *
 * Accepts either
 * - a creator access token (the JWT the REST API takes as a bearer token),
 *   which may only subscribe to channels that user owns; or
 * - an overlay token signed with OVERLAY_SIGNING_SECRET, which may only
 *   subscribe to the channel it was signed for.
 */
export async function authorizeChannelSubscription(
  channelId: string,
  token: string | null,
): Promise<ChannelSubscriptionAuth> {
  if (!token) {
    return { ok: false, code: WS_CLOSE.unauthenticated, reason: 'token is required' };
  }

  if (isOverlayToken(token)) {
    if (
      env.OVERLAY_SIGNING_SECRET &&
      verifyOverlayToken(channelId, token, env.OVERLAY_SIGNING_SECRET)
    ) {
      return { ok: true, via: 'overlay-token' };
    }
    // A wrong channel, a bad signature, an expired token and "overlay tokens
    // not configured" all look the same to the client on purpose.
    return { ok: false, code: WS_CLOSE.unauthenticated, reason: 'invalid or expired token' };
  }

  let userId: string;
  try {
    userId = verifyAccessToken(token).sub;
  } catch {
    return { ok: false, code: WS_CLOSE.unauthenticated, reason: 'invalid or expired token' };
  }

  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    select: { userId: true },
  });
  // A channel that doesn't exist and one owned by someone else get the same
  // answer, so the socket can't be used to probe which channel ids exist.
  if (!channel || channel.userId !== userId) {
    return {
      ok: false,
      code: WS_CLOSE.forbidden,
      reason: 'not allowed to subscribe to this channel',
    };
  }
  return { ok: true, via: 'access-token' };
}
