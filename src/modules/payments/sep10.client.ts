import { Networks, WebAuth } from '@stellar/stellar-sdk';
import { env } from '@/config/env';
import { resolveAnchorToml } from '@/modules/payments/anchor-toml.client';
import { UpstreamServiceError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { redis } from '@/lib/redis';
import { getSigningKeyProvider } from '@/lib/signing-key-provider';

const NETWORK_PASSPHRASE = env.STELLAR_NETWORK === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;
const TOKEN_CACHE_TTL_SECONDS = 55 * 60; // SEP-10 tokens are typically valid ~1h

// The account CreatorPesa authenticates SEP-10 as. This is deliberately the
// platform's own operational key, not the fan's or creator's — fans in the
// tipping flow hold no Stellar account at all, and the backend never holds
// creator keys (non-custodial). Whether a given anchor accepts a SEP-24
// `account` param that differs from this authenticated identity is
// anchor-specific policy, not something this code can guarantee; see the
// account-mismatch check in anchor.client.ts, which makes that risk visible
// in logs instead of failing silently.
export async function getVerifierPublicKey(): Promise<string> {
  const keypair = await getSigningKeyProvider().getVerifierKeypair();
  return keypair.publicKey();
}

// SEP-10: prove control of a Stellar account to the anchor in exchange for
// a JWT, required before most SEP-24/31 endpoints will accept a request.
export async function getAnchorAuthToken(anchorDomain: string): Promise<string> {
  const cacheKey = `anchor-auth-token:${anchorDomain}`;
  const cached = await redis.get(cacheKey);
  if (cached) return cached;

  const toml = await resolveAnchorToml(anchorDomain);
  if (!toml.WEB_AUTH_ENDPOINT || !toml.SIGNING_KEY) {
    throw new UpstreamServiceError(`Anchor ${anchorDomain} does not advertise SEP-10 auth`);
  }

  const keypair = await getSigningKeyProvider().getVerifierKeypair();

  const challengeUrl = new URL(toml.WEB_AUTH_ENDPOINT);
  challengeUrl.searchParams.set('account', keypair.publicKey());

  const challengeRes = await fetch(challengeUrl.toString());
  if (!challengeRes.ok) {
    throw new UpstreamServiceError(`Anchor ${anchorDomain} rejected SEP-10 challenge request`);
  }
  const { transaction: challengeXdr } = (await challengeRes.json()) as { transaction: string };

  let challengeTx;
  try {
    ({ tx: challengeTx } = WebAuth.readChallengeTx(
      challengeXdr,
      toml.SIGNING_KEY,
      NETWORK_PASSPHRASE,
      anchorDomain,
      new URL(toml.WEB_AUTH_ENDPOINT).host,
    ));
  } catch (err) {
    logger.error({ err, anchorDomain }, 'SEP-10 challenge transaction failed validation');
    throw new UpstreamServiceError('Anchor SEP-10 challenge failed validation');
  }

  challengeTx.sign(keypair);

  const tokenRes = await fetch(toml.WEB_AUTH_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transaction: challengeTx.toXDR() }),
  });

  if (!tokenRes.ok) {
    throw new UpstreamServiceError(`Anchor ${anchorDomain} rejected signed SEP-10 challenge`);
  }
  const { token } = (await tokenRes.json()) as { token: string };

  await redis.set(cacheKey, token, 'EX', TOKEN_CACHE_TTL_SECONDS);
  return token;
}
