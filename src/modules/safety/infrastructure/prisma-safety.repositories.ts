import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { ReportContextReader } from '../application/safety.use-cases';
import { BlockRepository, NewReport, Report, ReportRepository } from '../domain/safety';

@Injectable()
export class PrismaBlockRepository extends BlockRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async block(blockerId: string, blockedId: string) {
    await this.prisma.db.userBlock.upsert({
      where: { blockerId_blockedId: { blockerId, blockedId } },
      create: { blockerId, blockedId },
      // Re-blocking reactivates a soft-deleted block.
      update: { isActive: true, createdAt: new Date() },
    });
  }

  async unblock(blockerId: string, blockedId: string) {
    await this.prisma.db.userBlock.updateMany({ where: { blockerId, blockedId, isActive: true }, data: { isActive: false } });
  }

  async listBlocked(blockerId: string) {
    const rows = await this.prisma.db.userBlock.findMany({
      where: { blockerId, isActive: true },
      include: { blocked: { select: { id: true, name: true, photoKey: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({ ...r.blocked, blockedAt: r.createdAt }));
  }

  async isBlockedEitherWay(a: string, b: string) {
    const n = await this.prisma.db.userBlock.count({
      where: { isActive: true, OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] },
    });
    return n > 0;
  }

  async relatedBlockIds(userId: string) {
    const rows = await this.prisma.db.userBlock.findMany({
      where: { isActive: true, OR: [{ blockerId: userId }, { blockedId: userId }] },
      select: { blockerId: true, blockedId: true },
    });
    return [...new Set(rows.map((r) => (r.blockerId === userId ? r.blockedId : r.blockerId)))];
  }
}

const select = {
  id: true,
  reporterId: true,
  reportedUserId: true,
  jobId: true,
  chatRoomId: true,
  messageId: true,
  reason: true,
  details: true,
  status: true,
  resolvedById: true,
  resolvedAt: true,
  resolutionNote: true,
  createdAt: true,
} as const;

@Injectable()
export class PrismaReportRepository extends ReportRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  create(input: NewReport) {
    return this.prisma.db.report.create({ data: input, select }) as Promise<Report>;
  }

  findById(id: string) {
    return this.prisma.db.report.findUnique({ where: { id }, select }) as Promise<Report | null>;
  }

  update(id: string, input: { status: Report['status']; resolvedById?: string; resolutionNote?: string | null }) {
    const closing = input.status === 'RESOLVED' || input.status === 'DISMISSED';
    return this.prisma.db.report.update({
      where: { id },
      data: {
        status: input.status,
        resolutionNote: input.resolutionNote,
        resolvedById: closing ? input.resolvedById : null,
        resolvedAt: closing ? new Date() : null,
      },
      select,
    }) as Promise<Report>;
  }
}

@Injectable()
export class PrismaReportContextReader extends ReportContextReader {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async jobOwner(jobId: string) {
    const j = await this.prisma.db.job.findUnique({ where: { id: jobId }, select: { ownerId: true } });
    return j?.ownerId ?? null;
  }

  async chatParticipants(roomId: string): Promise<[string, string] | null> {
    const r = await this.prisma.db.chatRoom.findUnique({ where: { id: roomId }, select: { ownerId: true, providerId: true } });
    return r ? [r.ownerId, r.providerId] : null;
  }

  messageRoom(messageId: string) {
    return this.prisma.db.message.findUnique({ where: { id: messageId }, select: { roomId: true, senderId: true } });
  }
}
