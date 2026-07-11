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

// Submits delivery attestation to the Escrow contract, signed by the
// verifier key (see src/lib/signing-key-provider.ts). The arbiter role is
// kept separate from this verifier role, and attestation only ever opens
// the dispute window, never releases funds directly.
// TODO: align entrypoint name/args with contracts/escrow.rs once written;
// assumes `attest_delivery(deal_id: Bytes, evidence_uri: String)`.
export async function attestDeliveryOnChain(params: {
  escrowContractId: string;
  dealId: string;
  evidenceUri: string;
}): Promise<{ txHash: string }> {
  const { escrowContractId, dealId, evidenceUri } = params;

  const server = new rpc.Server(env.STELLAR_SOROBAN_RPC_URL);
  const verifierKeypair = await getSigningKeyProvider().getVerifierKeypair();
  const verifierAccount = await server.getAccount(verifierKeypair.publicKey());
  const escrow = new Contract(escrowContractId);

  const operation = escrow.call(
    'attest_delivery',
    nativeToScVal(dealId, { type: 'string' }),
    nativeToScVal(evidenceUri, { type: 'string' }),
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
    logger.error({ sendResult, dealId }, 'escrow delivery attestation failed');
    throw new UpstreamServiceError('Failed to attest delivery on-chain');
  }

  logger.info({ dealId, txHash: sendResult.hash }, 'delivery attested on-chain');
  return { txHash: sendResult.hash };
}
