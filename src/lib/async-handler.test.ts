import type { Request, Response } from 'express';
import { asyncHandler } from '@/lib/async-handler';
import { NotFoundError } from '@/lib/errors';

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('asyncHandler', () => {
  it('forwards a rejected promise to next(err) so the error middleware handles it', async () => {
    const err = new NotFoundError('Deal not found');
    const next = jest.fn();

    asyncHandler(async () => {
      throw err;
    })({} as Request, {} as Response, next);
    await flush();

    expect(next).toHaveBeenCalledWith(err);
  });

  it('does not call next when the handler resolves', async () => {
    const next = jest.fn();
    const handler = jest.fn().mockResolvedValue(undefined);

    asyncHandler(handler)({} as Request, {} as Response, next);
    await flush();

    expect(handler).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
  });
});
