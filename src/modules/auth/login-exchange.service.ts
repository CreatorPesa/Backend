import { randomBytes } from 'crypto';
import { redis } from '@/lib/redis';
import { UnauthorizedError } from '@/lib/errors';
import type { SessionTokens } from '@/modules/auth/auth.types';

const EXCHANGE_CODE_TTL_SECONDS = 60;
const keyFor = (code: string): string => `login-exchange:${code}`;

// Session tokens never travel in a URL (browser history, server access
// logs, Referer headers). Instead the OAuth callback redirects with a
// single-use opaque code; the frontend immediately exchanges it for the
// real tokens via POST, and the code is deleted on first use.
export async function createExchangeCode(tokens: SessionTokens): Promise<string> {
  const code = randomBytes(32).toString('hex');
  await redis.set(keyFor(code), JSON.stringify(tokens), 'EX', EXCHANGE_CODE_TTL_SECONDS);
  return code;
}

export async function redeemExchangeCode(code: string): Promise<SessionTokens> {
  // GETDEL is atomic — two concurrent redemptions of the same code can't
  // both succeed, which matters since these tokens are single-use by design.
  const raw = await redis.getdel(keyFor(code));
  if (!raw) throw new UnauthorizedError('Login code is invalid or has expired');
  return JSON.parse(raw) as SessionTokens;
}
