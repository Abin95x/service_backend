import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../../shared/config/app-config';
import { CacheKeys } from '../../../shared/infrastructure/cache/cache-keys';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { AccountEraser, ErasureResult } from '../domain/account-eraser';

/** Must run inside UnitOfWork. */
@Injectable()
export class PrismaAccountEraser extends AccountEraser {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    super();
  }

  async erase(userId: string): Promise<ErasureResult> {
    const db = this.prisma.db;
    const now = new Date();
    const objectKeys: string[] = [];
    const affected: ErasureResult['affected'] = [];

    const user = await db.user.findUnique({ where: { id: userId } });
    if (!user || user.status === 'DELETED') return { objectKeys, affected };
    if (user.photoKey) objectKeys.push(user.photoKey);

    // 1. Jobs the user posted: cancel active ones, drop address and images.
    const ownJobs = await db.job.findMany({
      where: { ownerId: userId },
      select: { id: true, title: true, status: true, assignedProviderId: true, images: { select: { storageKey: true } } },
    });
    const ownJobIds = ownJobs.map((j) => j.id);
    for (const j of ownJobs) {
      objectKeys.push(...j.images.map((i) => i.storageKey));
      if (j.status === 'ASSIGNED' && j.assignedProviderId) {
        affected.push({ userId: j.assignedProviderId, jobId: j.id, jobTitle: j.title, reason: 'JOB_CANCELLED' });
      }
    }
    if (ownJobIds.length) {
      await db.job.updateMany({
        where: { id: { in: ownJobIds }, status: { in: ['OPEN', 'ASSIGNED'] } },
        data: { status: 'CANCELLED', cancelledAt: now, cancelReason: 'Account deleted' },
      });
      await db.jobRequest.updateMany({
        where: { jobId: { in: ownJobIds }, status: 'PENDING' },
        data: { status: 'AUTO_REJECTED', decidedAt: now },
      });
      await db.jobPayment.updateMany({ where: { jobId: { in: ownJobIds }, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      await db.jobImage.updateMany({ where: { jobId: { in: ownJobIds }, isActive: true }, data: { isActive: false } });
      await db.jobLocation.updateMany({ where: { jobId: { in: ownJobIds }, isActive: true }, data: { isActive: false } });
    }

    // 2. Jobs assigned to the user as a provider go back to OPEN.
    const assigned = await db.job.findMany({
      where: { assignedProviderId: userId, status: 'ASSIGNED' },
      select: { id: true, title: true, ownerId: true },
    });
    for (const j of assigned) affected.push({ userId: j.ownerId, jobId: j.id, jobTitle: j.title, reason: 'PROVIDER_LEFT' });
    if (assigned.length) {
      // Close the old room (kept for records) so a new provider's room can be opened on the reopened job.
      await db.chatRoom.updateMany({ where: { jobId: { in: assigned.map((j) => j.id) } }, data: { status: 'CLOSED', closedAt: now, closedById: userId } });
      // The departed provider's unpaid amount no longer applies; a new provider records their own.
      await db.jobPayment.updateMany({ where: { jobId: { in: assigned.map((j) => j.id) }, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      await db.job.updateMany({
        where: { id: { in: assigned.map((j) => j.id) } },
        // A fresh expiry window, or a long-assigned job would expire on the next sweep.
        data: { status: 'OPEN', assignedProviderId: null, assignedAt: null, expiresAt: new Date(now.getTime() + this.config.JOB_EXPIRY_DAYS * 86_400_000), expiryWarnedAt: null },
      });
    }

    // 3. The user's own requests.
    await db.jobRequest.updateMany({
      where: { providerId: userId, status: { in: ['PENDING', 'APPROVED'] } },
      data: { status: 'WITHDRAWN', decidedAt: now },
    });

    // 4. Close any open chats.
    await db.chatRoom.updateMany({
      where: { status: 'OPEN', OR: [{ ownerId: userId }, { providerId: userId }] },
      data: { status: 'CLOSED', closedAt: now, closedById: userId },
    });

    // 5. Provider data, including ID documents.
    const docs = await db.applicationDocument.findMany({
      where: { application: { userId }, purgedAt: null },
      select: { storageKey: true },
    });
    objectKeys.push(...docs.map((d) => d.storageKey));
    // Soft delete only: rows are kept with isActive = false.
    const off = { isActive: false };
    const ofApp = { application: { userId }, isActive: true };
    await db.providerCategory.updateMany({ where: { providerId: userId, isActive: true }, data: off });
    await db.providerProfile.updateMany({ where: { userId, isActive: true }, data: off });
    await db.providerApplicationCategory.updateMany({ where: ofApp, data: off });
    await db.providerLicence.updateMany({ where: ofApp, data: off });
    await db.applicationDocument.updateMany({ where: ofApp, data: off });
    await db.providerApplication.updateMany({ where: { userId, isActive: true }, data: off });

    // 6. Account-scoped data.
    await db.userSession.updateMany({ where: { userId, isActive: true }, data: { ...off, revokedAt: now } });
    await db.deviceToken.updateMany({ where: { userId, isActive: true }, data: off });
    await db.notification.updateMany({ where: { userId, isActive: true }, data: off });
    await db.userBlock.updateMany({ where: { isActive: true, OR: [{ blockerId: userId }, { blockedId: userId }] }, data: off });

    // 7. Anonymise the user row.
    await db.user.update({
      where: { id: userId },
      data: {
        status: 'DELETED',
        deletedAt: now,
        isActive: false,
        googleSub: null,
        email: null,
        name: 'Deleted user',
        photoKey: null,
        phone: null,
        suburb: null,
        state: null,
        postcode: null,
        suspendedReason: null,
      },
    });
    await this.prisma.afterCommit(() => this.cache.del(CacheKeys.userAccess(userId), CacheKeys.unreadNotifications(userId)));

    return { objectKeys, affected };
  }
}
