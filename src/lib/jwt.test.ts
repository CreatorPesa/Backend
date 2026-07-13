import jwt from 'jsonwebtoken';
import { env } from '@/config/env';
import {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from '@/lib/jwt';

describe('jwt', () => {
  it('round-trips an access token', () => {
    const token = signAccessToken({ sub: 'user-1', email: 'creator@example.com' });
    const payload = verifyAccessToken(token);
    expect(payload.sub).toBe('user-1');
    expect(payload.email).toBe('creator@example.com');
  });

  it('round-trips a refresh token', () => {
    const token = signRefreshToken({ sub: 'user-1', jti: 'session-1' });
    const payload = verifyRefreshToken(token);
    expect(payload.sub).toBe('user-1');
    expect(payload.jti).toBe('session-1');
  });

  it('rejects a tampered token', () => {
    const token = signAccessToken({ sub: 'user-1', email: 'creator@example.com' });
    expect(() => verifyAccessToken(`${token}tampered`)).toThrow();
  });

  it('rejects an access token verified as a refresh token', () => {
    const token = signAccessToken({ sub: 'user-1', email: 'creator@example.com' });
    expect(() => verifyRefreshToken(token)).toThrow();
  });

  it('rejects a token signed with an unpinned algorithm even with a valid secret', () => {
    // Simulates alg-confusion: a token whose header claims a different
    // algorithm than the one this app signs with. Without an `algorithms`
    // allowlist on verify, jsonwebtoken would trust the header instead.
    const noneToken = jwt.sign({ sub: 'user-1', email: 'creator@example.com' }, '', {
      algorithm: 'none',
    });
    expect(() => verifyAccessToken(noneToken)).toThrow();

    const hs384Token = jwt.sign(
      { sub: 'user-1', email: 'creator@example.com' },
      env.JWT_ACCESS_SECRET,
      {
        algorithm: 'HS384',
      },
    );
    expect(() => verifyAccessToken(hs384Token)).toThrow();
  });
});
