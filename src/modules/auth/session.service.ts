import { createHash, randomUUID } from 'crypto';
import ms from 'ms';
import { prisma } from '@/lib/prisma';
import { UnauthorizedError } from '@/lib/errors';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  type RefreshTokenPayload,
} from '@/lib/jwt';
import { env } from '@/config/env';
import type { SessionTokens } from '@/modules/auth/auth.types';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function issueSession(userId: string, email: string): Promise<SessionTokens> {
  const jti = randomUUID();
  const refreshToken = signRefreshToken({ sub: userId, jti });

  await prisma.refreshToken.create({
    data: {
      id: jti,
      userId,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + ms(env.JWT_REFRESH_TTL)),
    },
  });

  return {
    accessToken: signAccessToken({ sub: userId, email }),
    refreshToken,
  };
}

export async function rotateSession(refreshToken: string): Promise<SessionTokens> {
  let payload: RefreshTokenPayload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    throw new UnauthorizedError('Invalid or expired refresh token');
  }

  const record = await prisma.refreshToken.findUnique({
    where: { id: payload.jti },
    include: { user: true },
  });

  if (!record || record.revokedAt || record.tokenHash !== hashToken(refreshToken)) {
    throw new UnauthorizedError('Refresh token has been revoked');
  }
  if (record.expiresAt.getTime() < Date.now()) {
    throw new UnauthorizedError('Refresh token has expired');
  }

  // Rotation: the presented token is single-use. Revoking it here means a
  // replayed/stolen refresh token can only ever be used once.
  await prisma.refreshToken.update({
    where: { id: record.id },
    data: { revokedAt: new Date() },
  });

  return issueSession(record.userId, record.user.email);
}

export async function revokeSession(refreshToken: string): Promise<void> {
  let payload: RefreshTokenPayload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    return; // already unusable — nothing to revoke
  }

  await prisma.refreshToken.updateMany({
    where: { id: payload.jti, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
