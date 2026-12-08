import { Inject, Injectable, Logger } from '@nestjs/common';
import { RealtimePublisher } from '../../../shared/application/realtime.port';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import { APP_CONFIG, type AppConfig } from '../../../shared/config/app-config';
import type { AustralianState, JobStatus } from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';
import { approximateLocation } from '../../../shared/domain/value-objects';
import { CategoryRepository } from '../../categories/domain/category';
import { ChatRepository } from '../../chat/domain/chat';
import { NotificationService } from '../../notifications/application/notification.service';
import { PaymentUseCases } from '../../payments/application/payment.use-cases';
import { BlockRepository } from '../../safety/domain/safety';
import { ObjectStorage } from '../../storage/application/object-storage.port';
import { StorageKeys } from '../../storage/application/storage-keys';
import { UploadedFile, UploadProcessor } from '../../storage/application/upload-processor';
import { JobDetail, JobLocation, JobRepository, JobRequestRepository, JobRules, MAX_JOB_IMAGES } from '../domain/job';

export interface JobInput {
  title: string;
  description: string;
  categoryId: string;
  budgetCents: number | null;
  budgetIncludesGst: boolean;
  location: JobLocation;
}

export interface BrowseInput {
  status: JobStatus;
  categoryId?: string;
  state?: string;
  suburb?: string;
  postcode?: string;
  q?: string;
  near?: { lat: number; lng: number; radiusKm: number };
  cursor?: string;
  limit: number;
}

@Injectable()
export class JobUseCases {
  private readonly logger = new Logger(JobUseCases.name);

