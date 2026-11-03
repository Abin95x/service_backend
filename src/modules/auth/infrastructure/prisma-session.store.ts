import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { Realm, SessionStore, StoredSession } from '../application/auth.ports';

@Injectable()
export class PrismaSessionStore extends SessionStore {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async create(
    realm: Realm,
    i: { subjectId: string; tokenHash: string; familyId: string; expiresAt: Date; userAgent?: string; ipAddress?: string },
  ) {
    const common = { tokenHash: i.tokenHash, familyId: i.familyId, expiresAt: i.expiresAt, userAgent: i.userAgent, ipAddress: i.ipAddress };
    if (realm === 'user') await this.prisma.db.userSession.create({ data: { ...common, userId: i.subjectId } });
    else await this.prisma.db.adminSession.create({ data: { ...common, adminId: i.subjectId } });
  }

  async findByHash(realm: Realm, tokenHash: string): Promise<StoredSession | null> {
    if (realm === 'user') {
      const s = await this.prisma.db.userSession.findUnique({ where: { tokenHash, isActive: true } });
      return s && { id: s.id, subjectId: s.userId, familyId: s.familyId, expiresAt: s.expiresAt, revokedAt: s.revokedAt };
    }
    const s = await this.prisma.db.adminSession.findUnique({ where: { tokenHash, isActive: true } });
    return s && { id: s.id, subjectId: s.adminId, familyId: s.familyId, expiresAt: s.expiresAt, revokedAt: s.revokedAt };
  }

  async revokeIfActive(realm: Realm, id: string) {
    const args = { where: { id, revokedAt: null }, data: { revokedAt: new Date(), lastUsedAt: new Date() } };
    const res = realm === 'user' ? await this.prisma.db.userSession.updateMany(args) : await this.prisma.db.adminSession.updateMany(args);
    return res.count === 1;
  }

  async revokeFamily(realm: Realm, familyId: string) {
    const args = { where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } };
    if (realm === 'user') await this.prisma.db.userSession.updateMany(args);
    else await this.prisma.db.adminSession.updateMany(args);
  }

  async revokeAllForSubject(realm: Realm, subjectId: string) {
    const data = { revokedAt: new Date() };
    if (realm === 'user') await this.prisma.db.userSession.updateMany({ where: { userId: subjectId, revokedAt: null }, data });
    else await this.prisma.db.adminSession.updateMany({ where: { adminId: subjectId, revokedAt: null }, data });
  }

  /** Soft-deletes expired sessions (rows are kept). */
  async deleteExpired(before: Date) {
    const where = { expiresAt: { lt: before }, isActive: true };
    const data = { isActive: false };
    const [a, b] = await Promise.all([
      this.prisma.db.userSession.updateMany({ where, data }),
      this.prisma.db.adminSession.updateMany({ where, data }),
    ]);
    return a.count + b.count;
  }
}
