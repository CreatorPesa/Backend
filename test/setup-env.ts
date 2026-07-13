// Populates the environment variables env.ts requires so modules can be
// imported in tests without a real .env file or live external services.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://creatorpesa:creatorpesa@localhost:5432/creatorpesa_test';
process.env.REDIS_URL ??= 'redis://localhost:6379/1';
process.env.GOOGLE_CLIENT_ID ??= 'test-google-client-id';
process.env.GOOGLE_CLIENT_SECRET ??= 'test-google-client-secret';
process.env.GOOGLE_REDIRECT_URI ??= 'http://localhost:4000/api/auth/google/callback';
process.env.YOUTUBE_API_KEY ??= 'test-youtube-api-key';
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-please-change-32chars';
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret-please-change-32char';
process.env.OPS_API_KEY ??= 'test-ops-api-key-please-change-32characters';
