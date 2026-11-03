import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import {
  BrowseFilter,
  JobDetail,
  JobRepository,
  JobRequest,
  JobRequestRepository,
  JobRequestWithProvider,
  JobSummary,
  JobUpdate,
  NewJob,
} from '../domain/job';

const person = { select: { id: true, name: true, photoKey: true } } as const;

const summaryInclude = {
  category: { select: { id: true, name: true, slug: true } },
  owner: person,
  images: { where: { isActive: true }, orderBy: { sortOrder: 'asc' }, select: { id: true, storageKey: true, width: true, height: true, sortOrder: true } },
  _count: { select: { requests: { where: { status: 'PENDING' } } } },
} satisfies Prisma.JobInclude;

const detailInclude = {
  ...summaryInclude,
  assignedProvider: person,
  location: true,
} satisfies Prisma.JobInclude;

type SummaryRow = Prisma.JobGetPayload<{ include: typeof summaryInclude }>;
type DetailRow = Prisma.JobGetPayload<{ include: typeof detailInclude }>;

const toSummary = ({ _count, ...j }: SummaryRow): JobSummary => ({ ...j, requestCount: _count.requests });
const toDetail = ({ _count, location, ...j }: DetailRow): JobDetail => ({
  ...j,
  requestCount: _count.requests,
  // To-one relations can't be filtered in `include`, so a soft-deleted location is dropped here.
  location: location?.isActive
    ? {
    streetLine1: location.streetLine1,
    streetLine2: location.streetLine2,
    suburb: location.suburb,
    state: location.state,
    postcode: location.postcode,
    lat: location.lat,
    lng: location.lng,
    placeId: location.placeId,
    accessNotes: location.accessNotes,
      }
    : null,
});

const page = (cursor: string | undefined, limit: number) => ({
  orderBy: { id: 'desc' as const },
  take: limit + 1,
  ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
});

