import type { AccessTokenPayload } from '@/lib/jwt';

declare global {
  namespace Express {
    interface Request {
      user?: AccessTokenPayload;
      // Set by pino-http (see app.ts) — not declared in its own types.
      id?: string | number;
    }
  }
}

export {};
