import dotenv from 'dotenv';
import { z } from 'zod';

// Tests must never pick up a developer's real .env (real Google, Stellar
// or AWS credentials): test/setup/env.ts sets NODE_ENV=test and every
// variable below explicitly before this module is first imported.
if (process.env.NODE_ENV !== 'test') {
  dotenv.config();
}

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),

  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  FRONTEND_URL: z.string().url().default('http://localhost:3000'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),

  // Google OAuth / YouTube
  GOOGLE_CLIENT_ID: z.string().min(1, 'GOOGLE_CLIENT_ID is required'),
  GOOGLE_CLIENT_SECRET: z.string().min(1, 'GOOGLE_CLIENT_SECRET is required'),
  GOOGLE_REDIRECT_URI: z.string().url(),
  YOUTUBE_API_KEY: z.string().min(1, 'YOUTUBE_API_KEY is required'),

  // Sessions
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('30d'),

  // Stellar network
  STELLAR_NETWORK: z.enum(['testnet', 'mainnet', 'local']).default('testnet'),
  STELLAR_HORIZON_URL: z.string().url().default('https://horizon-testnet.stellar.org'),
  STELLAR_SOROBAN_RPC_URL: z.string().url().default('https://soroban-testnet.stellar.org'),

  // Contracts (deployed addresses tracked per environment)
  CREATOR_REGISTRY_CONTRACT_ID: z.string().optional(),
  PAYMENT_SPLITTER_CONTRACT_ID: z.string().optional(),
  ESCROW_CONTRACT_ID: z.string().optional(),

  // Verifier / operational key. `env` reads STELLAR_VERIFIER_SECRET directly
  // and is only appropriate for local dev/test. `kms-envelope` decrypts
  // STELLAR_VERIFIER_SECRET_ENCRYPTED via AWS KMS at process start — the
  // secret is never present in plaintext in configuration. See
  // src/lib/signing-key-provider.ts for why this is envelope decryption
  // rather than remote signing (AWS KMS does not support the Ed25519 curve
  // Stellar signs with).
  SIGNING_KEY_PROVIDER: z.enum(['env', 'kms-envelope']).default('env'),
  STELLAR_VERIFIER_SECRET: z.string().optional(),
  STELLAR_VERIFIER_SECRET_ENCRYPTED: z.string().optional(),
  AWS_REGION: z.string().optional(),

  // Anchors
  DEFAULT_ANCHOR_DOMAIN: z.string().default('testanchor.stellar.org'),
  // Comma-separated home domains a client may pick via `anchorDomain` on
  // POST /payments/tips and /payments/withdrawals, in addition to
  // DEFAULT_ANCHOR_DOMAIN. The backend fetches that domain's stellar.toml
  // and then calls whatever endpoints it advertises, so accepting any
  // client-supplied domain would let an unauthenticated caller make this
  // server send requests to arbitrary hosts (SSRF).
  ANCHOR_DOMAINS: z.string().optional(),
  ASSET_CODE: z.string().default('USDC'),
  ASSET_ISSUER: z.string().optional(),

  // Shared with the Frontend (same variable name there): it signs the OBS
  // overlay URL with it, and the WebSocket gateway accepts that token for
  // the one channel it was signed for. Unset, only access tokens are
  // accepted on /ws.
  OVERLAY_SIGNING_SECRET: z
    .string()
    .min(32, 'OVERLAY_SIGNING_SECRET must be at least 32 characters')
    .optional(),

  // Guards the sponsorship dispute/resolve endpoints (see
  // src/middleware/require-ops-auth.ts). There's no staff/admin role in
  // this system yet — brands aren't User accounts, so disputes can't be
  // filed through the creator-authenticated session either. A shared
  // bearer key for the small operator team is a stopgap, not a design:
  // the real fix is a brand-facing auth flow and/or a proper role system,
  // tracked as follow-up rather than solved here.
  OPS_API_KEY: z.string().min(32, 'OPS_API_KEY must be at least 32 characters').optional(),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    // eslint-disable-next-line no-console
    console.error(`Invalid environment configuration:\n${issues}`);
    process.exit(1);
  }

  if (
    parsed.data.SIGNING_KEY_PROVIDER === 'kms-envelope' &&
    !parsed.data.STELLAR_VERIFIER_SECRET_ENCRYPTED
  ) {
    // eslint-disable-next-line no-console
    console.error(
      'SIGNING_KEY_PROVIDER=kms-envelope requires STELLAR_VERIFIER_SECRET_ENCRYPTED to be set',
    );
    process.exit(1);
  }

  if (parsed.data.NODE_ENV === 'production' && !parsed.data.OPS_API_KEY) {
    // eslint-disable-next-line no-console
    console.error('OPS_API_KEY is required in production (guards the dispute/resolve endpoints)');
    process.exit(1);
  }

  return parsed.data;
}

export const env = loadEnv();
export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';

export const allowedAnchorDomains: ReadonlySet<string> = new Set(
  [env.DEFAULT_ANCHOR_DOMAIN, ...(env.ANCHOR_DOMAINS ?? '').split(',')]
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean),
);