@Injectable()
export class PrismaJobRepository extends JobRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async create({ location, ...job }: NewJob) {
    const j = await this.prisma.db.job.create({
      data: { ...job, location: { create: location } },
      include: detailInclude,
    });
    return toDetail(j);
  }

  async findById(id: string) {
    const j = await this.prisma.db.job.findUnique({ where: { id }, include: detailInclude });
    return j ? toDetail(j) : null;
  }

  async browse(f: BrowseFilter, cursor: string | undefined, limit: number) {
    const where: Prisma.JobWhereInput = {
      status: f.status,
      ownerId: { notIn: [f.viewerId, ...f.excludeOwnerIds] },
      owner: { status: 'ACTIVE' },
      ...(f.categoryId ? { categoryId: f.categoryId } : {}),
      ...(f.state ? { state: { equals: f.state, mode: 'insensitive' as const } } : {}),
      ...(f.suburb ? { suburb: { equals: f.suburb, mode: 'insensitive' } } : {}),
      ...(f.postcode ? { postcode: f.postcode } : {}),
      ...(f.q
        ? {
            OR: [
              { title: { contains: f.q, mode: 'insensitive' } },
              { description: { contains: f.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const rows = await this.prisma.db.job.findMany({ where, include: summaryInclude, ...page(cursor, limit) });
    return rows.map(toSummary);
  }

  async listByOwner(ownerId: string, status: JobDetail['status'] | undefined, cursor: string | undefined, limit: number) {
    const rows = await this.prisma.db.job.findMany({
      where: { ownerId, ...(status ? { status } : {}) },
      include: summaryInclude,
      ...page(cursor, limit),
    });
    return rows.map(toSummary);
  }

  async listAssignedTo(providerId: string, status: JobDetail['status'] | undefined, cursor: string | undefined, limit: number) {
    const rows = await this.prisma.db.job.findMany({
      where: { assignedProviderId: providerId, ...(status ? { status } : {}) },
      include: summaryInclude,
      ...page(cursor, limit),
    });
    return rows.map(toSummary);
  }

  async update(id: string, { location, ...data }: JobUpdate) {
    const j = await this.prisma.db.job.update({
      where: { id },
      data: { ...data, ...(location ? { location: { update: location } } : {}) },
      include: detailInclude,
    });
    return toDetail(j);
  }

  async transition(id: string, from: JobDetail['status'][], data: Parameters<JobRepository['transition']>[2]) {
    const res = await this.prisma.db.job.updateMany({ where: { id, status: { in: from } }, data });
    return res.count === 1;
  }

  async addImages(jobId: string, images: Array<{ storageKey: string; width?: number; height?: number }>) {
    const max = await this.prisma.db.jobImage.aggregate({ where: { jobId }, _max: { sortOrder: true } });
    const start = (max._max.sortOrder ?? -1) + 1;
    await this.prisma.db.jobImage.createMany({ data: images.map((img, i) => ({ jobId, ...img, sortOrder: start + i })) });
  }

  countImages(jobId: string) {
    return this.prisma.db.jobImage.count({ where: { jobId, isActive: true } });
  }

  findImage(jobId: string, imageId: string) {
    return this.prisma.db.jobImage.findFirst({ where: { id: imageId, jobId, isActive: true }, select: { id: true, storageKey: true } });
  }

  /** Soft delete: the row is kept with isActive = false. */
  async deleteImage(imageId: string) {
    await this.prisma.db.jobImage.update({ where: { id: imageId }, data: { isActive: false } });
  }
}

@Injectable()
export class PrismaJobRequestRepository extends JobRequestRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  findById(id: string): Promise<JobRequest | null> {
    return this.prisma.db.jobRequest.findUnique({ where: { id } });
  }

  findByJobAndProvider(jobId: string, providerId: string) {
    return this.prisma.db.jobRequest.findUnique({ where: { jobId_providerId: { jobId, providerId } } });
  }

  create(input: { jobId: string; providerId: string; message: string | null }) {
    return this.prisma.db.jobRequest.create({ data: input });
  }

  reopen(id: string, message: string | null) {
    return this.prisma.db.jobRequest.update({ where: { id }, data: { status: 'PENDING', message, decidedAt: null } });
  }

  async listForJob(jobId: string): Promise<JobRequestWithProvider[]> {
    const rows = await this.prisma.db.jobRequest.findMany({
      where: { jobId },
      orderBy: { createdAt: 'asc' },
      include: {
        provider: {
          select: {
            id: true,
            name: true,
            photoKey: true,
            createdAt: true,
            providerProfile: {
              select: { bio: true, isActive: true, categories: { where: { isActive: true }, select: { category: { select: { name: true } } } } },
            },
            _count: { select: { assignedJobs: { where: { status: 'COMPLETED' } } } },
          },
        },
      },
    });
    return rows.map(({ provider, ...r }) => {
      const profile = provider.providerProfile?.isActive ? provider.providerProfile : null;
      return {
        ...r,
        provider: {
          id: provider.id,
          name: provider.name,
          photoKey: provider.photoKey,
          bio: profile?.bio ?? null,
          categories: profile?.categories.map((c) => c.category.name) ?? [],
          completedJobs: provider._count.assignedJobs,
          memberSince: provider.createdAt,
        },
      };
    });
  }

  async listForProvider(providerId: string, cursor: string | undefined, limit: number) {
    const rows = await this.prisma.db.jobRequest.findMany({
      where: { providerId },
      include: { job: { include: summaryInclude } },
      ...page(cursor, limit),
    });
    return rows.map(({ job, ...r }) => ({ ...r, job: toSummary(job) }));
  }

  async setStatusIf(id: string, from: JobRequest['status'], to: JobRequest['status']) {
    const res = await this.prisma.db.jobRequest.updateMany({ where: { id, status: from }, data: { status: to, decidedAt: new Date() } });
    return res.count === 1;
  }

  async autoRejectPending(jobId: string) {
    const pending = await this.prisma.db.jobRequest.findMany({ where: { jobId, status: 'PENDING' }, select: { providerId: true } });
    await this.prisma.db.jobRequest.updateMany({
      where: { jobId, status: 'PENDING' },
      data: { status: 'AUTO_REJECTED', decidedAt: new Date() },
    });
    return pending.map((p) => p.providerId);
  }
}
