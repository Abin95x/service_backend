import { Module } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module';
import { PaymentsModule } from '../payments/payments.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { JobExpiryTasks } from './application/job-expiry.tasks';
import { JobRequestUseCases } from './application/job-request.use-cases';
import { JobUseCases } from './application/job.use-cases';
import { JobRepository, JobRequestRepository } from './domain/job';
import { PrismaJobRepository, PrismaJobRequestRepository } from './infrastructure/prisma-job.repositories';
import { JobPresenter } from './presentation/job.presenter';
import { JobsController } from './presentation/jobs.controller';

@Module({
  imports: [ChatModule, PaymentsModule, ReviewsModule],
  controllers: [JobsController],
  providers: [
    JobUseCases,
    JobRequestUseCases,
    JobExpiryTasks,
    JobPresenter,
    { provide: JobRepository, useClass: PrismaJobRepository },
    { provide: JobRequestRepository, useClass: PrismaJobRequestRepository },
  ],
  exports: [JobUseCases, JobPresenter, JobRepository],
})
export class JobsModule {}
