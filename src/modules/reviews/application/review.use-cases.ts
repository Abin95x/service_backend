import { Inject, Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import { APP_CONFIG, type AppConfig } from '../../../shared/config/app-config';
import { Errors } from '../../../shared/domain/errors';
import { AuditLog } from '../../audit/application/audit-log.port';
import { NotificationService } from '../../notifications/application/notification.service';
import { ReviewAdminFilter, ReviewRepository, ReviewRules } from '../domain/review';

@Injectable()
export class ReviewUseCases {
  constructor(
    private readonly reviews: ReviewRepository,
    private readonly notifications: NotificationService,
    private readonly audit: AuditLog,
    private readonly uow: UnitOfWork,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The job owner rates the assigned provider (1–5, optional comment) after completion. */
  async create(userId: string, jobId: string, input: { rating: number; comment: string | null }) {
    const { job, review } = await this.uow.run(async () => {
      const job = await this.reviews.jobForReview(jobId);
      if (!job) throw Errors.notFound('Job');
      const existing = await this.reviews.findByJob(jobId);
      ReviewRules.assertCanReview(job, userId, !!existing, this.config.REVIEW_WINDOW_DAYS);
      try {
        const review = await this.reviews.create({ jobId, reviewerId: userId, providerId: job.assignedProviderId!, ...input });
        return { job, review };
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') throw Errors.conflict('ALREADY_REVIEWED', 'You have already reviewed this job');
        throw err;
      }
    });
    await this.notifications.notify({
      userId: review.providerId,
      type: 'REVIEW_RECEIVED',
      title: 'New review',
      body: `You received a ${review.rating}-star review for "${job.title}".`,
      data: { jobId, reviewId: review.id },
    });
    return review;
  }

  /** The owner's review of this job and whether they can still leave one. Null for anyone else. */
  async forJobOwner(userId: string, jobId: string) {
    const job = await this.reviews.jobForReview(jobId);
    if (!job || job.ownerId !== userId) return null;
    const review = await this.reviews.findByJob(jobId);
    return { review, canReview: ReviewRules.canReview(job, userId, !!review, this.config.REVIEW_WINDOW_DAYS) };
  }

  async listForProvider(providerId: string, cursor: string | undefined, limit: number) {
    const [summary, items] = await Promise.all([this.reviews.providerRating(providerId), this.reviews.listForProvider(providerId, cursor, limit)]);
    return { summary, items };
  }

  providerRating(providerId: string) {
    return this.reviews.providerRating(providerId);
  }

  adminList(f: ReviewAdminFilter, skip: number, take: number) {
    return this.reviews.adminList(f, skip, take);
  }

  hide(adminId: string, id: string, reason: string, meta: { ip?: string; userAgent?: string }) {
    return this.setHidden(adminId, id, reason, meta);
  }

  unhide(adminId: string, id: string, meta: { ip?: string; userAgent?: string }) {
    return this.setHidden(adminId, id, null, meta);
  }

  /** Hide (reason given) or unhide. Idempotent: repeating it changes nothing and logs nothing. */
  private setHidden(adminId: string, id: string, reason: string | null, meta: { ip?: string; userAgent?: string }) {
    return this.uow.run(async () => {
      const before = await this.reviews.findById(id);
      if (!before) throw Errors.notFound('Review');
      const changed = reason !== null ? await this.reviews.hideIf(id, adminId, reason) : await this.reviews.unhideIf(id);
      if (changed) {
        await this.audit.record({
          adminId,
          action: reason !== null ? 'review.hide' : 'review.unhide',
          entityType: 'ProviderReview',
          entityId: id,
          before: { hidden: before.hiddenAt !== null },
          after: { hidden: reason !== null, reason },
          ipAddress: meta.ip,
          userAgent: meta.userAgent,
        });
      }
      return (await this.reviews.findById(id))!;
    });
  }
}
