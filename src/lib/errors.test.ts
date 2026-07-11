import {
  AppError,
  BadRequestError,
  ForbiddenError,
  isAppError,
  NotFoundError,
  UnauthorizedError,
} from '@/lib/errors';

describe('errors', () => {
  it('sets statusCode and code per subclass', () => {
    expect(new BadRequestError().statusCode).toBe(400);
    expect(new UnauthorizedError().statusCode).toBe(401);
    expect(new ForbiddenError().statusCode).toBe(403);
    expect(new NotFoundError().statusCode).toBe(404);
  });

  it('identifies AppError instances via isAppError', () => {
    expect(isAppError(new NotFoundError())).toBe(true);
    expect(isAppError(new Error('plain'))).toBe(false);
  });

  it('carries structured details through to the response layer', () => {
    const err = new BadRequestError('Invalid amount', { field: 'amount' });
    expect(err.details).toEqual({ field: 'amount' });
  });

  it('preserves the subclass name for logging', () => {
    const err: AppError = new ForbiddenError();
    expect(err.name).toBe('ForbiddenError');
  });
});
