import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  UpstreamServiceError,
} from '@/lib/errors';
import { logger } from '@/lib/logger';
import { errorHandler } from '@/middleware/error-handler';

jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

function makeResponse(): Response & { statusCode: number; body: unknown } {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      return res;
    },
  };
  return res as unknown as Response & { statusCode: number; body: unknown };
}

const req = { path: '/api/test' } as Request;
const next = jest.fn() as NextFunction;

describe('errorHandler', () => {
  it.each([
    [new BadRequestError('Bad amount', { field: 'amount' }), 400, 'BAD_REQUEST'],
    [new UnauthorizedError(), 401, 'UNAUTHORIZED'],
    [new NotFoundError('Deal not found'), 404, 'NOT_FOUND'],
    [new ConflictError('Already funded'), 409, 'CONFLICT'],
    [new UpstreamServiceError('Anchor down'), 502, 'UPSTREAM_SERVICE_ERROR'],
  ])('maps %s to its status code and error code', (err, status, code) => {
    const res = makeResponse();
    errorHandler(err, req, res, next);

    expect(res.statusCode).toBe(status);
    expect(res.body).toEqual({
      error: { code, message: err.message, details: err.details },
    });
  });

  it('logs application errors only when they are server-side (5xx)', () => {
    errorHandler(new NotFoundError(), req, makeResponse(), next);
    expect(logger.error).not.toHaveBeenCalled();

    errorHandler(new UpstreamServiceError(), req, makeResponse(), next);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('turns a ZodError into a 400 VALIDATION_ERROR with field details', () => {
    const parsed = z.object({ amount: z.string() }).safeParse({ amount: 5 });
    if (parsed.success) throw new Error('expected validation to fail');

    const res = makeResponse();
    errorHandler(parsed.error, req, res, next);

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request',
        details: { formErrors: [], fieldErrors: { amount: [expect.any(String)] } },
      },
    });
  });

  it('hides the message of unexpected errors behind a generic 500', () => {
    const res = makeResponse();
    errorHandler(new Error('connection string postgres://user:pw@db'), req, res, next);

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({
      error: { code: 'INTERNAL_SERVER_ERROR', message: 'Something went wrong' },
    });
    expect(JSON.stringify(res.body)).not.toContain('postgres://');
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('handles non-Error throwables', () => {
    const res = makeResponse();
    errorHandler('a string was thrown', req, res, next);
    expect(res.statusCode).toBe(500);
  });
});
