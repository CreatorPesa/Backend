import type { Server as HttpServer } from 'http';
import { URL } from 'url';
import { WebSocket, WebSocketServer } from 'ws';
import { logger } from '@/lib/logger';
import { redisSubscriber } from '@/lib/redis';
import { REALTIME_CHANNELS } from '@/realtime/pubsub';
import { authorizeChannelSubscription, WS_CLOSE } from '@/realtime/ws-auth';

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
    socket.on('error', (err) => {
      logger.warn({ err }, 'websocket client error');
    });

    const url = new URL(request.url ?? '', 'http://internal');
    const channelId = url.searchParams.get('channelId');
    const token = url.searchParams.get('token');

    if (!channelId) {
      socket.close(WS_CLOSE.missingChannelId, 'channelId query parameter is required');
      return;
    }

    // Nothing is subscribed until the token checks out, so an unauthorised
    // client never receives a single event.
    authorizeChannelSubscription(channelId, token)
      .then((auth) => {
        if (!auth.ok) {
          logger.debug({ channelId, code: auth.code }, 'websocket client rejected');
          socket.close(auth.code, auth.reason);
          return;
        }
        // The client may have gone away while the token was being checked;
        // subscribing it now would leak an entry that no 'close' event cleans up.
        if (socket.readyState !== WebSocket.OPEN) return;

        subscribeSocket(channelId, socket);
        logger.debug({ channelId, via: auth.via }, 'websocket client connected');

        socket.on('close', () => {
          unsubscribeSocket(channelId, socket);
          logger.debug({ channelId }, 'websocket client disconnected');
        });
      })
      .catch((err: unknown) => {
        logger.error({ err, channelId }, 'websocket authorisation failed');
        socket.close(1011, 'internal error');
      });
  });

  return wss;
}
