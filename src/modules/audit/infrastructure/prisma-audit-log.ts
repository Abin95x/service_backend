import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { AuditEntry, AuditLog } from '../application/audit-log.port';

const json = (v: unknown) => (v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue));

@Injectable()
export class PrismaAuditLog extends AuditLog {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async record(e: AuditEntry) {
    await this.prisma.db.adminAuditLog.create({
      data: {
        adminId: e.adminId,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId,
        before: json(e.before),
        after: json(e.after),
        ipAddress: e.ipAddress,
        userAgent: e.userAgent,
      },
    });
  }
}
