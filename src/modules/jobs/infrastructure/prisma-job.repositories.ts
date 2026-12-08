import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { JOB_STATUSES, type JobStatus } from '../../../shared/domain/enums';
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
  OwnerJobStats,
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

/** Escapes LIKE wildcards so user text matches literally. */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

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
    if (f.near) {
      // One page of ids, filtered and ordered in SQL; then load just those rows.
      const ids = await this.pageIdsWithinRadius({ ...f, near: f.near }, cursor, limit);
      if (ids.length === 0) return [];
      const rows = await this.prisma.db.job.findMany({ where: { id: { in: ids } }, include: summaryInclude, orderBy: { id: 'desc' } });
      return rows.map(toSummary);
    }
    const where: Prisma.JobWhereInput = {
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
   * One page (limit + 1) of ids for a radius search, newest first, with every browse filter applied
   * in SQL. Only a page ever leaves the database, however many jobs are in range.
   *
   * Distance is to the job's public approximate point, never the exact address (job_locations): a
   * small radius over exact points could pinpoint someone's home. The bounding box uses the
   * (approx_lat, approx_lng) index; haversine then trims the corners.
   * Keep the filters in step with the Prisma `where` in browse().
   */
  private async pageIdsWithinRadius(
    f: BrowseFilter & { near: NonNullable<BrowseFilter['near']> },
    cursor: string | undefined,
    limit: number,
  ): Promise<string[]> {
    const { near } = f;
    const b = boundingBox(near, near.radiusKm);
    const conds: Prisma.Sql[] = [
      Prisma.sql`j.status = ${f.status}::"JobStatus"`,
      Prisma.sql`j.is_active`,
      Prisma.sql`u.status = 'ACTIVE'`,
      Prisma.sql`j.owner_id <> ALL(${[f.viewerId, ...f.excludeOwnerIds]}::uuid[])`,
      Prisma.sql`j.approx_lat BETWEEN ${b.minLat} AND ${b.maxLat}`,
      Prisma.sql`j.approx_lng BETWEEN ${b.minLng} AND ${b.maxLng}`,
      Prisma.sql`2 * ${EARTH_RADIUS_KM} * asin(least(1, sqrt(
        power(sin(radians(j.approx_lat - ${near.lat}) / 2), 2)
        + cos(radians(${near.lat})) * cos(radians(j.approx_lat)) * power(sin(radians(j.approx_lng - ${near.lng}) / 2), 2)
      ))) <= ${near.radiusKm}`,
    ];
    // A job past expiresAt is hidden even if the hourly sweep hasn't marked it EXPIRED yet.
    if (f.status === 'OPEN') conds.push(Prisma.sql`j.expires_at > now()`);
    if (f.categoryId) conds.push(Prisma.sql`j.category_id = ${f.categoryId}::uuid`);
    if (f.state) conds.push(Prisma.sql`lower(j.state) = lower(${f.state})`);
    if (f.suburb) conds.push(Prisma.sql`lower(j.suburb) = lower(${f.suburb})`);
    if (f.postcode) conds.push(Prisma.sql`j.postcode = ${f.postcode}`);
    if (f.q) {
      const like = `%${escapeLike(f.q)}%`;
      conds.push(Prisma.sql`(j.title ILIKE ${like} OR j.description ILIKE ${like})`);
    }
    // Ids are UUIDv7 (time-ordered), so "older than the cursor" is a plain comparison.
    if (cursor) conds.push(Prisma.sql`j.id < ${cursor}::uuid`);

    const rows = await this.prisma.db.$queryRaw<Array<{ id: string }>>`
      SELECT j.id FROM jobs j
      JOIN users u ON u.id = j.owner_id
      WHERE ${Prisma.join(conds, ' AND ')}
      ORDER BY j.id DESC
      LIMIT ${limit + 1}`;
    return rows.map((r) => r.id);
  }

  async ownerStats(ownerId: string): Promise<OwnerJobStats> {
    const [groups, pendingRequests] = await Promise.all([
      this.prisma.db.job.groupBy({ by: ['status'], where: { ownerId }, _count: { _all: true } }),
      this.prisma.db.jobRequest.count({ where: { status: 'PENDING', job: { ownerId } } }),
    ]);
    const byStatus = Object.fromEntries(JOB_STATUSES.map((s) => [s, 0])) as Record<JobStatus, number>;
    for (const g of groups) byStatus[g.status] = g._count._all;
    const total = groups.reduce((n, g) => n + g._count._all, 0);
    return { total, byStatus, pendingRequests };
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
      // Withdrawn requests are of no use to the owner.
      where: { jobId, status: { not: 'WITHDRAWN' } },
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
