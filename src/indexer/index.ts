import { logger } from '@/lib/logger';
import {
  refreshKnownAccounts,
  startKnownAccountsRefreshLoop,
} from '@/indexer/known-accounts.cache';
import { startHorizonPaymentStream } from '@/indexer/horizon-payments.stream';
import { startSorobanEventPoller } from '@/indexer/soroban-events.poller';

export async function startIndexer(): Promise<() => void> {
  await refreshKnownAccounts();

  const stopAccountsRefresh = startKnownAccountsRefreshLoop();
  const stopPaymentStream = startHorizonPaymentStream();
  const stopEventPoller = startSorobanEventPoller();

  logger.info('chain indexer started');

  return () => {
    clearInterval(stopAccountsRefresh);
    stopPaymentStream();
    stopEventPoller();
  };
}
