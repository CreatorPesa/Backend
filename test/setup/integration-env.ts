// Integration suite (`npm run test:integration`): real Postgres and Redis.
//
// Only TEST_DATABASE_URL / TEST_REDIS_URL can redirect them, never a
// DATABASE_URL or REDIS_URL inherited from the shell: test helpers
// TRUNCATE every table (test/helpers/reset-db.ts), so a test run must not
// be able to point at a development database by accident.
import './env';
import { installNetworkGuard } from './network-guard';

const databaseUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://creatorpesa:creatorpesa@localhost:5432/creatorpesa_test';
const redisUrl = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/1';

const databaseName = new URL(databaseUrl).pathname.replace(/^\//, '');
if (!databaseName.endsWith('_test')) {
  throw new Error(
    `Refusing to run integration tests against database "${databaseName}": ` +
      'its name must end in "_test" because the suite truncates every table.',
  );
}

process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL = redisUrl;

// Loopback is always allowed; the DB and Redis hosts are added in case
// they are service names (e.g. `postgres` inside docker compose).
installNetworkGuard([new URL(databaseUrl).hostname, new URL(redisUrl).hostname]);
