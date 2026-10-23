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
        messages: { orderBy: { id: 'desc' }, take: 1 },
      },
    });
    return Promise.all(
      rooms.map(async ({ job, owner, provider, messages, ...room }) => {
        const lastRead = room.ownerId === userId ? room.ownerLastReadAt : room.providerLastReadAt;
        const unreadCount = await this.prisma.db.message.count({
          where: {
            roomId: room.id,
            NOT: { senderId: userId },
            ...(lastRead ? { createdAt: { gt: lastRead } } : {}),
          },
        });
        return {
          room,
          job,
          counterpart: counterpartOf(room, userId) === owner.id ? owner : provider,
          lastMessage: messages[0] ?? null,
          unreadCount,
        };
      }),
    );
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