  constructor(
    private readonly jobs: JobRepository,
    private readonly requests: JobRequestRepository,
    private readonly categories: CategoryRepository,
    private readonly chats: ChatRepository,
    private readonly blocks: BlockRepository,
    private readonly storage: ObjectStorage,
    private readonly uploads: UploadProcessor,
    private readonly notifications: NotificationService,
    private readonly realtime: RealtimePublisher,
    private readonly uow: UnitOfWork,
    private readonly payments: PaymentUseCases,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async assertCategory(categoryId: string) {
    const c = await this.categories.findById(categoryId);
    if (!c || !c.isActive) throw Errors.validation('INVALID_CATEGORY', 'Choose an available category');
  }

  async create(ownerId: string, input: JobInput) {
    await this.assertCategory(input.categoryId);
    // Seed the public offset with a random value so it can't be reversed from the address.
    const approx = approximateLocation(input.location.lat, input.location.lng, `${ownerId}:${Date.now()}:${Math.random()}`);
    return this.jobs.create({
      ownerId,
      categoryId: input.categoryId,
      title: input.title,
      description: input.description,
      budgetCents: input.budgetCents,
      budgetIncludesGst: input.budgetIncludesGst,
      suburb: input.location.suburb,
      state: input.location.state,
      postcode: input.location.postcode,
      approxLat: approx.lat,
      approxLng: approx.lng,
      expiresAt: JobRules.expiryFrom(new Date(), this.config.JOB_EXPIRY_DAYS),
      location: input.location,
    });
  }

  async get(jobId: string) {
    const job = await this.jobs.findById(jobId);
    if (!job) throw Errors.notFound('Job');
    return job;
  }

  /** Job as seen by `viewerId`: exact address only when allowed. Blocked users see 404. */
  /** Owners see their own jobs; other jobs are visible to verified providers, or to anyone who already requested them. */
  async view(jobId: string, viewerId: string, viewerIsProvider: boolean) {
    const job = await this.get(jobId);
    const isOwner = job.ownerId === viewerId;
    if (!isOwner && (await this.blocks.isBlockedEitherWay(job.ownerId, viewerId))) throw Errors.notFound('Job');
    const myRequest = isOwner ? null : await this.requests.findByJobAndProvider(jobId, viewerId);
    if (!isOwner && !viewerIsProvider && !myRequest) throw Errors.notFound('Job');
    const canSeeLocation = JobRules.canSeeExactLocation(job, viewerId);
    return { ...job, location: canSeeLocation ? job.location : null, myRequest };
  }

  async browse(viewerId: string, input: BrowseInput) {
    const excludeOwnerIds = await this.blocks.relatedBlockIds(viewerId);
    return this.jobs.browse({ ...input, viewerId, excludeOwnerIds }, input.cursor, input.limit);
  }

  listMine(ownerId: string, status: JobStatus | undefined, cursor: string | undefined, limit: number) {
    return this.jobs.listByOwner(ownerId, status, cursor, limit);
  }

  ownerStats(ownerId: string) {
    return this.jobs.ownerStats(ownerId);
  }

  listAssigned(providerId: string, status: JobStatus | undefined, cursor: string | undefined, limit: number) {
    return this.jobs.listAssignedTo(providerId, status, cursor, limit);
  }

  async update(userId: string, jobId: string, input: Partial<JobInput>) {
    const job = await this.get(jobId);
    JobRules.assertEditable(job, userId);
    if (input.categoryId) await this.assertCategory(input.categoryId);
    const { location, ...rest } = input;
    const publicLocation = location
      ? (() => {
          const approx = approximateLocation(location.lat, location.lng, `${jobId}:${Date.now()}:${Math.random()}`);
          return { suburb: location.suburb, state: location.state, postcode: location.postcode, approxLat: approx.lat, approxLng: approx.lng };
        })()
      : {};
    return this.jobs.update(jobId, { ...rest, ...publicLocation, location });
  }

  async addImages(userId: string, jobId: string, files: UploadedFile[]) {
    const job = await this.get(jobId);
    JobRules.assertEditable(job, userId);
    const existing = await this.jobs.countImages(jobId);
    if (existing + files.length > MAX_JOB_IMAGES) {
      throw Errors.validation('TOO_MANY_IMAGES', `A job can have up to ${MAX_JOB_IMAGES} images`);
    }
    const uploaded: Array<{ storageKey: string; width?: number; height?: number }> = [];
    try {
      for (const f of files) {
        const p = await this.uploads.image(f); // strips EXIF/GPS
        const key = StorageKeys.jobImage(jobId);
        await this.storage.put({ key, body: p.body, contentType: p.contentType });
        uploaded.push({ storageKey: key, width: p.width, height: p.height });
      }
      await this.jobs.addImages(jobId, uploaded);
    } catch (err) {
      await Promise.allSettled(uploaded.map((u) => this.storage.delete(u.storageKey)));
      throw err;
    }
    return this.get(jobId);
  }

  async removeImage(userId: string, jobId: string, imageId: string) {
    const job = await this.get(jobId);
    JobRules.assertEditable(job, userId);
    const image = await this.jobs.findImage(jobId, imageId);
    if (!image) throw Errors.notFound('Image');
    await this.jobs.deleteImage(image.id);
    await this.storage.delete(image.storageKey).catch((e) => this.logger.error(`Failed to delete ${image.storageKey}: ${e}`));
    return this.get(jobId);
  }

  async cancel(userId: string, jobId: string, reason: string | null) {
    return this.doCancel(jobId, reason, (job) => JobRules.assertCancellable(job, userId), 'by the poster');
  }

  /** Admin moderation: cancel any OPEN or ASSIGNED job. */
  adminCancel(jobId: string, reason: string) {
    return this.doCancel(jobId, reason, () => undefined, 'by our team');
  }

  private async doCancel(jobId: string, reason: string | null, authorise: (job: JobDetail) => void, by: string) {
    const { job, rejected, room, systemMessage } = await this.uow.run(async () => {
      const job = await this.get(jobId);
      authorise(job);
      const ok = await this.jobs.transition(jobId, ['OPEN', 'ASSIGNED'], {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelReason: reason,
      });
      if (!ok) throw Errors.conflict('JOB_NOT_CANCELLABLE', 'This job can no longer be cancelled');
      const rejected = await this.requests.autoRejectPending(jobId);
      await this.payments.cancelPendingForJob(jobId); // a PAID payment is kept
      const room = await this.chats.findRoomByJob(jobId);
      let systemMessage = null;
      if (room && (await this.chats.closeIfOpen(room.id, null))) {
        systemMessage = await this.chats.createMessage(sys(room.id, 'The job was cancelled. This chat is now closed.'));
      }
      return { job, rejected, room, systemMessage };
    });

    if (room && systemMessage) this.emitRoom(room, 'room:closed', { roomId: room.id, message: systemMessage });
    const body = `"${job.title}" was cancelled ${by}.`;
    const recipients = [...rejected, ...(job.assignedProviderId ? [job.assignedProviderId] : [])];
    if (by === 'by our team') recipients.push(job.ownerId);
    await this.notifications.notifyMany(
      recipients.map((userId) => ({ userId, type: 'JOB_CANCELLED' as const, title: 'Job cancelled', body, data: { jobId } })),
    );
    return this.get(jobId);
  }

  /** Owner puts an expired job back on the board for another JOB_EXPIRY_DAYS. */
  async reopen(userId: string, jobId: string) {
    const job = await this.get(jobId);
    JobRules.assertReopenable(job, userId);
    const ok = await this.jobs.transition(jobId, ['EXPIRED'], {
      status: 'OPEN',
      expiresAt: JobRules.expiryFrom(new Date(), this.config.JOB_EXPIRY_DAYS),
      expiryWarnedAt: null,
    });
    if (!ok) throw Errors.conflict('JOB_NOT_EXPIRED', 'Only expired jobs can be reopened');
    return this.get(jobId);
  }

  /** Expiry sweep: warns owners whose OPEN jobs expire within JOB_EXPIRY_WARNING_DAYS. Returns how many were warned. */
  async warnExpiring(batch = 100) {
    const now = new Date();
    const before = JobRules.expiryFrom(now, this.config.JOB_EXPIRY_WARNING_DAYS);
    let warned = 0;
    for (;;) {
      const jobs = await this.jobs.findToWarn(now, before, batch);
      for (const job of jobs) {
        if (!(await this.jobs.markWarned(job.id))) continue;
        warned++;
        await this.notifications.notify({
          userId: job.ownerId,
          type: 'JOB_EXPIRING_SOON',
          title: 'Job expiring soon',
          body: `"${job.title}" will expire soon. Reopen it after it expires if you still need someone.`,
          data: { jobId: job.id },
        });
      }
      if (jobs.length < batch) return warned;
    }
  }

  /** Expiry sweep: marks OPEN jobs past expiresAt as EXPIRED. Returns how many expired. */
  async expireDue(batch = 100) {
    let expired = 0;
    for (;;) {
      const jobs = await this.jobs.findExpired(new Date(), batch);
      for (const job of jobs) if (await this.expire(job)) expired++;
      if (jobs.length < batch) return expired;
    }
  }

  private async expire(job: { id: string; ownerId: string; title: string }) {
    const rejected = await this.uow.run(async () => {
      const ok = await this.jobs.transition(job.id, ['OPEN'], { status: 'EXPIRED' });
      return ok ? this.requests.autoRejectPending(job.id) : null;
    });
    if (rejected === null) return false;
    await this.notifications.notifyMany([
      {
        userId: job.ownerId,
        type: 'JOB_EXPIRED' as const,
        title: 'Job expired',
        body: `"${job.title}" expired with nobody assigned. You can reopen it from your jobs.`,
        data: { jobId: job.id },
      },
      ...rejected.map((userId) => ({
        userId,
        type: 'JOB_EXPIRED' as const,
        title: 'Job expired',
        body: `"${job.title}" expired before the poster chose a provider.`,
        data: { jobId: job.id },
      })),
    ]);
    return true;
  }

  /** Either party marks the job done. Payment is arranged offline. */
  async complete(userId: string, jobId: string) {
    const { job, room, systemMessage } = await this.uow.run(async () => {
      const job = await this.get(jobId);
      JobRules.assertCompletable(job, userId);
      const ok = await this.jobs.transition(jobId, ['ASSIGNED'], { status: 'COMPLETED', completedAt: new Date() });
      if (!ok) throw Errors.conflict('JOB_NOT_ASSIGNED', 'Only assigned jobs can be marked completed');
      const room = await this.chats.findRoomByJob(jobId);
      const systemMessage = room ? await this.chats.createMessage(sys(room.id, 'The job was marked as completed.')) : null;
      return { job, room, systemMessage };
    });
    if (room && systemMessage) this.emitRoom(room, 'message:new', systemMessage);
    const other = userId === job.ownerId ? job.assignedProviderId : job.ownerId;
    if (other) {
      await this.notifications.notify({
        userId: other,
        type: 'JOB_COMPLETED',
        title: 'Job completed',
        body: `"${job.title}" was marked as completed.`,
        data: { jobId },
      });
    }
    return this.get(jobId);
  }

  private emitRoom(room: { ownerId: string; providerId: string }, event: string, payload: unknown) {
    this.realtime.toUser(room.ownerId, event, payload);
    this.realtime.toUser(room.providerId, event, payload);
  }
}

export const sys = (roomId: string, body: string) => ({
  roomId,
  senderId: null,
  type: 'SYSTEM' as const,
  body,
  imageKey: null,
  lat: null,
  lng: null,
});
