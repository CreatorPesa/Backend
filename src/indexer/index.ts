import { logger } from '@/lib/logger';
import {
  refreshKnownAccounts,
  startKnownAccountsRefreshLoop,
  startKnownAccountsSync,
} from '@/indexer/known-accounts.cache';
import { startHorizonPaymentStream } from '@/indexer/horizon-payments.stream';
import { startSorobanEventPoller } from '@/indexer/soroban-events.poller';

export async function startIndexer(): Promise<() => void> {
  await refreshKnownAccounts();

  const stopAccountsSync = startKnownAccountsSync();
  const stopAccountsRefresh = startKnownAccountsRefreshLoop();
  const stopPaymentStream = startHorizonPaymentStream();
  const stopEventPoller = startSorobanEventPoller();

  logger.info('chain indexer started');

  return () => {
    stopAccountsSync();
    clearInterval(stopAccountsRefresh);
    stopPaymentStream();
    stopEventPoller();
  };
}
