import { parse as parseToml } from 'toml';
import { UpstreamServiceError } from '@/lib/errors';
import { redis } from '@/lib/redis';
import { logger } from '@/lib/logger';

export interface AnchorToml {
  TRANSFER_SERVER_SEP0024?: string;
  DIRECT_PAYMENT_SERVER?: string;
  WEB_AUTH_ENDPOINT?: string;
  SIGNING_KEY?: string;
}

const TOML_CACHE_TTL_SECONDS = 60 * 60; // stellar.toml changes rarely; refetch hourly

// Every anchor interaction starts by resolving its stellar.toml — the SEP-1
// document that advertises where SEP-10 auth, SEP-24, and SEP-31 endpoints
// live for that domain. Cached in Redis since it's fetched on every deposit
// and withdrawal initiation.
export async function resolveAnchorToml(anchorDomain: string): Promise<AnchorToml> {
  const cacheKey = `anchor-toml:${anchorDomain}`;
  const cached = await redis.get(cacheKey);
  if (cached) return JSON.parse(cached) as AnchorToml;

  const url = `https://${anchorDomain}/.well-known/stellar.toml`;
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: 'text/plain' } });
  } catch (err) {
    logger.error({ err, anchorDomain }, 'failed to fetch anchor stellar.toml');
    throw new UpstreamServiceError(`Could not reach anchor at ${anchorDomain}`);
  }

  if (!response.ok) {
    throw new UpstreamServiceError(
      `Anchor ${anchorDomain} returned ${response.status} for stellar.toml`,
    );
  }

  const parsed = parseToml(await response.text()) as AnchorToml;
  await redis.set(cacheKey, JSON.stringify(parsed), 'EX', TOML_CACHE_TTL_SECONDS);
  return parsed;
}
