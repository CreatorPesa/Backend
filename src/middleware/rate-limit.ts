import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { env } from '@/config/env';
import { redis } from '@/lib/redis';

// A per-process in-memory store (express-rate-limit's default) means each
// instance behind a load balancer enforces the limit independently — N
// instances effectively multiply the real limit by N. Redis makes the
// limit global across every instance sharing this cache.
function redisStore(prefix: string): RedisStore {
  return new RedisStore({
    prefix,
    sendCommand: (command: string, ...args: string[]) =>
      redis.call(command, args) as Promise<never>,
  });
}

export const apiRateLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  store: redisStore('rl:api:'),
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down.' } },
});

// Tipping endpoints are a fraud/spoofing surface — tighter than the
// general API limit.
export const tippingRateLimiter = rateLimit({
  windowMs: 60_000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  store: redisStore('rl:tips:'),
  message: { error: { code: 'RATE_LIMITED', message: 'Too many payment requests, slow down.' } },
});
