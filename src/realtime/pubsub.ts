// Redis pub/sub channel naming. The indexer publishes here; the WebSocket
// gateway subscribes and fans out to connected dashboard/overlay clients.
export const REALTIME_CHANNELS = {
  channelUpdates: (channelId: string): string => `creatorpesa:channel:${channelId}`,
};
