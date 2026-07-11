import { randomUUID } from 'crypto';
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
});
