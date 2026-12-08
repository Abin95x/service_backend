import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { ChatRepository, ChatRoom, counterpartOf, Message, NewMessage, RoomListItem } from '../domain/chat';

@Injectable()
export class PrismaChatRepository extends ChatRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  createRoom(input: { jobId: string; ownerId: string; providerId: string }): Promise<ChatRoom> {
    return this.prisma.db.chatRoom.create({ data: input });
  }

  findRoom(id: string) {
    return this.prisma.db.chatRoom.findUnique({ where: { id } });
  }

  findRoomByJob(jobId: string) {
    // Latest room for the job (a job can have an older, closed room if its provider left).
    return this.prisma.db.chatRoom.findFirst({ where: { jobId }, orderBy: { createdAt: 'desc' } });
  }

  async listRoomsForUser(userId: string): Promise<RoomListItem[]> {
    const rooms = await this.prisma.db.chatRoom.findMany({
      where: { OR: [{ ownerId: userId }, { providerId: userId }] },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: 200,
      include: {
        job: { select: { id: true, title: true, status: true } },
        owner: { select: { id: true, name: true, photoKey: true } },
        provider: { select: { id: true, name: true, photoKey: true } },
      },
    });
    if (rooms.length === 0) return [];

    // Unread count and newest message id for every room in one query, instead of a query per room.
    // Unread = messages from the other person after my last read; system messages (no sender) don't count.
    const stats = await this.prisma.db.$queryRaw<Array<{ room_id: string; unread: number; last_id: string | null }>>`
      SELECT r.id AS room_id,
        (SELECT count(*)::int FROM messages m
          WHERE m.room_id = r.id
            AND m.sender_id <> ${userId}::uuid
            AND m.created_at > COALESCE(
              CASE WHEN r.owner_id = ${userId}::uuid THEN r.owner_last_read_at ELSE r.provider_last_read_at END,
              '-infinity'::timestamptz)) AS unread,
        (SELECT m.id FROM messages m WHERE m.room_id = r.id ORDER BY m.id DESC LIMIT 1) AS last_id
      FROM chat_rooms r
      WHERE r.id = ANY(${rooms.map((r) => r.id)}::uuid[])`;
    const byRoom = new Map(stats.map((s) => [s.room_id, s]));
    const lastIds = stats.flatMap((s) => (s.last_id ? [s.last_id] : []));
    const lastMessages = lastIds.length ? await this.prisma.db.message.findMany({ where: { id: { in: lastIds } } }) : [];
    const messageById = new Map(lastMessages.map((m) => [m.id, m]));

    return rooms.map(({ job, owner, provider, ...room }) => {
      const s = byRoom.get(room.id);
      return {
        room,
        job,
        counterpart: counterpartOf(room, userId) === owner.id ? owner : provider,
        lastMessage: (s?.last_id && messageById.get(s.last_id)) || null,
        unreadCount: s?.unread ?? 0,
      };
    });
  }

  async createMessage(input: NewMessage): Promise<Message> {
    const m = await this.prisma.db.message.create({ data: input });
    await this.prisma.db.chatRoom.update({ where: { id: input.roomId }, data: { lastMessageAt: m.createdAt } });
    return m;
  }

  listMessages(roomId: string, before: string | undefined, limit: number) {
    return this.prisma.db.message.findMany({
      where: { roomId, ...(before ? { id: { lt: before } } : {}) },
      orderBy: { id: 'desc' },
      take: limit + 1,
    });
  }

  async markRead(roomId: string, userId: string, at: Date) {
    await this.prisma.db.chatRoom.updateMany({ where: { id: roomId, ownerId: userId }, data: { ownerLastReadAt: at } });
    await this.prisma.db.chatRoom.updateMany({ where: { id: roomId, providerId: userId }, data: { providerLastReadAt: at } });
  }

  async closeIfOpen(roomId: string, closedById: string | null) {
    const res = await this.prisma.db.chatRoom.updateMany({
      where: { id: roomId, status: 'OPEN' },
      data: { status: 'CLOSED', closedAt: new Date(), closedById },
    });
    return res.count === 1;
  }
}
