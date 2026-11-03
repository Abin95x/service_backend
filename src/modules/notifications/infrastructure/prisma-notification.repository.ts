import { Injectable } from '@nestjs/common';
import { CacheKeys, CacheTtl } from '../../../shared/infrastructure/cache/cache-keys';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type { DevicePlatform } from '../../../shared/domain/enums';
import { DeviceTokenRepository, NotificationRecord, NotificationRepository } from '../domain/notification.repository';

const toRecord = (n: {
  id: string;
  userId: string;
  type: NotificationRecord['type'];
  title: string;
  body: string;
  data: unknown;
  readAt: Date | null;
  createdAt: Date;
}): NotificationRecord => ({ ...n, data: (n.data as Record<string, string> | null) ?? null });

@Injectable()
export class PrismaNotificationRepository extends NotificationRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {
    super();
  }

  private clearUnread(userId: string) {
    return this.prisma.afterCommit(() => this.cache.del(CacheKeys.unreadNotifications(userId)));
  }

  async create(input: Omit<NotificationRecord, 'id' | 'readAt' | 'createdAt'>) {
    const n = await this.prisma.db.notification.create({
      data: { userId: input.userId, type: input.type, title: input.title, body: input.body, data: input.data ?? undefined },
    });
    await this.clearUnread(input.userId);
    return toRecord(n);
  }

  async markPushed(id: string) {
    await this.prisma.db.notification.update({ where: { id }, data: { pushedAt: new Date() } });
  }

  async listForUser(userId: string, cursor: string | undefined, limit: number) {
    const rows = await this.prisma.db.notification.findMany({
      where: { userId, isActive: true, ...(cursor ? { id: { lt: cursor } } : {}) },
      orderBy: { id: 'desc' },
      take: limit + 1,
    });
    return rows.map(toRecord);
  }

  unreadCount(userId: string) {
    return this.cache.wrap(CacheKeys.unreadNotifications(userId), CacheTtl.unreadNotifications, () =>
      this.prisma.db.notification.count({ where: { userId, readAt: null, isActive: true } }),
    );
  }

  async markRead(userId: string, id: string) {
    const res = await this.prisma.db.notification.updateMany({
      where: { id, userId, readAt: null, isActive: true },
      data: { readAt: new Date() },
    });
    if (res.count > 0) await this.clearUnread(userId);
    return res.count > 0;
  }

  async markAllRead(userId: string) {
    await this.prisma.db.notification.updateMany({ where: { userId, readAt: null, isActive: true }, data: { readAt: new Date() } });
    await this.clearUnread(userId);
  }
}

@Injectable()
export class PrismaDeviceTokenRepository extends DeviceTokenRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async upsert(userId: string, token: string, platform: DevicePlatform) {
    // A token moves to whoever signed in on that device most recently.
    await this.prisma.db.deviceToken.upsert({
      where: { token },
      create: { userId, token, platform },
      // Re-registering reactivates a soft-deleted token.
      update: { userId, platform, lastSeenAt: new Date(), isActive: true },
    });
  }

  async remove(userId: string, token: string) {
    await this.prisma.db.deviceToken.updateMany({ where: { userId, token, isActive: true }, data: { isActive: false } });
  }

  async removeTokens(tokens: string[]) {
    await this.prisma.db.deviceToken.updateMany({ where: { token: { in: tokens }, isActive: true }, data: { isActive: false } });
  }

  async tokensForUser(userId: string) {
    const rows = await this.prisma.db.deviceToken.findMany({ where: { userId, isActive: true }, select: { token: true } });
    return rows.map((r) => r.token);
  }
}
