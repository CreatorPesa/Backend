import { paginationQuerySchema } from '@/lib/pagination';

describe('paginationQuerySchema', () => {
  it('defaults to take=20, skip=0 when nothing is provided', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ take: 20, skip: 0 });
  });

  it('coerces string query params to numbers', () => {
    expect(paginationQuerySchema.parse({ take: '5', skip: '10' })).toEqual({ take: 5, skip: 10 });
  });

  it('caps take at 100', () => {
    expect(() => paginationQuerySchema.parse({ take: '500' })).toThrow();
  });

  it('rejects a negative skip', () => {
    expect(() => paginationQuerySchema.parse({ skip: '-1' })).toThrow();
  });

  it('rejects a non-positive take', () => {
    expect(() => paginationQuerySchema.parse({ take: '0' })).toThrow();
  });
});
