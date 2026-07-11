import type { Server as HttpServer } from 'http';
import { URL } from 'url';
import { WebSocket, WebSocketServer } from 'ws';
import { logger } from '@/lib/logger';
import { redisSubscriber } from '@/lib/redis';
import { REALTIME_CHANNELS } from '@/realtime/pubsub';

// Fans out Redis pub/sub messages (published by the chain indexer on
// payment settlement) to connected clients — the creator dashboard and the
// OBS-compatible overlay page.
const socketsByChannelId = new Map<string, Set<WebSocket>>();

function subscribeSocket(channelId: string, socket: WebSocket): void {
  let sockets = socketsByChannelId.get(channelId);
  if (!sockets) {
    sockets = new Set();
    socketsByChannelId.set(channelId, sockets);
    void redisSubscriber.subscribe(REALTIME_CHANNELS.channelUpdates(channelId));
  }
  sockets.add(socket);
}

function unsubscribeSocket(channelId: string, socket: WebSocket): void {
  const sockets = socketsByChannelId.get(channelId);
  if (!sockets) return;

  sockets.delete(socket);
  if (sockets.size === 0) {
    socketsByChannelId.delete(channelId);
    void redisSubscriber.unsubscribe(REALTIME_CHANNELS.channelUpdates(channelId));
  }
}

export function attachWebSocketServer(httpServer: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  redisSubscriber.on('message', (redisChannel, message) => {
    for (const [channelId, sockets] of socketsByChannelId) {
      if (redisChannel !== REALTIME_CHANNELS.channelUpdates(channelId)) continue;
      for (const socket of sockets) {
        if (socket.readyState === WebSocket.OPEN) socket.send(message);
      }
    }
  });

  wss.on('connection', (socket, request) => {
    const url = new URL(request.url ?? '', 'http://internal');
    const channelId = url.searchParams.get('channelId');

    if (!channelId) {
      socket.close(4000, 'channelId query parameter is required');
      return;
    }

    subscribeSocket(channelId, socket);
    logger.debug({ channelId }, 'websocket client connected');

    socket.on('close', () => {
      unsubscribeSocket(channelId, socket);
      logger.debug({ channelId }, 'websocket client disconnected');
    });

    socket.on('error', (err) => {
      logger.warn({ err, channelId }, 'websocket client error');
    });
  });

  return wss;
}
