import { Horizon } from '@stellar/stellar-sdk';
import { env } from '@/config/env';
import { logger } from '@/lib/logger';
import { getCursor, saveCursor } from '@/indexer/cursor.store';
import { handleIncomingPayment } from '@/indexer/handlers/payment-received.handler';

const server = new Horizon.Server(env.STELLAR_HORIZON_URL);

// The SDK's stream() typings describe the paginated collection response,
// not the individual record it actually emits per SSE message — this is
// the real per-message shape documented at
// https://developers.stellar.org/api/horizon/resources/get-payments-by-account-id
type PaymentStreamRecord =
  | Horizon.ServerApi.PaymentOperationRecord
  | Horizon.ServerApi.CreateAccountOperationRecord
  | Horizon.ServerApi.AccountMergeOperationRecord
  | Horizon.ServerApi.PathPaymentOperationRecord
  | Horizon.ServerApi.PathPaymentStrictSendOperationRecord
  | Horizon.ServerApi.InvokeHostFunctionOperationRecord;

function isPaymentRecord(
  record: PaymentStreamRecord,
): record is Horizon.ServerApi.PaymentOperationRecord {
  return record.type === 'payment';
}

async function processRecord(record: PaymentStreamRecord): Promise<void> {
  try {
    if (isPaymentRecord(record) && record.asset_type !== 'native') {
      // .join('transactions') on the builder embeds the transaction (and
      // its memo) directly in this response, so record.transaction() below
      // resolves the embedded copy instead of firing a second HTTP request
      // per payment.
      const tx = await record.transaction();
      await handleIncomingPayment({
        to: record.to,
        from: record.from,
        assetCode: record.asset_code,
        assetIssuer: record.asset_issuer,
        amount: record.amount,
        transactionHash: record.transaction_hash,
        memo: tx.memo ?? undefined,
      });
    }
    await saveCursor(record.paging_token);
  } catch (err) {
    logger.error({ err, pagingToken: record.paging_token }, 'failed processing horizon payment');
  }
}

// Starts (and auto-restarts) a long-lived Horizon SSE stream over payment
// operations network-wide, filtering to known creator accounts in the
// handler. Persists its cursor so a worker restart resumes rather than
// reprocessing or dropping events.
export function startHorizonPaymentStream(): () => void {
  let stop = false;
  let closeStream: (() => void) | undefined;

  const run = async (): Promise<void> => {
    const cursor = await getCursor();
    logger.info({ cursor }, 'starting horizon payments stream');

    // Messages are processed strictly in arrival order via this chain —
    // without it, concurrent async handlers can save a later cursor before
    // an earlier one finishes, and a crash in between silently skips the
    // earlier (unprocessed) event on restart.
    let chain: Promise<void> = Promise.resolve();

    closeStream = server
      .payments()
      .join('transactions')
      .cursor(cursor)
      .stream({
        onmessage: (message) => {
          const record = message as unknown as PaymentStreamRecord;
          chain = chain.then(() => processRecord(record));
        },
        onerror: (err) => {
          logger.error({ err }, 'horizon payments stream error — reconnecting');
          closeStream?.();
          if (!stop) setTimeout(() => void run(), 5_000);
        },
      });
  };

  void run();

  return () => {
    stop = true;
    closeStream?.();
  };
}
