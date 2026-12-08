import request from 'supertest';
import type { Express } from 'express';
import { env } from '@/config/env';
import { createApp } from '@/app';
import { redis } from '@/lib/redis';
import { signAccessToken, signRefreshToken } from '@/lib/jwt';
import { issueSession } from '@/modules/auth/session.service';
import { resetDatabase } from '../helpers/reset-db';
import { resetRateLimits } from '../helpers/reset-rate-limits';
import { createUser } from '../helpers/factories';

// Only the step that talks to Google/YouTube is replaced; state handling,
// session issuance and the exchange-code flow all run for real.
jest.mock('@/modules/auth/auth.service', () => ({
  ...jest.requireActual('@/modules/auth/auth.service'),
  completeGoogleLogin: jest.fn(),
}));

import { completeGoogleLogin } from '@/modules/auth/auth.service';

const mockedCompleteGoogleLogin = completeGoogleLogin as jest.Mock;

describe('auth over HTTP', () => {
  let app: Express;

  beforeAll(() => {
    app = createApp();
  });

  beforeEach(async () => {
    await resetDatabase();
    await resetRateLimits();
    mockedCompleteGoogleLogin.mockReset();
  });

  describe('Google OAuth', () => {
    it('GET /auth/google sets an httpOnly state cookie and redirects to Google with it', async () => {
      const res = await request(app).get('/api/auth/google');

      expect(res.status).toBe(302);
      const location = new URL(res.headers.location as string);
      expect(location.hostname).toBe('accounts.google.com');
      const state = location.searchParams.get('state');
      expect(state).toEqual(expect.any(String));

      const cookie = (res.headers['set-cookie'] as unknown as string[]).join(';');
      expect(cookie).toContain(`cp_oauth_state=${state}`);
      expect(cookie).toContain('HttpOnly');
    });

    it('rejects a callback whose state does not match the cookie, without contacting Google', async () => {
      const res = await request(app)
        .get('/api/auth/google/callback?code=abc&state=attacker-state')
        .set('Cookie', 'cp_oauth_state=real-state');

      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(`${env.FRONTEND_URL}/auth/error?reason=state_mismatch`);
      expect(mockedCompleteGoogleLogin).not.toHaveBeenCalled();
    });

    it('rejects a callback with no state cookie at all', async () => {
      const res = await request(app).get('/api/auth/google/callback?code=abc&state=s');

      expect(res.headers.location).toContain('reason=state_mismatch');
      expect(mockedCompleteGoogleLogin).not.toHaveBeenCalled();
    });

    it('returns a validation error when the callback has no code', async () => {
      const res = await request(app).get('/api/auth/google/callback?state=s');

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('redirects with a single-use exchange code, never the tokens themselves', async () => {
      const user = await createUser();
      mockedCompleteGoogleLogin.mockResolvedValue({ user });

      const callback = await request(app)
        .get('/api/auth/google/callback?code=google-code&state=s1')
        .set('Cookie', 'cp_oauth_state=s1');

      expect(callback.status).toBe(302);
      const location = new URL(callback.headers.location as string);
      expect(location.pathname).toBe('/auth/callback');
      expect([...location.searchParams.keys()]).toEqual(['code']);
      expect(callback.headers.location).not.toMatch(/eyJ/); // no JWT anywhere in the URL

      const exchangeCode = location.searchParams.get('code');
      const exchanged = await request(app).post('/api/auth/exchange').send({ code: exchangeCode });
      expect(exchanged.status).toBe(200);
      expect(exchanged.body).toEqual({
        accessToken: expect.any(String),
        refreshToken: expect.any(String),
      });

      const replayed = await request(app).post('/api/auth/exchange').send({ code: exchangeCode });
      expect(replayed.status).toBe(401);
      expect(replayed.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('POST /auth/exchange', () => {
    it('rejects an unknown code', async () => {
      const res = await request(app).post('/api/auth/exchange').send({ code: 'nope' });
      expect(res.status).toBe(401);
    });

    it('rejects an expired code', async () => {
      await redis.set('login-exchange:expired-code', '{}', 'PX', 1);
      await new Promise((resolve) => setTimeout(resolve, 20));

      const res = await request(app).post('/api/auth/exchange').send({ code: 'expired-code' });
      expect(res.status).toBe(401);
    });

    it('rejects a missing code with a validation error', async () => {
      const res = await request(app).post('/api/auth/exchange').send({});
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /auth/refresh and /auth/logout', () => {
    it('rotates a valid refresh token and refuses to rotate it twice', async () => {
      const user = await createUser();
      const { refreshToken } = await issueSession(user.id, user.email);

      const first = await request(app).post('/api/auth/refresh').send({ refreshToken });
      expect(first.status).toBe(200);

      const second = await request(app).post('/api/auth/refresh').send({ refreshToken });
      expect(second.status).toBe(401);
      expect(second.body.error.code).toBe('UNAUTHORIZED');
    });

    it('rejects an access token presented as a refresh token', async () => {
      const accessToken = signAccessToken({ sub: 'user-1', email: 'a@b.dev' });
      const res = await request(app).post('/api/auth/refresh').send({ refreshToken: accessToken });
      expect(res.status).toBe(401);
    });

    it('rejects a well-signed refresh token with no session record', async () => {
      const orphan = signRefreshToken({
        sub: '00000000-0000-0000-0000-000000000000',
        jti: '00000000-0000-0000-0000-000000000000',
      });
      const res = await request(app).post('/api/auth/refresh').send({ refreshToken: orphan });
      expect(res.status).toBe(401);
    });

    it('logout revokes the refresh token', async () => {
      const user = await createUser();
      const { refreshToken } = await issueSession(user.id, user.email);

      const logout = await request(app).post('/api/auth/logout').send({ refreshToken });
      expect(logout.status).toBe(204);

      const refresh = await request(app).post('/api/auth/refresh').send({ refreshToken });
      expect(refresh.status).toBe(401);
    });

    it('logout with a garbage token is a no-op, not an error', async () => {
      const res = await request(app).post('/api/auth/logout').send({ refreshToken: 'garbage' });
      expect(res.status).toBe(204);
    });
  });

  describe('protected routes', () => {
    it.each([
      ['get', '/api/channels/me'],
      ['post', '/api/channels/00000000-0000-0000-0000-000000000000/link-wallet'],
      ['get', '/api/payments'],
      ['post', '/api/payments/withdrawals'],
      ['get', '/api/sponsorship/deals'],
      ['post', '/api/sponsorship/deals'],
    ] as const)('%s %s requires a bearer token', async (method, path) => {
      const res = await request(app)[method](path);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        error: { code: 'UNAUTHORIZED', message: 'Missing bearer token' },
      });
    });

    it('rejects an invalid bearer token', async () => {
      const res = await request(app)
        .get('/api/channels/me')
        .set('Authorization', 'Bearer not-a-token');
      expect(res.status).toBe(401);
      expect(res.body.error.message).toBe('Invalid or expired token');
    });

    it('accepts a valid access token', async () => {
      const user = await createUser();
      const res = await request(app)
        .get('/api/channels/me')
        .set('Authorization', `Bearer ${signAccessToken({ sub: user.id, email: user.email })}`);
      expect(res.status).toBe(200);
      expect(res.body.channels).toEqual([]);
    });

    it('ops routes reject a creator session token', async () => {
      const user = await createUser();
      const res = await request(app)
        .post('/api/sponsorship/ops/deals/00000000-0000-0000-0000-000000000000/dispute')
        .set('Authorization', `Bearer ${signAccessToken({ sub: user.id, email: user.email })}`)
        .send({ reason: 'not delivered' });
      expect(res.status).toBe(401);
      expect(res.body.error.message).toBe('Invalid ops API key');
    });

    it('ops routes accept the ops key and still validate the body', async () => {
      const res = await request(app)
        .post('/api/sponsorship/ops/deals/00000000-0000-0000-0000-000000000000/dispute')
        .set('Authorization', `Bearer ${env.OPS_API_KEY}`)
        .send({});
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });
});
