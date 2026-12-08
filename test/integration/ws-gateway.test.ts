import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { WebSocket, type WebSocketServer } from 'ws';
import { env } from '@/config/env';
import { createApp } from '@/app';
import { signAccessToken } from '@/lib/jwt';
import { redis, redisPublisher } from '@/lib/redis';
import { REALTIME_CHANNELS } from '@/realtime/pubsub';
import { signOverlayToken, WS_CLOSE } from '@/realtime/ws-auth';
import { attachWebSocketServer } from '@/realtime/ws-server';
import { resetDatabase } from '../helpers/reset-db';
import { createChannel, createUser } from '../helpers/factories';

interface Closed {
  code: number;
  reason: string;
}

describe('WebSocket gateway auth', () => {
  let server: Server;
  let wss: WebSocketServer;
  let baseUrl: string;
  const openSockets = new Set<WebSocket>();

  beforeAll(async () => {
    server = createServer(createApp());
    wss = attachWebSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
  });

  afterEach(() => {
    for (const socket of openSockets) socket.terminate();
    openSockets.clear();
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(async () => {
    await resetDatabase();
  });

  function connect(query: Record<string, string>): WebSocket {
    const socket = new WebSocket(`${baseUrl}?${new URLSearchParams(query).toString()}`);
    openSockets.add(socket);
    return socket;
  }

  function closed(socket: WebSocket): Promise<Closed> {
    return new Promise((resolve) => {
      socket.on('close', (code, reason) => resolve({ code, reason: reason.toString() }));
    });
  }

  function nextMessage(socket: WebSocket): Promise<string> {
    return new Promise((resolve) => socket.once('message', (data) => resolve(data.toString())));
  }

  // subscribeSocket() subscribes to Redis without awaiting it, so wait until
  // Redis reports the subscriber before publishing.
  async function waitForSubscriber(channelId: string): Promise<void> {
    const redisChannel = REALTIME_CHANNELS.channelUpdates(channelId);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const [, count] = (await redis.pubsub('NUMSUB', redisChannel)) as [string, number];
      if (Number(count) > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`nothing subscribed to ${redisChannel}`);
  }

  async function expectReceivesEvents(socket: WebSocket, channelId: string): Promise<void> {
    await new Promise((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    await waitForSubscriber(channelId);
    const message = nextMessage(socket);
    const event = JSON.stringify({ type: 'payment_settled', channelId });
    await redisPublisher.publish(REALTIME_CHANNELS.channelUpdates(channelId), event);
    await expect(message).resolves.toBe(event);
  }

  async function ownedChannel(): Promise<{ channelId: string; accessToken: string }> {
    const user = await createUser();
    const channel = await createChannel(user.id);
    return {
      channelId: channel.id,
      accessToken: signAccessToken({ sub: user.id, email: user.email }),
    };
  }

  it('closes with 4000 when channelId is missing', async () => {
    const { accessToken } = await ownedChannel();
    await expect(closed(connect({ token: accessToken }))).resolves.toMatchObject({
      code: WS_CLOSE.missingChannelId,
    });
  });

  it('closes with 4401 when no token is given, and subscribes nothing', async () => {
    const { channelId } = await ownedChannel();
    await expect(closed(connect({ channelId }))).resolves.toEqual({
      code: WS_CLOSE.unauthenticated,
      reason: 'token is required',
    });
    const [, count] = (await redis.pubsub(
      'NUMSUB',
      REALTIME_CHANNELS.channelUpdates(channelId),
    )) as [string, number];
    expect(Number(count)).toBe(0);
  });

  it('closes with 4401 for an access token that is invalid or expired', async () => {
    const { channelId } = await ownedChannel();
    const forged = signAccessToken({ sub: 'x', email: 'x@test.dev' }).slice(0, -2) + 'xx';
    await expect(closed(connect({ channelId, token: forged }))).resolves.toMatchObject({
      code: WS_CLOSE.unauthenticated,
    });
  });

  it("closes with 4403 for an access token of a user who doesn't own the channel", async () => {
    const { channelId } = await ownedChannel();
    const other = await createUser();
    const token = signAccessToken({ sub: other.id, email: other.email });
    await expect(closed(connect({ channelId, token }))).resolves.toMatchObject({
      code: WS_CLOSE.forbidden,
    });
  });

  it('closes with 4403 for a channel that does not exist', async () => {
    const { accessToken } = await ownedChannel();
    await expect(
      closed(connect({ channelId: '00000000-0000-0000-0000-000000000000', token: accessToken })),
    ).resolves.toMatchObject({ code: WS_CLOSE.forbidden });
  });

  it("delivers events to the channel owner's access token", async () => {
    const { channelId, accessToken } = await ownedChannel();
    await expectReceivesEvents(connect({ channelId, token: accessToken }), channelId);
  });

  it('delivers events to an overlay token signed for the channel', async () => {
    const { channelId } = await ownedChannel();
    const token = signOverlayToken(channelId, env.OVERLAY_SIGNING_SECRET as string, 60);
    await expectReceivesEvents(connect({ channelId, token }), channelId);
  });

  it('closes with 4401 for an overlay token signed for another channel', async () => {
    const { channelId } = await ownedChannel();
    const { channelId: otherChannelId } = await ownedChannel();
    const token = signOverlayToken(otherChannelId, env.OVERLAY_SIGNING_SECRET as string, 60);
    await expect(closed(connect({ channelId, token }))).resolves.toMatchObject({
      code: WS_CLOSE.unauthenticated,
    });
  });

  it('closes with 4401 for an expired overlay token', async () => {
    const { channelId } = await ownedChannel();
    const token = signOverlayToken(channelId, env.OVERLAY_SIGNING_SECRET as string, -1);
    await expect(closed(connect({ channelId, token }))).resolves.toMatchObject({
      code: WS_CLOSE.unauthenticated,
    });
  });
});
