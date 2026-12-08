import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '@/config/env';
import { UnauthorizedError } from '@/lib/errors';
import { signAccessToken, signRefreshToken } from '@/lib/jwt';
import { requireAuth } from '@/middleware/require-auth';

function makeRequest(authorization?: string): Request {
  return { headers: { authorization } } as unknown as Request;
}

describe('requireAuth', () => {
  const next = jest.fn();

  it('attaches the token payload to req.user and calls next()', () => {
    const req = makeRequest(
      `Bearer ${signAccessToken({ sub: 'user-1', email: 'creator@example.com' })}`,
    );
    requireAuth(req, {} as Response, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toMatchObject({ sub: 'user-1', email: 'creator@example.com' });
  });

  it('rejects a missing Authorization header', () => {
    expect(() => requireAuth(makeRequest(), {} as Response, next)).toThrow(
      new UnauthorizedError('Missing bearer token'),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it.each(['Basic abc', 'bearer abc', 'Bearer', 'Token abc'])(
    'rejects a non-Bearer scheme: %s',
    (header) => {
      expect(() => requireAuth(makeRequest(header), {} as Response, next)).toThrow(
        UnauthorizedError,
      );
      expect(next).not.toHaveBeenCalled();
    },
  );

  it('rejects a malformed token', () => {
    expect(() => requireAuth(makeRequest('Bearer not-a-jwt'), {} as Response, next)).toThrow(
      new UnauthorizedError('Invalid or expired token'),
    );
  });

  it('rejects an expired access token', () => {
    const expired = jwt.sign(
      { sub: 'user-1', email: 'creator@example.com', exp: Math.floor(Date.now() / 1000) - 10 },
      env.JWT_ACCESS_SECRET,
      { algorithm: 'HS256' },
    );
    expect(() => requireAuth(makeRequest(`Bearer ${expired}`), {} as Response, next)).toThrow(
      new UnauthorizedError('Invalid or expired token'),
    );
  });

  it('rejects a refresh token presented as an access token', () => {
    const refresh = signRefreshToken({ sub: 'user-1', jti: 'session-1' });
    expect(() => requireAuth(makeRequest(`Bearer ${refresh}`), {} as Response, next)).toThrow(
      UnauthorizedError,
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a token signed with a different secret', () => {
    const forged = jwt.sign(
      { sub: 'user-1', email: 'creator@example.com' },
      'some-other-secret-that-is-32-chars-long',
      { algorithm: 'HS256' },
    );
    expect(() => requireAuth(makeRequest(`Bearer ${forged}`), {} as Response, next)).toThrow(
      UnauthorizedError,
    );
  });
});
