import type { JobStatus } from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';

/** The job owner's rating of the assigned provider, one per completed job. */
export interface ProviderReview {
  id: string;
  jobId: string;
  reviewerId: string | null;
  providerId: string;
  rating: number;
  comment: string | null;
  hiddenAt: Date | null;
  hiddenReason: string | null;
  createdAt: Date;
}

export interface ReviewWithContext extends ProviderReview {
  reviewer: { id: string; name: string; photoKey: string | null } | null;
  jobTitle: string;
}

export interface ReviewableJob {
  id: string;
  title: string;
  ownerId: string;
  assignedProviderId: string | null;
  status: JobStatus;
  completedAt: Date | null;
}

export interface RatingSummary {
  average: number | null;
  count: number;
}

/** Average to one decimal place; null when there are no (visible) reviews. */
export function ratingSummary(sum: number, count: number): RatingSummary {
  return { average: count > 0 ? Math.round((sum / count) * 10) / 10 : null, count };
}

type ReviewCheckJob = Pick<ReviewableJob, 'ownerId' | 'assignedProviderId' | 'status' | 'completedAt'>;

function assertCanReview(job: ReviewCheckJob, userId: string, alreadyReviewed: boolean, windowDays: number, now = new Date()): void {
  if (job.ownerId !== userId) throw Errors.forbidden('NOT_JOB_OWNER', 'Only the person who posted this job can review it');
  if (job.status !== 'COMPLETED' || !job.assignedProviderId || !job.completedAt) {
    throw Errors.conflict('JOB_NOT_COMPLETED', 'You can review the provider once the job is completed');
  }
  if (alreadyReviewed) throw Errors.conflict('ALREADY_REVIEWED', 'You have already reviewed this job');
  if (now.getTime() > job.completedAt.getTime() + windowDays * 86_400_000) {
    throw Errors.conflict('REVIEW_WINDOW_CLOSED', `Reviews can be left up to ${windowDays} days after completion`);
  }
}

export const ReviewRules = {
  assertCanReview,

  canReview(job: ReviewCheckJob, userId: string, alreadyReviewed: boolean, windowDays: number, now = new Date()): boolean {
    try {
      assertCanReview(job, userId, alreadyReviewed, windowDays, now);
      return true;
    } catch {
      return false;
    }
  },
};

export interface ReviewAdminFilter {
  providerId?: string;
  rating?: number;
  hidden?: boolean;
}

export abstract class ReviewRepository {
  abstract jobForReview(jobId: string): Promise<ReviewableJob | null>;
  abstract findByJob(jobId: string): Promise<ProviderReview | null>;
  abstract findById(id: string): Promise<ProviderReview | null>;
  /** Creates the review and adds it to the provider's rating counters. Fails with P2002 on a second review. */
  abstract create(input: { jobId: string; reviewerId: string; providerId: string; rating: number; comment: string | null }): Promise<ProviderReview>;
  /** Visible reviews, newest first (cursor = last id). */
  abstract listForProvider(providerId: string, cursor: string | undefined, limit: number): Promise<ReviewWithContext[]>;
  abstract providerRating(providerId: string): Promise<RatingSummary>;
  abstract adminList(f: ReviewAdminFilter, skip: number, take: number): Promise<[ReviewWithContext[], number]>;
  /** Hides a visible review and removes it from the counters. False if it was already hidden. */
  abstract hideIf(id: string, adminId: string, reason: string): Promise<boolean>;
  /** Unhides a hidden review and adds it back. False if it was visible. */
  abstract unhideIf(id: string): Promise<boolean>;
}
