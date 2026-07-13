import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { ConflictError } from '@/lib/errors';
import { redis } from '@/lib/redis';
import { withIdempotency } from '@/lib/idempotency';

describe('withIdempotency', () => {
  it('runs fn and returns its result when no key is provided', async () => {
    const fn = jest.fn().mockResolvedValue({ value: 'fresh' });
    const result = await withIdempotency('scope', undefined, fn);

    expect(result).toEqual({ value: 'fresh' });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('runs fn once and caches the result for a repeated key', async () => {
    const key = randomUUID();
    const fn = jest.fn().mockResolvedValue({ value: 'cached' });

    const first = await withIdempotency('scope', key, fn);
    const second = await withIdempotency('scope', key, fn);

    expect(first).toEqual({ value: 'cached' });
    expect(second).toEqual({ value: 'cached' });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not share results across different scopes for the same key', async () => {
    const key = randomUUID();
    const fnA = jest.fn().mockResolvedValue({ value: 'a' });
    const fnB = jest.fn().mockResolvedValue({ value: 'b' });

    const resultA = await withIdempotency('scope-a', key, fnA);
    const resultB = await withIdempotency('scope-b', key, fnB);

    expect(resultA).toEqual({ value: 'a' });
    expect(resultB).toEqual({ value: 'b' });
    expect(fnB).toHaveBeenCalledTimes(1);
  });

  it('runs fn only once when called concurrently with the same key', async () => {
    const key = randomUUID();
    let calls = 0;
    const fn = jest.fn().mockImplementation(async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { value: 'concurrent', calls };
    });

    const [first, second, third] = await Promise.all([
      withIdempotency('scope', key, fn),
      withIdempotency('scope', key, fn),
      withIdempotency('scope', key, fn),
    ]);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(first).toEqual({ value: 'concurrent', calls: 1 });
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  it('a waiter throws ConflictError if the lock holder never finishes within the wait window', async () => {
    const key = randomUUID();
    // Simulate another process already holding the lock without ever
    // completing (crash mid-fn) — the waiter should give up, not hang.
    await redis.set(`idempotency-lock:scope:${key}`, '1', 'PX', 200);

    await expect(withIdempotency('scope', key, jest.fn(), { waitTimeoutMs: 500 })).rejects.toThrow(
      ConflictError,
    );
  });

  it('preserves Prisma.Decimal and Date fidelity across a cached replay', async () => {
    const key = randomUUID();
    const createdAt = new Date('2026-01-01T00:00:00.000Z');
    const fn = jest
      .fn()
      .mockResolvedValue({ amount: new Prisma.Decimal('12.5000000'), createdAt, note: 'ok' });

    const first = await withIdempotency<{ amount: Prisma.Decimal; createdAt: Date; note: string }>(
      'scope',
      key,
      fn,
    );
    const second = await withIdempotency<{
      amount: Prisma.Decimal;
      createdAt: Date;
      note: string;
    }>('scope', key, fn);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(second.amount).toBeInstanceOf(Prisma.Decimal);
    expect(second.amount.equals(first.amount)).toBe(true);
    expect(second.createdAt).toBeInstanceOf(Date);
    expect(second.createdAt.getTime()).toBe(createdAt.getTime());
    expect(second.note).toBe('ok');
  });
});
