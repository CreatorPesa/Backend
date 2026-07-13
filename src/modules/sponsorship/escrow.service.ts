import {
  BASE_FEE,
  Contract,
  nativeToScVal,
  Networks,
  rpc,
  scValToNative,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { env } from '@/config/env';
import { logger } from '@/lib/logger';
import { UpstreamServiceError } from '@/lib/errors';
import { getSigningKeyProvider } from '@/lib/signing-key-provider';

const NETWORK_PASSPHRASE = env.STELLAR_NETWORK === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET;

// TODO: align with contracts/escrow.rs once written; assumes a read-only
// `get_deal(deal_id: Bytes) -> { funded: bool, amount: i128, asset_code:
// String }` entrypoint. Same caveat as attest_delivery below — the shape
// is a placeholder until the sibling contracts repo defines the real one.
interface EscrowDealState {
  funded: boolean;
  amount?: string;
  asset_code?: string;
}

// A deal only ever reaches FUNDED because the caller told us an
// escrowContractId — attachEscrowContract used to take that string at face
// value with no check that the contract actually holds anything, which
// meant any caller could mark a deal FUNDED (and drive it through delivery
// attestation) without a cent ever landing in escrow. Read-only simulate
// call, so it costs no fee and needs no signature — the verifier keypair
// is only the transaction's source account for sequence-number purposes.
export async function verifyEscrowFunded(params: {
  escrowContractId: string;
  dealId: string;
}): Promise<EscrowDealState> {
  const { escrowContractId, dealId } = params;

  const server = new rpc.Server(env.STELLAR_SOROBAN_RPC_URL);
  const verifierKeypair = await getSigningKeyProvider().getVerifierKeypair();
  const verifierAccount = await server.getAccount(verifierKeypair.publicKey());
  const escrow = new Contract(escrowContractId);

  const tx = new TransactionBuilder(verifierAccount, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(escrow.call('get_deal', nativeToScVal(dealId, { type: 'string' })))
    .setTimeout(30)
    .build();

  const simulation = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(simulation)) {
    logger.error(
      { simulation, dealId, escrowContractId },
      'escrow funding verification simulation failed',
    );
    throw new UpstreamServiceError('Failed to verify escrow funding on-chain');
  }

  if (!simulation.result?.retval) return { funded: false };
  return scValToNative(simulation.result.retval) as EscrowDealState;
}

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

// Releases escrowed funds to the creator — either because the dispute
// window elapsed with no dispute filed, or because an ops resolution ruled
// in the creator's favor. Signed by the same verifier key as attestation;
// the contract itself is what should enforce that release is only callable
// once a dispute window has actually elapsed or been resolved, not this
// backend's say-so alone.
// TODO: align entrypoint name/args with contracts/escrow.rs once written;
// assumes `release_funds(deal_id: Bytes)`.
export async function releaseFundsOnChain(params: {
  escrowContractId: string;
  dealId: string;
}): Promise<{ txHash: string }> {
  const { escrowContractId, dealId } = params;

  const server = new rpc.Server(env.STELLAR_SOROBAN_RPC_URL);
  const verifierKeypair = await getSigningKeyProvider().getVerifierKeypair();
  const verifierAccount = await server.getAccount(verifierKeypair.publicKey());
  const escrow = new Contract(escrowContractId);

  const operation = escrow.call('release_funds', nativeToScVal(dealId, { type: 'string' }));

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
    logger.error({ sendResult, dealId }, 'escrow release failed');
    throw new UpstreamServiceError('Failed to release escrow funds on-chain');
  }

  logger.info({ dealId, txHash: sendResult.hash }, 'escrow funds released on-chain');
  return { txHash: sendResult.hash };
}

// Returns escrowed funds to the brand — only reachable via an ops
// resolution that rules against the creator. See sponsorship.service.ts's
// resolveDispute.
// TODO: align entrypoint name/args with contracts/escrow.rs once written;
// assumes `refund(deal_id: Bytes, reason: String)`.
export async function refundOnChain(params: {
  escrowContractId: string;
  dealId: string;
  reason: string;
}): Promise<{ txHash: string }> {
  const { escrowContractId, dealId, reason } = params;

  const server = new rpc.Server(env.STELLAR_SOROBAN_RPC_URL);
  const verifierKeypair = await getSigningKeyProvider().getVerifierKeypair();
  const verifierAccount = await server.getAccount(verifierKeypair.publicKey());
  const escrow = new Contract(escrowContractId);

  const operation = escrow.call(
    'refund',
    nativeToScVal(dealId, { type: 'string' }),
    nativeToScVal(reason, { type: 'string' }),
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
    logger.error({ sendResult, dealId }, 'escrow refund failed');
    throw new UpstreamServiceError('Failed to refund escrow on-chain');
  }

  logger.info({ dealId, txHash: sendResult.hash }, 'escrow refunded on-chain');
  return { txHash: sendResult.hash };
}
