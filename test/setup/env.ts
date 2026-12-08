// Runs before any module under test is imported (Jest `setupFiles`), for
// both the unit and the integration suite.
//
// Every variable src/config/env.ts reads is first deleted and then set to
// a test value, so nothing leaks in from the developer's shell. A
// developer who has real Google, YouTube, Stellar, anchor or AWS
// credentials exported (or in .env, which env.ts skips when
// NODE_ENV=test) still gets these inert values. External hosts use the
// reserved `.invalid` TLD (RFC 2606), which can never resolve; the
// network guard in ./network-guard.ts blocks the connection before DNS
// is even attempted.
//
// test/unit/test-isolation.test.ts fails if a variable is added to the
// env schema without being listed here.

const TEST_ENV: Record<string, string | undefined> = {
  NODE_ENV: 'test',
  PORT: '4000',
  LOG_LEVEL: 'fatal',

  // Overridden per suite: test/setup/unit-env.ts points these at
  // unreachable hosts, test/setup/integration-env.ts at the test stack.
  DATABASE_URL: 'postgresql://unit:unit@postgres.invalid:5432/unit_test',
  REDIS_URL: 'redis://redis.invalid:6379/0',

  CORS_ORIGIN: 'http://localhost:3000',
  FRONTEND_URL: 'http://localhost:3000',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '120',

  GOOGLE_CLIENT_ID: 'test-google-client-id',
  GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
  GOOGLE_REDIRECT_URI: 'http://localhost:4000/api/auth/google/callback',
  YOUTUBE_API_KEY: 'test-youtube-api-key',

  JWT_ACCESS_SECRET: 'test-access-secret-please-change-32chars',
  JWT_REFRESH_SECRET: 'test-refresh-secret-please-change-32char',
  JWT_ACCESS_TTL: '15m',
  JWT_REFRESH_TTL: '30d',

  STELLAR_NETWORK: 'testnet',
  STELLAR_HORIZON_URL: 'https://horizon.invalid',
  STELLAR_SOROBAN_RPC_URL: 'https://soroban-rpc.invalid',

  CREATOR_REGISTRY_CONTRACT_ID: undefined,
  PAYMENT_SPLITTER_CONTRACT_ID: undefined,
  ESCROW_CONTRACT_ID: undefined,

  SIGNING_KEY_PROVIDER: 'env',
  STELLAR_VERIFIER_SECRET: undefined,
  STELLAR_VERIFIER_SECRET_ENCRYPTED: undefined,
  AWS_REGION: 'us-east-1',

  DEFAULT_ANCHOR_DOMAIN: 'anchor.invalid',
  ANCHOR_DOMAINS: undefined,
  ASSET_CODE: 'USDC',
  ASSET_ISSUER: undefined,
  OVERLAY_SIGNING_SECRET: 'test-overlay-secret-please-change-32chars',

  OPS_API_KEY: 'test-ops-api-key-please-change-32characters',
};

// Read implicitly by the AWS SDK (and other cloud SDKs) rather than by
// env.ts; removed so a stray client can never authenticate as a real
// account.
const SCRUBBED = [
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AWS_PROFILE',
  'AWS_DEFAULT_PROFILE',
  'AWS_CONFIG_FILE',
  'AWS_SHARED_CREDENTIALS_FILE',
  'AWS_WEB_IDENTITY_TOKEN_FILE',
  'AWS_ROLE_ARN',
  'AWS_CONTAINER_CREDENTIALS_FULL_URI',
  'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI',
  'GOOGLE_APPLICATION_CREDENTIALS',
];

for (const key of SCRUBBED) delete process.env[key];
process.env.AWS_EC2_METADATA_DISABLED = 'true';

for (const [key, value] of Object.entries(TEST_ENV)) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

export const TEST_ENV_KEYS = Object.keys(TEST_ENV);
