import { Global, Injectable, Module } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import { RealtimePublisher } from '../../../shared/application/realtime.port';

export const userChannel = (userId: string) => `user:${userId}`;
export const roomChannel = (roomId: string) => `room:${roomId}`;

/** Socket.IO adapter for RealtimePublisher. The chat gateway attaches its namespace at startup. */
@Injectable()
export class SocketIoRealtimePublisher extends RealtimePublisher {
  private ns?: Namespace;

  attach(ns: Namespace) {
    this.ns = ns;
  }

  toUser(userId: string, event: string, payload: unknown) {
    this.ns?.to(userChannel(userId)).emit(event, payload);
  }

  toRoom(roomId: string, event: string, payload: unknown) {
    this.ns?.to(roomChannel(roomId)).emit(event, payload);
  }

  disconnectUser(userId: string) {
    this.ns?.in(userChannel(userId)).disconnectSockets(true);
  }
}

@Global()
@Module({
  providers: [SocketIoRealtimePublisher, { provide: RealtimePublisher, useExisting: SocketIoRealtimePublisher }],
  exports: [SocketIoRealtimePublisher, RealtimePublisher],
})
export class RealtimeModule {}
