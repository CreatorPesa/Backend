import { webcrypto } from 'crypto';
import { env } from '@/config/env';
import { signAccessToken } from '@/lib/jwt';
import {
  authorizeChannelSubscription,
  isOverlayToken,
  signOverlayToken,
  verifyOverlayToken,
  WS_CLOSE,
} from '@/realtime/ws-auth';

const SECRET = 'unit-test-overlay-secret-at-least-32-chars';
const CHANNEL = '3f6d0c1e-8a0b-4f7e-9d2c-5b1a2c3d4e5f';

// The Frontend's signer (CreatorPesa/Frontend src/lib/auth/overlayToken.ts),
// reproduced with Web Crypto exactly as it runs there, so a change on either
// side that breaks the shared format fails here.
async function frontendSignOverlayToken(
  creatorId: string,
  secret: string,
  ttlSeconds: number,
): Promise<string> {
  const encoder = new TextEncoder();
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  const key = await webcrypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await webcrypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`${creatorId}.${expiresAt}`),
  );
  const hex = Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return `${expiresAt}.${hex}`;
}

describe('overlay tokens', () => {
  it('verifies a token signed for the same channel', () => {
    const token = signOverlayToken(CHANNEL, SECRET, 60);
    expect(verifyOverlayToken(CHANNEL, token, SECRET)).toBe(true);
  });

  it('accepts a token signed by the Frontend', async () => {
    const token = await frontendSignOverlayToken(CHANNEL, SECRET, 60);
    expect(verifyOverlayToken(CHANNEL, token, SECRET)).toBe(true);
  });

  it('rejects a token for another channel', () => {
    const token = signOverlayToken('another-channel', SECRET, 60);
    expect(verifyOverlayToken(CHANNEL, token, SECRET)).toBe(false);
  });

  it('rejects a token signed with another secret', () => {
    const token = signOverlayToken(CHANNEL, 'a-different-secret-that-is-32-chars-long', 60);
    expect(verifyOverlayToken(CHANNEL, token, SECRET)).toBe(false);
  });

  it('rejects an expired token', () => {
    const token = signOverlayToken(CHANNEL, SECRET, -1);
    expect(verifyOverlayToken(CHANNEL, token, SECRET)).toBe(false);
  });

  it('rejects a token whose expiry was pushed forward', () => {
    const [, signature] = signOverlayToken(CHANNEL, SECRET, 60).split('.');
    const farFuture = Math.floor(Date.now() / 1000) + 10 * 365 * 24 * 3600;
    expect(verifyOverlayToken(CHANNEL, `${farFuture}.${signature}`, SECRET)).toBe(false);
  });

  it.each(['', 'garbage', '123.abc', `123.${'g'.repeat(64)}`, `abc.${'a'.repeat(64)}`])(
    'rejects malformed token %p',
    (token) => {
      expect(verifyOverlayToken(CHANNEL, token, SECRET)).toBe(false);
    },
  );

  it('never mistakes an access token for an overlay token', () => {
    const jwt = signAccessToken({ sub: 'user-1', email: 'a@test.dev' });
    expect(isOverlayToken(jwt)).toBe(false);
    expect(isOverlayToken(signOverlayToken(CHANNEL, SECRET, 60))).toBe(true);
  });
});

// Paths that never reach the database; the ownership check for access
// tokens is covered in test/integration/ws-gateway.test.ts.
describe('authorizeChannelSubscription', () => {
  const overlaySecret = env.OVERLAY_SIGNING_SECRET as string;

  it('rejects a missing token with 4401', async () => {
    await expect(authorizeChannelSubscription(CHANNEL, null)).resolves.toEqual({
      ok: false,
      code: WS_CLOSE.unauthenticated,
      reason: 'token is required',
    });
  });

  it('rejects an access token that does not verify with 4401', async () => {
    const result = await authorizeChannelSubscription(CHANNEL, 'not.a.jwt');
    expect(result).toMatchObject({ ok: false, code: WS_CLOSE.unauthenticated });
  });

  it('accepts an overlay token for the channel', async () => {
    const token = signOverlayToken(CHANNEL, overlaySecret, 60);
    await expect(authorizeChannelSubscription(CHANNEL, token)).resolves.toEqual({
      ok: true,
      via: 'overlay-token',
    });
  });

  it('rejects an overlay token for another channel with 4401', async () => {
    const token = signOverlayToken('another-channel', overlaySecret, 60);
    const result = await authorizeChannelSubscription(CHANNEL, token);
    expect(result).toMatchObject({ ok: false, code: WS_CLOSE.unauthenticated });
  });

  it('rejects overlay tokens when OVERLAY_SIGNING_SECRET is not set', async () => {
    const token = signOverlayToken(CHANNEL, overlaySecret, 60);
    const original = env.OVERLAY_SIGNING_SECRET;
    env.OVERLAY_SIGNING_SECRET = undefined;
    try {
      const result = await authorizeChannelSubscription(CHANNEL, token);
      expect(result).toMatchObject({ ok: false, code: WS_CLOSE.unauthenticated });
    } finally {
      env.OVERLAY_SIGNING_SECRET = original;
    }
  });
});
