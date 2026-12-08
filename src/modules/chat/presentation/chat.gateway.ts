import { Logger } from '@nestjs/common';
import { InjectThrottlerStorage, ThrottlerStorage } from '@nestjs/throttler';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { z } from 'zod';
import { AppError } from '../../../shared/domain/errors';
import { PrincipalResolver } from '../../auth/application/principal-resolver';
import { ChatUseCases } from '../application/chat.use-cases';
import { SocketIoRealtimePublisher, userChannel } from '../infrastructure/socket-io-realtime.publisher';
import { toSendInput, wsRoomSchema, wsSendSchema } from './chat.schemas';

type AuthedSocket = Socket & { data: { userId: string } };

type Ack<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

/** Messages per user per minute, across all of their connections and servers (same as the HTTP send route). */
const SEND_LIMIT_PER_MINUTE = 60;

/** Token bucket per socket: 20 events, refilling 2 per second. */
class RateLimiter {
  private tokens = 20;
  private last = Date.now();
  take(): boolean {
    const now = Date.now();
    this.tokens = Math.min(20, this.tokens + ((now - this.last) / 1000) * 2);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/**
 * Socket.IO namespace `/chat`.
 * Connect with `auth: { token: <access token> }`. Each socket joins `user:<id>`,
 * so every event for that user (messages, read receipts, room changes, notifications)
 * arrives on one connection.
 *
 * Client → server: `message:send`, `room:read`, `typing` (all acknowledge with { ok, data | error })
 * Server → client: `message:new`, `room:read`, `room:new`, `room:closed`, `typing`, `notification:new`
 */
@WebSocketGateway({ namespace: '/chat', cors: { origin: true }, pingInterval: 25_000 })
export class ChatGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(ChatGateway.name);
  private readonly limiters = new WeakMap<Socket, RateLimiter>();

  constructor(
    private readonly principals: PrincipalResolver,
    private readonly chat: ChatUseCases,
    private readonly publisher: SocketIoRealtimePublisher,
    @InjectThrottlerStorage() private readonly throttle: ThrottlerStorage,
  ) {}

  afterInit(ns: Namespace) {
    this.publisher.attach(ns);
  }

  async handleConnection(socket: Socket) {
    try {
      const token = (socket.handshake.auth?.token as string | undefined) ?? socket.handshake.headers.authorization?.replace(/^Bearer /, '');
      if (!token) throw new Error('missing token');
      const principal = await this.principals.resolve(token, 'user');
      if (principal.kind !== 'user') throw new Error('wrong realm');
      (socket as AuthedSocket).data.userId = principal.userId;
      await socket.join(userChannel(principal.userId));
      this.limiters.set(socket, new RateLimiter());
    } catch (err) {
      socket.emit('error', { code: err instanceof AppError ? err.code : 'UNAUTHENTICATED', message: 'Authentication failed' });
      socket.disconnect(true);
    }
  }

  @SubscribeMessage('message:send')
  onSend(@ConnectedSocket() socket: AuthedSocket, @MessageBody() body: unknown) {
    return this.handle(socket, wsSendSchema, body, async (p) => {
      // The per-socket bucket alone can be multiplied by opening more sockets; this limit is per account.
      const { isBlocked } = await this.throttle.increment(`ws-send:${socket.data.userId}`, 60_000, SEND_LIMIT_PER_MINUTE, 60_000, 'ws');
      if (isBlocked) throw new AppError('RATE_LIMITED', 'RATE_LIMITED', 'You’re sending messages too quickly. Try again in a minute.');
      const message = await this.chat.send(socket.data.userId, p.roomId, toSendInput(p.message));
      return { clientId: p.clientId, message };
    });
  }

  @SubscribeMessage('room:read')
  onRead(@ConnectedSocket() socket: AuthedSocket, @MessageBody() body: unknown) {
    return this.handle(socket, wsRoomSchema, body, (p) => this.chat.markRead(socket.data.userId, p.roomId));
  }

  @SubscribeMessage('typing')
  onTyping(@ConnectedSocket() socket: AuthedSocket, @MessageBody() body: unknown) {
    return this.handle(socket, wsRoomSchema, body, async (p) => {
      const room = await this.chat.roomFor(socket.data.userId, p.roomId);
      if (room.status === 'OPEN') this.chat.typing(socket.data.userId, room);
    });
  }

  private async handle<S extends z.ZodType, R>(socket: AuthedSocket, schema: S, body: unknown, fn: (p: z.infer<S>) => Promise<R>): Promise<Ack<R>> {
    if (!socket.data.userId) return { ok: false, error: { code: 'UNAUTHENTICATED', message: 'Not connected' } };
    if (!this.limiters.get(socket)?.take()) return { ok: false, error: { code: 'RATE_LIMITED', message: 'Slow down a little' } };
    const parsed = schema.safeParse(body);
    if (!parsed.success) return { ok: false, error: { code: 'VALIDATION_FAILED', message: parsed.error.issues[0]?.message ?? 'Invalid payload' } };
    try {
      return { ok: true, data: await fn(parsed.data) };
    } catch (err) {
      if (err instanceof AppError) return { ok: false, error: { code: err.code, message: err.message } };
      this.logger.error('Socket handler failed', (err as Error).stack);
      return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } };
    }
  }
}
