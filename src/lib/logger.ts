import pino from 'pino';
import { env, isProduction } from '@/config/env';

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'creatorpesa-backend' },
  transport: isProduction
    ? undefined
    : {
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
      },
});

export function childLogger(bindings: Record<string, unknown>) {
  return logger.child(bindings);
}
