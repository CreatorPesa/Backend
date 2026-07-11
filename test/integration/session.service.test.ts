import { prisma } from '@/lib/prisma';
import { verifyRefreshToken } from '@/lib/jwt';
import { resetDatabase } from '../helpers/reset-db';
import { createUser } from '../helpers/factories';
import { issueSession, revokeSession, rotateSession } from '@/modules/auth/session.service';

describe('session.service', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it('issues an access token and a persisted, hashed refresh token', async () => {
    const user = await createUser();
    const tokens = await issueSession(user.id, user.email);

    expect(tokens.accessToken).toEqual(expect.any(String));
    expect(tokens.refreshToken).toEqual(expect.any(String));

    const payload = verifyRefreshToken(tokens.refreshToken);
    const record = await prisma.refreshToken.findUnique({ where: { id: payload.jti } });

    expect(record).not.toBeNull();
    expect(record?.userId).toBe(user.id);
    expect(record?.tokenHash).not.toBe(tokens.refreshToken); // never stored raw
    expect(record?.revokedAt).toBeNull();
  });

  it('rotates: issues a new pair and revokes the presented refresh token', async () => {
    const user = await createUser();
    const original = await issueSession(user.id, user.email);

    const rotated = await rotateSession(original.refreshToken);

    expect(rotated.refreshToken).not.toBe(original.refreshToken);

    const originalPayload = verifyRefreshToken(original.refreshToken);
    const originalRecord = await prisma.refreshToken.findUnique({
      where: { id: originalPayload.jti },
    });
    expect(originalRecord?.revokedAt).not.toBeNull();
  });

  it('rejects reuse of an already-rotated refresh token', async () => {
    const user = await createUser();
    const original = await issueSession(user.id, user.email);
    await rotateSession(original.refreshToken);

    await expect(rotateSession(original.refreshToken)).rejects.toThrow(
      'Refresh token has been revoked',
    );
  });

  it('rejects a structurally invalid refresh token', async () => {
    await expect(rotateSession('not-a-real-jwt')).rejects.toThrow(
      'Invalid or expired refresh token',
    );
  });

  it('revokeSession marks the token revoked so a later rotation attempt fails', async () => {
    const user = await createUser();
    const tokens = await issueSession(user.id, user.email);

    await revokeSession(tokens.refreshToken);

    await expect(rotateSession(tokens.refreshToken)).rejects.toThrow(
      'Refresh token has been revoked',
    );
  });

  it('revokeSession is a no-op (does not throw) for an already-invalid token', async () => {
    await expect(revokeSession('garbage')).resolves.toBeUndefined();
  });
});
