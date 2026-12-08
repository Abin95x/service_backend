import { Injectable } from '@nestjs/common';
import { RealtimePublisher } from '../../../shared/application/realtime.port';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import { Errors } from '../../../shared/domain/errors';
import { ChatRepository } from '../../chat/domain/chat';
import { NotificationService } from '../../notifications/application/notification.service';
import { BlockRepository } from '../../safety/domain/safety';
import { UserRepository, isActiveProvider } from '../../users/domain/user';
import { JobRepository, JobRequestRepository, JobRules } from '../domain/job';
import { sys } from './job.use-cases';

@Injectable()
export class JobRequestUseCases {
  constructor(
    private readonly jobs: JobRepository,
    private readonly requests: JobRequestRepository,
    private readonly users: UserRepository,
    private readonly chats: ChatRepository,
    private readonly blocks: BlockRepository,
    private readonly notifications: NotificationService,
    private readonly realtime: RealtimePublisher,
    private readonly uow: UnitOfWork,
  ) {}

  /** An approved provider asks to take a job. */
  async request(providerId: string, jobId: string, message: string | null) {
    const provider = await this.users.findById(providerId);
    if (!provider || !isActiveProvider(provider)) throw Errors.forbidden('PROVIDER_REQUIRED', 'Only approved service providers can request jobs');
    const job = await this.jobs.findById(jobId);
    if (!job) throw Errors.notFound('Job');
    JobRules.assertRequestable(job, providerId);
    if (await this.blocks.isBlockedEitherWay(job.ownerId, providerId)) throw Errors.notFound('Job');

    const existing = await this.requests.findByJobAndProvider(jobId, providerId);
    let request;
    if (!existing) {
      try {
        request = await this.requests.create({ jobId, providerId, message });
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') throw Errors.conflict('ALREADY_REQUESTED', 'You have already requested this job');
        throw err;
      }
    } else if (JobRules.canReRequest(existing.status)) {
      request = await this.requests.reopen(existing.id, message);
    } else {
      throw Errors.conflict('ALREADY_REQUESTED', 'You have already requested this job');
    }

    await this.notifications.notify({
      userId: job.ownerId,
      type: 'JOB_REQUEST_RECEIVED',
      title: 'New request',
      body: `${provider.name} wants to take on "${job.title}".`,
      data: { jobId, requestId: request.id },
    });
    return request;
  }

  async listForJob(ownerId: string, jobId: string) {
    const job = await this.jobs.findById(jobId);
    if (!job) throw Errors.notFound('Job');
    JobRules.assertOwner(job, ownerId);
    return this.requests.listForJob(jobId);
  }

  listMine(providerId: string, cursor: string | undefined, limit: number) {
    return this.requests.listForProvider(providerId, cursor, limit);
  }

  /**
   * Owner picks a provider. Atomically: job → ASSIGNED, this request → APPROVED,
   * all other pending requests → AUTO_REJECTED, chat room opened.
   * The exact address becomes visible to the provider through the job detail.
   */
  async approve(ownerId: string, jobId: string, requestId: string) {
    const { job, request, rejected, room } = await this.uow.run(async () => {
      const job = await this.jobs.findById(jobId);
      if (!job) throw Errors.notFound('Job');
      JobRules.assertOwner(job, ownerId);
      const request = await this.requests.findById(requestId);
      if (!request || request.jobId !== jobId) throw Errors.notFound('Request');
      if (request.status !== 'PENDING') throw Errors.conflict('REQUEST_NOT_PENDING', 'This request is no longer pending');

      const provider = await this.users.findById(request.providerId);
      if (!provider || !isActiveProvider(provider)) {
        throw Errors.conflict('PROVIDER_UNAVAILABLE', 'This provider is no longer available');
      }

      const assigned = await this.jobs.transition(jobId, ['OPEN'], {
        status: 'ASSIGNED',
        assignedProviderId: request.providerId,
        assignedAt: new Date(),
      });
      if (!assigned) throw Errors.conflict('JOB_NOT_OPEN', 'This job has already been assigned or closed');
      if (!(await this.requests.setStatusIf(requestId, 'PENDING', 'APPROVED'))) {
        throw Errors.conflict('REQUEST_NOT_PENDING', 'This request is no longer pending');
      }
      const rejected = await this.requests.autoRejectPending(jobId);

      const room = await this.chats.createRoom({ jobId, ownerId, providerId: request.providerId });
      await this.chats.createMessage(sys(room.id, `${provider.name} was chosen for this job. You can now chat to arrange the details.`));
      return { job, request, rejected, room };
    });

    this.realtime.toUser(request.providerId, 'room:new', { roomId: room.id, jobId });
    this.realtime.toUser(ownerId, 'room:new', { roomId: room.id, jobId });
    await this.notifications.notifyMany([
      {
        userId: request.providerId,
        type: 'JOB_REQUEST_APPROVED',
        title: 'You got the job',
        body: `Your request for "${job.title}" was accepted. The address is now available.`,
        data: { jobId, roomId: room.id },
      },
      ...rejected.map((providerId) => ({
        userId: providerId,
        type: 'JOB_REQUEST_REJECTED' as const,
        title: 'Job filled',
        body: `"${job.title}" was given to another provider.`,
        data: { jobId },
      })),
    ]);
    return { jobId, requestId, roomId: room.id };
  }

  async reject(ownerId: string, jobId: string, requestId: string) {
    const job = await this.jobs.findById(jobId);
    if (!job) throw Errors.notFound('Job');
    JobRules.assertOwner(job, ownerId);
    const request = await this.requests.findById(requestId);
    if (!request || request.jobId !== jobId) throw Errors.notFound('Request');
    if (!(await this.requests.setStatusIf(requestId, 'PENDING', 'REJECTED'))) {
      throw Errors.conflict('REQUEST_NOT_PENDING', 'This request is no longer pending');
    }
    await this.notifications.notify({
      userId: request.providerId,
      type: 'JOB_REQUEST_REJECTED',
      title: 'Request declined',
      body: `Your request for "${job.title}" was declined.`,
      data: { jobId },
    });
  }

  async withdraw(providerId: string, requestId: string) {
    const request = await this.requests.findById(requestId);
    if (!request || request.providerId !== providerId) throw Errors.notFound('Request');
    if (!(await this.requests.setStatusIf(requestId, 'PENDING', 'WITHDRAWN'))) {
      throw Errors.conflict('REQUEST_NOT_PENDING', 'Only pending requests can be withdrawn');
    }
  }
}
