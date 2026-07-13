// Redis pub/sub channel naming. The indexer publishes here; the WebSocket
// gateway subscribes and fans out to connected dashboard/overlay clients.
export const REALTIME_CHANNELS = {
  channelUpdates: (channelId: string): string => `creatorpesa:channel:${channelId}`,
  // Published by the API process when a creator links a wallet; consumed by
  // the indexer process's known-accounts cache so a payment landing right
  // after linking isn't dropped while waiting on the periodic refresh. See
  // src/indexer/known-accounts.cache.ts.
  knownAccountLinked: 'creatorpesa:known-accounts:linked',
};
