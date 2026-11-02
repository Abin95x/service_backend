import { Injectable } from '@nestjs/common';
import { CacheKeys } from '../../../shared/infrastructure/cache/cache-keys';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { Admin, AdminRepository, MAX_FAILED_LOGINS } from '../domain/admin';

const select = {
  id: true,
  email: true,
  name: true,
  role: true,
  isActive: true,
  failedLoginCount: true,
  lockedUntil: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

@Injectable()
export class PrismaAdminRepository extends AdminRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {
    super();
  }

  findById(id: string) {
    return this.prisma.db.admin.findUnique({ where: { id }, select });
  }

  findByEmailWithHash(email: string) {
    return this.prisma.db.admin.findUnique({
      where: { email: email.toLowerCase() },
      select: { ...select, passwordHash: true },
    });
  }

  list() {
    return this.prisma.db.admin.findMany({ select, orderBy: { createdAt: 'asc' } });
  }

  create(input: { email: string; name: string; role: Admin['role']; passwordHash: string }) {
    return this.prisma.db.admin.create({ data: { ...input, email: input.email.toLowerCase() }, select });
  }

  async update(id: string, data: Partial<Pick<Admin, 'name' | 'role' | 'isActive'>> & { passwordHash?: string }) {
    const admin = await this.prisma.db.admin.update({ where: { id }, data, select });
    await this.prisma.afterCommit(() => this.cache.del(CacheKeys.adminAccess(id)));
    return admin;
  }

  async recordFailedLogin(id: string, lockUntil: Date | null) {
    const a = await this.prisma.db.admin.update({
      where: { id },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    if (lockUntil && a.failedLoginCount >= MAX_FAILED_LOGINS) {
      await this.prisma.db.admin.update({ where: { id }, data: { lockedUntil: lockUntil, failedLoginCount: 0 } });
    }
    return a.failedLoginCount;
  }

  async recordSuccessfulLogin(id: string, newHash?: string) {
    await this.prisma.db.admin.update({
      where: { id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date(), ...(newHash ? { passwordHash: newHash } : {}) },
    });
  }
}
