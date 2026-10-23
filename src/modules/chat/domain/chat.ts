import type { ChatRoomStatus, JobStatus, MessageType } from '../../../shared/domain/enums';

export interface ChatRoom {
  id: string;
  jobId: string;
  ownerId: string;
  providerId: string;
  status: ChatRoomStatus;
  closedById: string | null;
  closedAt: Date | null;
  ownerLastReadAt: Date | null;
  providerLastReadAt: Date | null;
  lastMessageAt: Date | null;
  createdAt: Date;
}

export interface Message {
  id: string;
  roomId: string;
  senderId: string | null;
  type: MessageType;
  body: string | null;
  imageKey: string | null;
  lat: number | null;
  lng: number | null;
  createdAt: Date;
}

export type NewMessage = Omit<Message, 'id' | 'createdAt'>;

export interface RoomListItem {
  room: ChatRoom;
  job: { id: string; title: string; status: JobStatus };
  counterpart: { id: string; name: string; photoKey: string | null };
  lastMessage: Message | null;
  unreadCount: number;
}

export const isParticipant = (room: Pick<ChatRoom, 'ownerId' | 'providerId'>, userId: string) =>
  room.ownerId === userId || room.providerId === userId;

export const counterpartOf = (room: Pick<ChatRoom, 'ownerId' | 'providerId'>, userId: string) =>
  room.ownerId === userId ? room.providerId : room.ownerId;

export abstract class ChatRepository {
  abstract createRoom(input: { jobId: string; ownerId: string; providerId: string }): Promise<ChatRoom>;
  abstract findRoom(id: string): Promise<ChatRoom | null>;
  /** Most recent room for the job. */
  abstract findRoomByJob(jobId: string): Promise<ChatRoom | null>;
  abstract listRoomsForUser(userId: string): Promise<RoomListItem[]>;
  /** Inserts the message and bumps the room's lastMessageAt. */
  abstract createMessage(input: NewMessage): Promise<Message>;
  abstract listMessages(roomId: string, before: string | undefined, limit: number): Promise<Message[]>;
  abstract markRead(roomId: string, userId: string, at: Date): Promise<void>;
  /** Returns false if the room was already closed. */
  abstract closeIfOpen(roomId: string, closedById: string | null): Promise<boolean>;
}
