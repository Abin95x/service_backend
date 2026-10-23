/** Port for pushing realtime events to connected clients (Socket.IO implementation in chat module). */
export abstract class RealtimePublisher {
  abstract toUser(userId: string, event: string, payload: unknown): void;
  abstract toRoom(roomId: string, event: string, payload: unknown): void;
  /** Drops all live connections for a user (e.g. after suspension). */
  abstract disconnectUser(userId: string): void;
}
