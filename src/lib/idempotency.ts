import { Prisma } from '@prisma/client';
import { ConflictError } from '@/lib/errors';
import { redis } from '@/lib/redis';

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;
const LOCK_TTL_MS = 30_000;
const LOCK_POLL_INTERVAL_MS = 200;
const LOCK_WAIT_TIMEOUT_MS = 30_000;

const TYPE_TAG = '__idempotencyType';

// JSON.stringify calls an object's own toJSON() (Decimal and Date both have
// one) before a replacer function ever sees the value, so a replacer can't
// tell a Decimal/Date apart from the plain string it already turned into.
// Walking the tree ourselves, ahead of stringify, is what lets us tag them.
function tagSpecialTypes(value: unknown): unknown {
  if (value instanceof Prisma.Decimal) {
    return { [TYPE_TAG]: 'Decimal', value: value.toString() };
  }
  if (value instanceof Date) {
    return { [TYPE_TAG]: 'Date', value: value.toISOString() };
  }
  if (Array.isArray(value)) {
    return value.map((item) => tagSpecialTypes(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = tagSpecialTypes(val);
    }
    return out;
  }
  return value;
}

function serialize(value: unknown): string {
  return JSON.stringify(tagSpecialTypes(value));
}

function deserialize<T>(raw: string): T {
  return JSON.parse(raw, (_key, val) => {
    if (val && typeof val === 'object' && TYPE_TAG in val) {
      if (val[TYPE_TAG] === 'Decimal') return new Prisma.Decimal(val.value as string);
      if (val[TYPE_TAG] === 'Date') return new Date(val.value as string);
    }
    return val;
  }) as T;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCachedResult<T>(cacheKey: string, waitTimeoutMs: number): Promise<T> {
  const deadline = Date.now() + waitTimeoutMs;
  while (Date.now() < deadline) {
    const cached = await redis.get(cacheKey);
    if (cached) return deserialize<T>(cached);
    await sleep(LOCK_POLL_INTERVAL_MS);
  }
  throw new ConflictError('Request with this idempotency key is still being processed');
}

// Runs `fn` at most once per (scope, key) pair within the TTL window. A
// retried request (network blip, double-click) with the same
// Idempotency-Key returns the original result instead of creating a
// duplicate payment session.
//
// A short-lived Redis lock (SET NX) makes the common "client retries before
// the first call finished" case wait for that first call's result instead
// of racing it — without this, two concurrent requests for the same tip
// could each open their own anchor deposit session before either one
// finished caching. It's still not a strict distributed lock (the lock can
// expire mid-`fn` if a call runs unusually long, e.g. a slow anchor RPC),
// but it closes the common race without adding a lock-renewal system for a
// window that's normally milliseconds wide.
export async function withIdempotency<T>(
  scope: string,
  key: string | undefined,
  fn: () => Promise<T>,
  options?: { waitTimeoutMs?: number },
): Promise<T> {
  if (!key) return fn();

  const waitTimeoutMs = options?.waitTimeoutMs ?? LOCK_WAIT_TIMEOUT_MS;
  const cacheKey = `idempotency:${scope}:${key}`;
  const lockKey = `idempotency-lock:${scope}:${key}`;

  const cached = await redis.get(cacheKey);
  if (cached) return deserialize<T>(cached);

  const acquiredLock = (await redis.set(lockKey, '1', 'PX', LOCK_TTL_MS, 'NX')) === 'OK';
  if (!acquiredLock) return waitForCachedResult<T>(cacheKey, waitTimeoutMs);

  try {
    // Re-check: the previous holder may have finished and released the
    // lock in the gap between our first cache read and acquiring it.
    const cachedAfterLock = await redis.get(cacheKey);
    if (cachedAfterLock) return deserialize<T>(cachedAfterLock);

    const result = await fn();
    await redis.set(cacheKey, serialize(result), 'EX', IDEMPOTENCY_TTL_SECONDS);
    return result;
  } finally {
    await redis.del(lockKey);
  }
}
