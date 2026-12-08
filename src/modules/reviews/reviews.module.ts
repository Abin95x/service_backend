import { Module } from '@nestjs/common';
import { ReviewUseCases } from './application/review.use-cases';
import { ReviewRepository } from './domain/review';
import { PrismaReviewRepository } from './infrastructure/prisma-review.repository';
import { AdminReviewsController, ReviewsController } from './presentation/reviews.controller';

/** Self-contained (reads the job itself) so JobsModule can import it without a cycle. */
@Module({
  controllers: [ReviewsController, AdminReviewsController],
  providers: [ReviewUseCases, { provide: ReviewRepository, useClass: PrismaReviewRepository }],
  exports: [ReviewUseCases],
})
export class ReviewsModule {}
