import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { EARTH_RADIUS_KM, boundingBox } from '../../../shared/domain/geo';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { ratingSummary } from '../../reviews/domain/review';
import {
  BrowseFilter,
  JobDetail,
  JobRef,
  JobRepository,
  JobRequest,
  JobRequestRepository,
  JobRequestWithProvider,
  JobSummary,
  JobTransitionData,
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
    const nearIds = f.near ? await this.idsWithinRadius(f.status, f.near) : undefined;
    if (nearIds && nearIds.length === 0) return [];
    const where: Prisma.JobWhereInput = {
      ...(nearIds ? { id: { in: nearIds } } : {}),
      status: f.status,
      // A job past expiresAt is hidden even if the hourly sweep hasn't marked it EXPIRED yet.
      ...(f.status === 'OPEN' ? { expiresAt: { gt: new Date() } } : {}),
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

  /**
   * Ids of jobs whose public approximate point is within the radius. Never uses the exact address
   * (job_locations): a small radius over exact points could pinpoint someone's home.
   * The bounding box uses the (approx_lat, approx_lng) index; haversine then trims the corners.
   */
  private async idsWithinRadius(status: BrowseFilter['status'], near: NonNullable<BrowseFilter['near']>): Promise<string[]> {
    const b = boundingBox(near, near.radiusKm);
    const rows = await this.prisma.db.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM jobs
      WHERE status = ${status}::"JobStatus"
        AND is_active
        AND approx_lat BETWEEN ${b.minLat} AND ${b.maxLat}
        AND approx_lng BETWEEN ${b.minLng} AND ${b.maxLng}
        AND 2 * ${EARTH_RADIUS_KM} * asin(least(1, sqrt(
              power(sin(radians(approx_lat - ${near.lat}) / 2), 2)
              + cos(radians(${near.lat})) * cos(radians(approx_lat)) * power(sin(radians(approx_lng - ${near.lng}) / 2), 2)
            ))) <= ${near.radiusKm}`;
    return rows.map((r) => r.id);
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

  async transition(id: string, from: JobDetail['status'][], data: JobTransitionData) {
    const res = await this.prisma.db.job.updateMany({ where: { id, status: { in: from } }, data });
    return res.count === 1;
  }

  findToWarn(now: Date, before: Date, limit: number): Promise<JobRef[]> {
    return this.prisma.db.job.findMany({
      // Already-due jobs are skipped: they get the "expired" notice instead.
      where: { status: 'OPEN', expiryWarnedAt: null, expiresAt: { gt: now, lte: before } },
      orderBy: { expiresAt: 'asc' },
      take: limit,
      select: { id: true, ownerId: true, title: true },
    });
  }

  async markWarned(id: string) {
    const res = await this.prisma.db.job.updateMany({ where: { id, status: 'OPEN', expiryWarnedAt: null }, data: { expiryWarnedAt: new Date() } });
    return res.count === 1;
  }

  findExpired(now: Date, limit: number): Promise<JobRef[]> {
    return this.prisma.db.job.findMany({
      where: { status: 'OPEN', expiresAt: { lte: now } },
      orderBy: { expiresAt: 'asc' },
      take: limit,
      select: { id: true, ownerId: true, title: true },
    });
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
              select: { bio: true, isActive: true, ratingCount: true, ratingSum: true, categories: { where: { isActive: true }, select: { category: { select: { name: true } } } } },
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
          rating: ratingSummary(profile?.ratingSum ?? 0, profile?.ratingCount ?? 0),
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
