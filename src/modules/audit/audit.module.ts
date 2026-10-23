import { Global, Module } from '@nestjs/common';
import { AuditLog } from './application/audit-log.port';
import { PrismaAuditLog } from './infrastructure/prisma-audit-log';

@Global()
@Module({
  providers: [{ provide: AuditLog, useClass: PrismaAuditLog }],
  exports: [AuditLog],
})
export class AuditModule {}
