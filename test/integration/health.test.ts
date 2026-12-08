import request from 'supertest';
import { createApp } from '@/app';

describe('GET /api/health', () => {
  it('returns 200 without touching the database or redis', async () => {
    const app = createApp();
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', service: 'creatorpesa-backend' });
  });
});

describe('unknown routes', () => {
  it('returns a structured 404', async () => {
    const app = createApp();
    const res = await request(app).get('/api/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
