import { Injectable } from '@nestjs/common';
import { RealtimePublisher } from '../../../shared/application/realtime.port';
import { Errors } from '../../../shared/domain/errors';
import { NotificationService } from '../../notifications/application/notification.service';
import { BlockRepository } from '../../safety/domain/safety';
import { ObjectStorage } from '../../storage/application/object-storage.port';
import { StorageKeys } from '../../storage/application/storage-keys';
import { UploadedFile, UploadProcessor } from '../../storage/application/upload-processor';
import { UserRepository } from '../../users/domain/user';
import { ChatRepository, ChatRoom, counterpartOf, isParticipant, Message } from '../domain/chat';

export type SendInput =
  | { type: 'TEXT'; body: string }
  | { type: 'LOCATION'; lat: number; lng: number; body?: string | null };

/** Message shape sent to clients: image keys become short-lived signed URLs. */
export interface MessageView extends Omit<Message, 'imageKey'> {
  imageUrl: string | null;
}

const IMAGE_URL_TTL_SECONDS = 3600;

@Injectable()
export class ChatUseCases {
  constructor(
    private readonly chats: ChatRepository,
    private readonly blocks: BlockRepository,
    private readonly users: UserRepository,
    private readonly storage: ObjectStorage,
    private readonly uploads: UploadProcessor,
    private readonly notifications: NotificationService,
    private readonly realtime: RealtimePublisher,
  ) {}

  async toView(m: Message): Promise<MessageView> {
    const { imageKey, ...rest } = m;
    return { ...rest, imageUrl: imageKey ? await this.storage.signedReadUrl(imageKey, IMAGE_URL_TTL_SECONDS) : null };
  }

  async roomFor(userId: string, roomId: string): Promise<ChatRoom> {
    const room = await this.chats.findRoom(roomId);
    if (!room || !isParticipant(room, userId)) throw Errors.notFound('Chat');
    return room;
  }

  listRooms(userId: string) {
    return this.chats.listRoomsForUser(userId);
  }

  async messages(userId: string, roomId: string, before: string | undefined, limit: number) {
    await this.roomFor(userId, roomId);
    const rows = await this.chats.listMessages(roomId, before, limit);
    return Promise.all(rows.map((m) => this.toView(m)));
  }

  private async assertCanSend(userId: string, room: ChatRoom) {
    if (room.status !== 'OPEN') throw Errors.conflict('CHAT_CLOSED', 'This chat has ended');
    if (await this.blocks.isBlockedEitherWay(room.ownerId, room.providerId)) {
      throw Errors.forbidden('USER_BLOCKED', 'You can no longer message this person');
    }
  }

  async send(userId: string, roomId: string, input: SendInput) {
    const room = await this.roomFor(userId, roomId);
    await this.assertCanSend(userId, room);
    const message = await this.chats.createMessage({
      roomId,
      senderId: userId,
      type: input.type,
      body: input.type === 'TEXT' ? input.body : (input.body ?? null),
      imageKey: null,
      lat: input.type === 'LOCATION' ? input.lat : null,
      lng: input.type === 'LOCATION' ? input.lng : null,
    });
    return this.deliver(userId, room, message);
  }

  async sendImage(userId: string, roomId: string, file: UploadedFile, caption: string | null) {
    const room = await this.roomFor(userId, roomId);
    await this.assertCanSend(userId, room);
    const p = await this.uploads.image(file); // strips EXIF/GPS
    const key = StorageKeys.chatImage(roomId);
    await this.storage.put({ key, body: p.body, contentType: p.contentType });
    const message = await this.chats.createMessage({
      roomId,
      senderId: userId,
      type: 'IMAGE',
      body: caption,
      imageKey: key,
      lat: null,
      lng: null,
    });
    return this.deliver(userId, room, message);
  }

  async markRead(userId: string, roomId: string) {
    const room = await this.roomFor(userId, roomId);
    const at = new Date();
    await this.chats.markRead(roomId, userId, at);
    this.realtime.toUser(counterpartOf(room, userId), 'room:read', { roomId, userId, at });
  }

  /** Either party can end the chat. */
  async close(userId: string, roomId: string) {
    const room = await this.roomFor(userId, roomId);
    if (!(await this.chats.closeIfOpen(roomId, userId))) throw Errors.conflict('CHAT_CLOSED', 'This chat has already ended');
    const me = await this.users.findById(userId);
    const system = await this.chats.createMessage({
      roomId,
      senderId: null,
      type: 'SYSTEM',
      body: `${me?.name ?? 'Someone'} ended the chat.`,
      imageKey: null,
      lat: null,
      lng: null,
    });
    const view = await this.toView(system);
    for (const id of [room.ownerId, room.providerId]) this.realtime.toUser(id, 'room:closed', { roomId, message: view });
    await this.notifications.notify({
      userId: counterpartOf(room, userId),
      type: 'CHAT_CLOSED',
      title: 'Chat ended',
      body: `${me?.name ?? 'The other person'} ended the chat.`,
      data: { roomId, jobId: room.jobId },
    });
  }

  typing(userId: string, room: ChatRoom) {
    this.realtime.toUser(counterpartOf(room, userId), 'typing', { roomId: room.id, userId });
  }

  private async deliver(senderId: string, room: ChatRoom, message: Message) {
    const view = await this.toView(message);
    const recipientId = counterpartOf(room, senderId);
    this.realtime.toUser(room.ownerId, 'message:new', view);
    this.realtime.toUser(room.providerId, 'message:new', view);
    const sender = await this.users.findById(senderId);
    const preview = message.type === 'TEXT' ? (message.body ?? '').slice(0, 120) : message.type === 'IMAGE' ? 'Sent a photo' : 'Shared a location';
    void this.notifications.notify({
      userId: recipientId,
      type: 'CHAT_MESSAGE',
      title: sender?.name ?? 'New message',
      body: preview,
      data: { roomId: room.id, jobId: room.jobId },
      persist: false,
    });
    return view;
  }
}
