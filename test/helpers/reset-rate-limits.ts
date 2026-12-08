import { redis } from '@/lib/redis';

// Rate-limit counters live in Redis (see src/middleware/rate-limit.ts) and
// outlast a single test run by up to a window. HTTP-level tests clear them
// so their results don't depend on what ran earlier in the same minute.
export async function resetRateLimits(): Promise<void> {
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', 'rl:*', 'COUNT', 500);
    if (keys.length > 0) await redis.del(...keys);
    cursor = next;
  } while (cursor !== '0');
}
