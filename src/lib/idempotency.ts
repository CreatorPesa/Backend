import { redis } from '@/lib/redis';

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

// Runs `fn` at most once per (scope, key) pair within the TTL window. A
// retried request (network blip, double-click) with the same
// Idempotency-Key returns the original result instead of creating a
// duplicate payment session. Concurrent first calls for the same key can
// still both run `fn` — this optimizes for the common "client retries
// sequentially" case, not distributed locking.
export async function withIdempotency<T>(
  scope: string,
  key: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  if (!key) return fn();

  const cacheKey = `idempotency:${scope}:${key}`;
  const cached = await redis.get(cacheKey);
  if (cached) return JSON.parse(cached) as T;

  const result = await fn();
  await redis.set(cacheKey, JSON.stringify(result), 'EX', IDEMPOTENCY_TTL_SECONDS);
  return result;
}
