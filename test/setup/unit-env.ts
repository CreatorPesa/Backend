// Unit suite (`npm test`): no Postgres, no Redis. DATABASE_URL and
// REDIS_URL keep the unreachable `.invalid` values from ./env.ts, so a
// unit test that accidentally opens a database or Redis connection is
// blocked by the network guard and fails, instead of quietly depending on
// local infrastructure. Tests that need either belong in test/integration.
import './env';
import { installNetworkGuard } from './network-guard';

installNetworkGuard([]);
