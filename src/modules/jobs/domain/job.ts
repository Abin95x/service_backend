import type { AustralianState, JobRequestStatus, JobStatus } from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';
import type { RatingSummary } from '../../reviews/domain/review';

export interface JobLocation {
  streetLine1: string;
  streetLine2: string | null;
  suburb: string;
  state: string;
  postcode: string;
  lat: number;
  lng: number;
  placeId: string | null;
  accessNotes: string | null;
}

export interface PersonSummary {
  id: string;
  name: string;
  photoKey: string | null;
}

export interface Job {
  id: string;
  ownerId: string;
  categoryId: string;
  title: string;
  description: string;
  status: JobStatus;
  budgetCents: number | null;
  budgetIncludesGst: boolean;
  suburb: string;
  state: string;
  postcode: string;
  approxLat: number;
  approxLng: number;
  assignedProviderId: string | null;
  assignedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  expiresAt: Date;
  expiryWarnedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface JobDetail extends Job {
  category: { id: string; name: string; slug: string };
  owner: PersonSummary;
  assignedProvider: PersonSummary | null;
  images: Array<{ id: string; storageKey: string; width: number | null; height: number | null; sortOrder: number }>;
  location: JobLocation | null;
  requestCount: number;
}

export type JobSummary = Omit<JobDetail, 'location' | 'assignedProvider'>;

// ---------------------------------------------------------------------------
// Rules (status machine: OPEN → ASSIGNED → COMPLETED / CANCELLED; OPEN → EXPIRED → OPEN)
// ---------------------------------------------------------------------------

export const MAX_JOB_IMAGES = 10;

export const JobRules = {
  /** Exact address: owner always; assigned provider once assigned. */
  canSeeExactLocation(job: Pick<Job, 'ownerId' | 'assignedProviderId' | 'status'>, viewerId: string) {
    if (job.ownerId === viewerId) return true;
    return job.assignedProviderId === viewerId && (job.status === 'ASSIGNED' || job.status === 'COMPLETED');
  },

  assertOwner(job: Pick<Job, 'ownerId'>, userId: string) {
    if (job.ownerId !== userId) throw Errors.forbidden('NOT_JOB_OWNER', 'Only the person who posted this job can do this');
  },

  assertEditable(job: Pick<Job, 'ownerId' | 'status'>, userId: string) {
    JobRules.assertOwner(job, userId);
    if (job.status !== 'OPEN') throw Errors.conflict('JOB_NOT_OPEN', 'Only open jobs can be edited');
  },

  assertCancellable(job: Pick<Job, 'ownerId' | 'status'>, userId: string) {
    JobRules.assertOwner(job, userId);
    if (job.status !== 'OPEN' && job.status !== 'ASSIGNED') {
      throw Errors.conflict('JOB_NOT_CANCELLABLE', `A ${job.status.toLowerCase()} job cannot be cancelled`);
    }
  },

  assertCompletable(job: Pick<Job, 'ownerId' | 'assignedProviderId' | 'status'>, userId: string) {
    if (job.ownerId !== userId && job.assignedProviderId !== userId) throw Errors.forbidden();
    if (job.status !== 'ASSIGNED') throw Errors.conflict('JOB_NOT_ASSIGNED', 'Only assigned jobs can be marked completed');
  },

  /** `expiresAt` is checked too, so a job past expiry is closed even before the hourly sweep marks it EXPIRED. */
  assertRequestable(job: Pick<Job, 'ownerId' | 'status' | 'expiresAt'>, providerId: string, now = new Date()) {
    if (job.ownerId === providerId) throw Errors.validation('OWN_JOB', 'You cannot request your own job');
    if (job.status !== 'OPEN' || job.expiresAt <= now) throw Errors.conflict('JOB_NOT_OPEN', 'This job is no longer taking requests');
  },

  assertReopenable(job: Pick<Job, 'ownerId' | 'status'>, userId: string) {
    JobRules.assertOwner(job, userId);
    if (job.status !== 'EXPIRED') throw Errors.conflict('JOB_NOT_EXPIRED', 'Only expired jobs can be reopened');
  },

  /** A provider can send a new request after withdrawing, or after an auto-rejection (e.g. the job expired and was reopened). */
  canReRequest(status: JobRequestStatus) {
    return status === 'WITHDRAWN' || status === 'AUTO_REJECTED';
  },

  expiryFrom(from: Date, days: number) {
    return new Date(from.getTime() + days * 86_400_000);
  },
};

// ---------------------------------------------------------------------------
// Repositories
// ---------------------------------------------------------------------------

export interface NewJob {
  ownerId: string;
  categoryId: string;
  title: string;
  description: string;
  budgetCents: number | null;
  budgetIncludesGst: boolean;
  suburb: string;
  state: string;
  postcode: string;
  approxLat: number;
  approxLng: number;
  expiresAt: Date;
  location: JobLocation;
}

export type JobUpdate = Partial<Omit<NewJob, 'ownerId' | 'location' | 'expiresAt'>> & { location?: JobLocation };

export type JobTransitionData = Partial<
  Pick<Job, 'status' | 'assignedProviderId' | 'assignedAt' | 'completedAt' | 'cancelledAt' | 'cancelReason' | 'expiresAt' | 'expiryWarnedAt'>
>;

export type JobRef = Pick<Job, 'id' | 'ownerId' | 'title'>;

/** Counts for the owner's dashboard. */
export interface OwnerJobStats {
  total: number;
  byStatus: Record<JobStatus, number>;
  /** Pending requests across all of the owner's jobs. */
  pendingRequests: number;
}

export interface BrowseFilter {
  viewerId: string;
  status: JobStatus;
  categoryId?: string;
  state?: string;
  suburb?: string;
  postcode?: string;
  q?: string;
  /** Radius search around the provider's position, measured to the job's public approximate point. */
  near?: { lat: number; lng: number; radiusKm: number };
  excludeOwnerIds: string[];
}

export abstract class JobRepository {
  abstract create(input: NewJob): Promise<JobDetail>;
  abstract findById(id: string): Promise<JobDetail | null>;
  abstract browse(filter: BrowseFilter, cursor: string | undefined, limit: number): Promise<JobSummary[]>;
  abstract listByOwner(ownerId: string, status: JobStatus | undefined, cursor: string | undefined, limit: number): Promise<JobSummary[]>;
  abstract listAssignedTo(providerId: string, status: JobStatus | undefined, cursor: string | undefined, limit: number): Promise<JobSummary[]>;
  abstract ownerStats(ownerId: string): Promise<OwnerJobStats>;
  abstract update(id: string, input: JobUpdate): Promise<JobDetail>;
  /** Conditional status change. Returns false if the job was not in one of `from`. */
  abstract transition(id: string, from: JobStatus[], data: JobTransitionData): Promise<boolean>;
  /** OPEN jobs expiring after `now` and at or before `before` whose owner hasn't been warned yet. */
  abstract findToWarn(now: Date, before: Date, limit: number): Promise<JobRef[]>;
  /** Sets expiryWarnedAt if still unset. Returns false if another run got there first. */
  abstract markWarned(id: string): Promise<boolean>;
  /** OPEN jobs whose expiresAt is at or before `now`. */
  abstract findExpired(now: Date, limit: number): Promise<JobRef[]>;
  abstract addImages(jobId: string, images: Array<{ storageKey: string; width?: number; height?: number }>): Promise<void>;
  abstract countImages(jobId: string): Promise<number>;
  abstract findImage(jobId: string, imageId: string): Promise<{ id: string; storageKey: string } | null>;
  abstract deleteImage(imageId: string): Promise<void>;
}

export interface JobRequest {
  id: string;
  jobId: string;
  providerId: string;
  status: JobRequestStatus;
  message: string | null;
  decidedAt: Date | null;
  createdAt: Date;
}

export interface JobRequestWithProvider extends JobRequest {
  provider: PersonSummary & {
    bio: string | null;
    categories: string[];
    completedJobs: number;
    memberSince: Date;
    rating: RatingSummary;
  };
}

export abstract class JobRequestRepository {
  abstract findById(id: string): Promise<JobRequest | null>;
  abstract findByJobAndProvider(jobId: string, providerId: string): Promise<JobRequest | null>;
  abstract create(input: { jobId: string; providerId: string; message: string | null }): Promise<JobRequest>;
  abstract reopen(id: string, message: string | null): Promise<JobRequest>;
  abstract listForJob(jobId: string): Promise<JobRequestWithProvider[]>;
  abstract listForProvider(providerId: string, cursor: string | undefined, limit: number): Promise<Array<JobRequest & { job: JobSummary }>>;
  abstract setStatusIf(id: string, from: JobRequestStatus, to: JobRequestStatus): Promise<boolean>;
  /** Auto-rejects every PENDING request on the job. Returns the affected provider ids. */
  abstract autoRejectPending(jobId: string): Promise<string[]>;
}
