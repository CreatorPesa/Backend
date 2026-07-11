import { resolveAnchorToml } from '@/modules/payments/anchor-toml.client';
import { getAnchorAuthToken, getVerifierPublicKey } from '@/modules/payments/sep10.client';
import { UpstreamServiceError } from '@/lib/errors';
import { logger } from '@/lib/logger';

interface Sep24InteractiveResponse {
  type: string;
  url: string;
  id: string;
}

async function postJson<T>(url: string, token: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    logger.error({ url, status: res.status, body: text }, 'anchor request failed');
    throw new UpstreamServiceError(`Anchor request to ${url} failed with ${res.status}`);
  }

  return (await res.json()) as T;
}

// SEP-24 authorizes the *caller* (via SEP-10) to open an interactive
// session; it does not, by itself, prove the caller controls the `account`
// named in that session. CreatorPesa always authenticates as its own
// operational key (see sep10.client.ts) since it holds neither fan nor
// creator keys. Some anchors accept a third-party `account` for deposits
// (crediting someone else's address isn't a security risk — it's how
// donation-style flows work); withdrawals are the opposite case, since an
// anchor paying out fiat generally wants proof the caller controls the
// source of funds. Rather than guess anchor-specific policy, this logs the
// mismatch loudly so a rejected anchor call is diagnosable, not silent.
async function warnIfAccountMismatch(
  operation: 'deposit' | 'withdrawal',
  account: string,
): Promise<void> {
  const verifier = await getVerifierPublicKey();
  if (account === verifier) return;

  const level = operation === 'withdrawal' ? 'error' : 'warn';
  logger[level](
    { operation, account, authenticatedAs: verifier },
    `SEP-24 ${operation} requests an account that differs from the SEP-10 authenticated identity — ` +
      'the anchor may reject this depending on its policy',
  );
}

// Starts a SEP-24 interactive deposit — the fan completes payment (mobile
// money, card, bank) inside the anchor's hosted flow at the returned URL;
// the anchor settles USDC on Stellar once the fiat leg clears.
export async function initiateSep24Deposit(params: {
  anchorDomain: string;
  assetCode: string;
  destinationAccount: string;
  amount: string;
  memo: string;
}): Promise<Sep24InteractiveResponse> {
  const { anchorDomain, assetCode, destinationAccount, amount, memo } = params;
  const toml = await resolveAnchorToml(anchorDomain);
  if (!toml.TRANSFER_SERVER_SEP0024) {
    throw new UpstreamServiceError(`Anchor ${anchorDomain} does not support SEP-24`);
  }

  await warnIfAccountMismatch('deposit', destinationAccount);
  const token = await getAnchorAuthToken(anchorDomain);
  return postJson<Sep24InteractiveResponse>(
    `${toml.TRANSFER_SERVER_SEP0024}/transactions/deposit/interactive`,
    token,
    { asset_code: assetCode, account: destinationAccount, amount, memo, memo_type: 'text' },
  );
}

// Starts a SEP-24 interactive withdrawal — USDC leaves the creator's
// wallet to the anchor, which pays out to their mobile money/bank account.
export async function initiateSep24Withdrawal(params: {
  anchorDomain: string;
  assetCode: string;
  account: string;
  amount: string;
  memo: string;
}): Promise<Sep24InteractiveResponse> {
  const { anchorDomain, assetCode, account, amount, memo } = params;
  const toml = await resolveAnchorToml(anchorDomain);
  if (!toml.TRANSFER_SERVER_SEP0024) {
    throw new UpstreamServiceError(`Anchor ${anchorDomain} does not support SEP-24`);
  }

  await warnIfAccountMismatch('withdrawal', account);
  const token = await getAnchorAuthToken(anchorDomain);
  return postJson<Sep24InteractiveResponse>(
    `${toml.TRANSFER_SERVER_SEP0024}/transactions/withdraw/interactive`,
    token,
    { asset_code: assetCode, account, amount, memo, memo_type: 'text' },
  );
}

interface Sep24TransactionStatus {
  transaction: {
    id: string;
    status: string;
    stellar_transaction_id?: string;
    amount_in?: string;
    amount_out?: string;
  };
}

export async function getSep24TransactionStatus(
  anchorDomain: string,
  transactionId: string,
): Promise<Sep24TransactionStatus['transaction']> {
  const toml = await resolveAnchorToml(anchorDomain);
  if (!toml.TRANSFER_SERVER_SEP0024) {
    throw new UpstreamServiceError(`Anchor ${anchorDomain} does not support SEP-24`);
  }
  const token = await getAnchorAuthToken(anchorDomain);

  const url = new URL(`${toml.TRANSFER_SERVER_SEP0024}/transaction`);
  url.searchParams.set('id', transactionId);

  const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    throw new UpstreamServiceError(`Anchor ${anchorDomain} rejected transaction status request`);
  }
  const data = (await res.json()) as Sep24TransactionStatus;
  return data.transaction;
}

// SEP-31: direct cross-border payment, used where a corridor doesn't need
// the fan-facing interactive UI (e.g. server-initiated creator payouts to
// specific receiving anchors).
export async function initiateSep31Payment(params: {
  anchorDomain: string;
  assetCode: string;
  amount: string;
  receiverId: string;
  senderId: string;
}): Promise<{
  id: string;
  stellar_account_id: string;
  stellar_memo: string;
  stellar_memo_type: string;
}> {
  const { anchorDomain, assetCode, amount, receiverId, senderId } = params;
  const toml = await resolveAnchorToml(anchorDomain);
  if (!toml.DIRECT_PAYMENT_SERVER) {
    throw new UpstreamServiceError(`Anchor ${anchorDomain} does not support SEP-31`);
  }

  const token = await getAnchorAuthToken(anchorDomain);
  return postJson(`${toml.DIRECT_PAYMENT_SERVER}/transactions`, token, {
    amount,
    asset_code: assetCode,
    receiver_id: receiverId,
    sender_id: senderId,
  });
}
