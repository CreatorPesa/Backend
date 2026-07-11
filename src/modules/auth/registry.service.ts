import {
  BASE_FEE,
  Contract,
  nativeToScVal,
  Networks,
  rpc,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { env } from '@/config/env';
import { logger } from '@/lib/logger';
import { UpstreamServiceError } from '@/lib/errors';
import { getSigningKeyProvider } from '@/lib/signing-key-provider';

const NETWORK_PASSPHRASE = env.STELLAR_NETWORK === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;

// Writable only by this verifier address — verification logic lives here,
// off-chain, but the mapping's *result* is anchored on-chain so it stays
// independently auditable even if this backend disappears. The verifier
// keypair itself comes from src/lib/signing-key-provider.ts, not directly
// from env — see that file for why STELLAR_VERIFIER_SECRET alone isn't
// appropriate outside local dev.
export async function registerChannelOnChain(params: {
  youtubeChannelId: string;
  stellarAddress: string;
}): Promise<{ txHash: string }> {
  const { youtubeChannelId, stellarAddress } = params;

  if (!env.CREATOR_REGISTRY_CONTRACT_ID) {
    logger.warn(
      { youtubeChannelId },
      'CREATOR_REGISTRY_CONTRACT_ID not configured — skipping on-chain registry write',
    );
    throw new UpstreamServiceError('Creator Registry is not configured in this environment');
  }

  const server = new rpc.Server(env.STELLAR_SOROBAN_RPC_URL);
  const verifierKeypair = await getSigningKeyProvider().getVerifierKeypair();
  const verifierAccount = await server.getAccount(verifierKeypair.publicKey());
  const registry = new Contract(env.CREATOR_REGISTRY_CONTRACT_ID);

  // TODO: align argument encoding with the deployed `contracts/` Creator
  // Registry ABI once it lands — this assumes a `register(channel_id:
  // Symbol|Bytes, creator: Address)` entrypoint.
  const operation = registry.call(
    'register',
    nativeToScVal(youtubeChannelId, { type: 'string' }),
    nativeToScVal(stellarAddress, { type: 'address' }),
  );

  const preparedTx = await server.prepareTransaction(
    new TransactionBuilder(verifierAccount, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(operation)
      .setTimeout(30)
      .build(),
  );

  preparedTx.sign(verifierKeypair);

  const sendResult = await server.sendTransaction(preparedTx);
  if (sendResult.status === 'ERROR') {
    logger.error({ sendResult, youtubeChannelId }, 'creator registry submission failed');
    throw new UpstreamServiceError('Failed to submit channel mapping to Creator Registry');
  }

  logger.info({ youtubeChannelId, txHash: sendResult.hash }, 'creator registry mapping submitted');
  return { txHash: sendResult.hash };
}
