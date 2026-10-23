import { Module } from '@nestjs/common';
import { AdminRepository } from './domain/admin';
import { PrismaAdminRepository } from './infrastructure/prisma-admin.repository';

@Module({
  providers: [{ provide: AdminRepository, useClass: PrismaAdminRepository }],
  exports: [AdminRepository],
})
export class AdminsCoreModule {}
