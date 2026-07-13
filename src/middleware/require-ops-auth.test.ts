import type { Request, Response } from 'express';
import { env } from '@/config/env';
import { UnauthorizedError } from '@/lib/errors';
import { requireOpsAuth } from '@/middleware/require-ops-auth';

function makeRequest(authorization?: string): Request {
  return { headers: { authorization } } as unknown as Request;
}

describe('requireOpsAuth', () => {
  const next = jest.fn();

  beforeEach(() => {
    next.mockReset();
  });

  it('calls next() when the bearer token matches OPS_API_KEY', () => {
    const req = makeRequest(`Bearer ${env.OPS_API_KEY}`);
    requireOpsAuth(req, {} as Response, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('rejects a missing Authorization header', () => {
    const req = makeRequest(undefined);
    expect(() => requireOpsAuth(req, {} as Response, next)).toThrow(UnauthorizedError);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a non-Bearer Authorization header', () => {
    const req = makeRequest(`Basic ${env.OPS_API_KEY}`);
    expect(() => requireOpsAuth(req, {} as Response, next)).toThrow(UnauthorizedError);
  });

  it('rejects a wrong key of the same length', () => {
    const wrong = 'x'.repeat(env.OPS_API_KEY!.length);
    const req = makeRequest(`Bearer ${wrong}`);
    expect(() => requireOpsAuth(req, {} as Response, next)).toThrow(UnauthorizedError);
  });

  it('rejects a key of a different length', () => {
    const req = makeRequest('Bearer too-short');
    expect(() => requireOpsAuth(req, {} as Response, next)).toThrow(UnauthorizedError);
  });
});
