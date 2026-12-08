import http from 'http';
import https from 'https';
import type { AddressInfo } from 'net';
import { env, envSchema } from '@/config/env';
import { TEST_ENV_KEYS } from '../setup/env';
import { takeBlockedConnections } from '../setup/network-guard';

// Guards the guarantees in test/setup: tests never inherit real
// credentials and never reach real external services.
describe('test isolation', () => {
  describe('environment', () => {
    it('sets a test value for (or deliberately unsets) every variable env.ts reads', () => {
      const missing = Object.keys(envSchema.shape).filter((key) => !TEST_ENV_KEYS.includes(key));
      // A failure here means a variable was added to src/config/env.ts
      // without a matching entry in test/setup/env.ts.
      expect(missing).toEqual([]);
    });

    it('points every external service at an unresolvable host', () => {
      expect(env.NODE_ENV).toBe('test');
      expect(new URL(env.STELLAR_HORIZON_URL).hostname).toMatch(/\.invalid$/);
      expect(new URL(env.STELLAR_SOROBAN_RPC_URL).hostname).toMatch(/\.invalid$/);
      expect(env.DEFAULT_ANCHOR_DOMAIN).toMatch(/\.invalid$/);
      expect(env.GOOGLE_CLIENT_ID).toBe('test-google-client-id');
      expect(env.YOUTUBE_API_KEY).toBe('test-youtube-api-key');
    });

    it('never has a real signing key or cloud credentials available', () => {
      expect(env.SIGNING_KEY_PROVIDER).toBe('env');
      expect(env.STELLAR_VERIFIER_SECRET).toBeUndefined();
      expect(env.STELLAR_VERIFIER_SECRET_ENCRYPTED).toBeUndefined();
      expect(process.env.AWS_ACCESS_KEY_ID).toBeUndefined();
      expect(process.env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
      expect(process.env.AWS_PROFILE).toBeUndefined();
    });

    it('keeps unit tests away from Postgres and Redis', () => {
      expect(new URL(env.DATABASE_URL).hostname).toMatch(/\.invalid$/);
      expect(new URL(env.REDIS_URL).hostname).toMatch(/\.invalid$/);
    });
  });

  describe('network guard', () => {
    afterEach(() => {
      // These tests trigger blocked connections on purpose; clear them so
      // the global afterEach assertion doesn't fail the test.
      takeBlockedConnections();
    });

    it('blocks fetch() to external hosts', async () => {
      await expect(fetch('https://www.googleapis.com/youtube/v3/channels')).rejects.toThrow();
      expect(takeBlockedConnections()).toContain('www.googleapis.com:443');
    });

    it('blocks node:https requests to external hosts', async () => {
      await expect(
        new Promise((resolve, reject) => {
          https.get('https://horizon.stellar.org/', resolve).on('error', reject);
        }),
      ).rejects.toThrow(/blocked in tests/);
      expect(takeBlockedConnections()).toContain('horizon.stellar.org:443');
    });

    it('allows loopback connections (supertest, local servers)', async () => {
      const server = http.createServer((_req, res) => res.end('ok'));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const { port } = server.address() as AddressInfo;
        const res = await fetch(`http://127.0.0.1:${port}/`);
        expect(await res.text()).toBe('ok');
        expect(takeBlockedConnections()).toEqual([]);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });
  });
});
