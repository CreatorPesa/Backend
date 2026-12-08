import request from 'supertest';
import { createApp } from '@/app';
import { env } from '@/config/env';
import { resetRateLimits } from '../helpers/reset-rate-limits';

// Exercises the real Redis-backed limiters from src/middleware/rate-limit.ts.
// Requests carry an invalid body so they stop at validation (400) and never
// reach the anchor; the limiter runs before the handler either way.
describe('rate limiting', () => {
  beforeEach(async () => {
    await resetRateLimits();
  });

  it('limits POST /payments/tips to 10 requests a minute, then returns a structured 429', async () => {
    const app = createApp();

    for (let i = 0; i < 10; i += 1) {
      const res = await request(app).post('/api/payments/tips').send({});
      expect(res.status).toBe(400);
    }

    const limited = await request(app).post('/api/payments/tips').send({});
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({
      error: { code: 'RATE_LIMITED', message: 'Too many payment requests, slow down.' },
    });
    expect(limited.headers['ratelimit-limit']).toBe('10');
    expect(limited.headers['ratelimit-remaining']).toBe('0');
    expect(Number(limited.headers['ratelimit-reset'])).toBeGreaterThan(0);
  });

  it('keeps the tighter tipping limit separate from the general API limit', async () => {
    const app = createApp();
    for (let i = 0; i < 11; i += 1) {
      await request(app).post('/api/payments/tips').send({});
    }

    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['ratelimit-limit']).toBe(String(env.RATE_LIMIT_MAX));
  });

  it('rejects an anchor domain outside the allowlist before any anchor is contacted', async () => {
    const res = await request(createApp()).post('/api/payments/tips').send({
      channelId: '00000000-0000-0000-0000-000000000000',
      amount: '5',
      anchorDomain: '169.254.169.254',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.fieldErrors.anchorDomain).toEqual(['Unsupported anchor domain']);
  });

  it('shares counters across app instances, so the limit holds behind a load balancer', async () => {
    const instanceA = createApp();
    const instanceB = createApp();

    for (let i = 0; i < 5; i += 1) {
      await request(instanceA).post('/api/payments/tips').send({});
      await request(instanceB).post('/api/payments/tips').send({});
    }

    const limited = await request(instanceA).post('/api/payments/tips').send({});
    expect(limited.status).toBe(429);
  });

  it('counts the general API limit per client', async () => {
    const app = createApp();
    const first = await request(app).get('/api/health');
    const second = await request(app).get('/api/health');

    expect(Number(second.headers['ratelimit-remaining'])).toBe(
      Number(first.headers['ratelimit-remaining']) - 1,
    );
  });
});
