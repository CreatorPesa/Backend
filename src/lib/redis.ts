import Redis, { type RedisOptions } from 'ioredis';
import { env } from '@/config/env';
import { logger } from '@/lib/logger';

const baseOptions: RedisOptions = {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  lazyConnect: true,
};

function createClient(name: string): Redis {
  const client = new Redis(env.REDIS_URL, { ...baseOptions, connectionName: name });
  client.on('error', (err) => logger.error({ err, client: name }, 'redis client error'));
  client.on('connect', () => logger.debug({ client: name }, 'redis client connected'));
  return client;
}

// General-purpose client: caching, session lookups, BullMQ queue (producer) side.
export const redis = createClient('general');

// A dedicated connection is required for pub/sub — ioredis puts a connection
// used with `subscribe` into a mode where regular commands are no longer
// allowed on it, so publish and subscribe never share a client.
export const redisSubscriber = createClient('subscriber');
export const redisPublisher = createClient('publisher');

export async function disconnectRedis(): Promise<void> {
  await Promise.all([redis.quit(), redisSubscriber.quit(), redisPublisher.quit()]);
}

// BullMQ bundles its own ioredis dependency, which TypeScript treats as a
// nominally distinct class from the top-level ioredis used everywhere else
// in this codebase — passing one of our client instances as `connection`
// fails to type-check even though the two are runtime-compatible. Handing
// BullMQ plain connection options instead sidesteps that entirely and lets
// it manage its own connections, which is what it recommends anyway.
export function bullMQConnectionOptions(): {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  maxRetriesPerRequest: null;
} {
  const url = new URL(env.REDIS_URL);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username || undefined,
    password: url.password || undefined,
    db: url.pathname && url.pathname !== '/' ? Number(url.pathname.slice(1)) : undefined,
    maxRetriesPerRequest: null,
  };
}
