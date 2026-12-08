import { Module } from '@nestjs/common';
import { AdminsCoreModule } from '../admins/admins.module';
import { AuthModule } from '../auth/auth.module';
import { JobsModule } from '../jobs/jobs.module';
import { PaymentsModule } from '../payments/payments.module';
import { AdminReadModel } from './application/admin-read-model.port';
import { AdminAccountUseCases, AdminModerationUseCases, SecurityIncidentUseCases } from './application/admin.use-cases';
import { PrismaAdminReadModel } from './infrastructure/prisma-admin-read-model';
import { AdminAccountsController, AdminController, AdminIncidentsController } from './presentation/admin.controller';

@Module({
  imports: [AuthModule, AdminsCoreModule, JobsModule, PaymentsModule],
  controllers: [AdminController, AdminAccountsController, AdminIncidentsController],
  providers: [
    AdminModerationUseCases,
    AdminAccountUseCases,
    SecurityIncidentUseCases,
    { provide: AdminReadModel, useClass: PrismaAdminReadModel },
  ],
})
export class AdminModule {}
