import { timingSafeEqual } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '@/config/env';
import { UnauthorizedError } from '@/lib/errors';

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  // timingSafeEqual throws on mismatched lengths rather than returning
  // false, so comparing raw buffers would leak length via a thrown-vs-not
  // timing difference. Compare fixed-size, zero-padded copies instead, and
  // check the real lengths separately (a plain integer comparison, whose
  // own timing leaks nothing about the secret's content).
  const length = Math.max(bufA.length, bufB.length, 1);
  const paddedA = Buffer.alloc(length);
  const paddedB = Buffer.alloc(length);
  bufA.copy(paddedA);
  bufB.copy(paddedB);
  return timingSafeEqual(paddedA, paddedB) && bufA.length === bufB.length;
}

// Guards the sponsorship dispute/resolve endpoints — see the OPS_API_KEY
// comment in config/env.ts for why this is a shared bearer key rather than
// a proper role system.
export function requireOpsAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!env.OPS_API_KEY) {
    throw new UnauthorizedError('Ops endpoints are not configured on this deployment');
  }

  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing bearer token');
  }

  const token = header.slice('Bearer '.length);
  if (!safeCompare(token, env.OPS_API_KEY)) {
    throw new UnauthorizedError('Invalid ops API key');
  }

  next();
}
