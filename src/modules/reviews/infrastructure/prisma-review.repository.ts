import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import {
  ProviderReview,
  RatingSummary,
  ReviewAdminFilter,
  ReviewRepository,
  ReviewWithContext,
  ReviewableJob,
  ratingSummary,
} from '../domain/review';

const reviewSelect = {
  id: true,
  jobId: true,
  reviewerId: true,
  providerId: true,
  rating: true,
  comment: true,
  hiddenAt: true,
  hiddenReason: true,
  createdAt: true,
} as const;

const contextSelect = {
  ...reviewSelect,
  reviewer: { select: { id: true, name: true, photoKey: true } },
  job: { select: { title: true } },
} satisfies Prisma.ProviderReviewSelect;

type ContextRow = Prisma.ProviderReviewGetPayload<{ select: typeof contextSelect }>;
const toContext = ({ job, ...r }: ContextRow): ReviewWithContext => ({ ...r, jobTitle: job.title });

@Injectable()
export class PrismaReviewRepository extends ReviewRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  private get db() {
    return this.prisma.db;
  }

  async jobForReview(jobId: string): Promise<ReviewableJob | null> {
    const j = await this.db.job.findUnique({
      where: { id: jobId },
      select: { id: true, title: true, ownerId: true, assignedProviderId: true, status: true, completedAt: true, isActive: true },
    });
    if (!j || !j.isActive) return null;
    const { isActive: _ignored, ...job } = j;
    return job;
  }

  findByJob(jobId: string): Promise<ProviderReview | null> {
    return this.db.providerReview.findFirst({ where: { jobId, isActive: true }, select: reviewSelect });
  }

  findById(id: string): Promise<ProviderReview | null> {
    return this.db.providerReview.findFirst({ where: { id, isActive: true }, select: reviewSelect });
  }

  async create(input: { jobId: string; reviewerId: string; providerId: string; rating: number; comment: string | null }) {
    const review = await this.db.providerReview.create({ data: input, select: reviewSelect });
    await this.adjustCounters(input.providerId, 1, input.rating);
    return review;
  }

  async listForProvider(providerId: string, cursor: string | undefined, limit: number) {
    const rows = await this.db.providerReview.findMany({
      where: { providerId, hiddenAt: null, isActive: true },
      select: contextSelect,
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    return rows.map(toContext);
  }

  async providerRating(providerId: string): Promise<RatingSummary> {
    const p = await this.db.providerProfile.findUnique({ where: { userId: providerId }, select: { ratingCount: true, ratingSum: true } });
    return ratingSummary(p?.ratingSum ?? 0, p?.ratingCount ?? 0);
  }

  async adminList(f: ReviewAdminFilter, skip: number, take: number): Promise<[ReviewWithContext[], number]> {
    const where: Prisma.ProviderReviewWhereInput = {
      isActive: true,
      ...(f.providerId ? { providerId: f.providerId } : {}),
      ...(f.rating ? { rating: f.rating } : {}),
      ...(f.hidden === undefined ? {} : { hiddenAt: f.hidden ? { not: null } : null }),
    };
    const [rows, total] = await Promise.all([
      this.db.providerReview.findMany({ where, select: contextSelect, orderBy: { createdAt: 'desc' }, skip, take }),
      this.db.providerReview.count({ where }),
    ]);
    return [rows.map(toContext), total];
  }

  async hideIf(id: string, adminId: string, reason: string) {
    const r = await this.findById(id);
    if (!r) return false;
    const res = await this.db.providerReview.updateMany({
      where: { id, hiddenAt: null },
      data: { hiddenAt: new Date(), hiddenById: adminId, hiddenReason: reason },
    });
    if (res.count !== 1) return false;
    await this.adjustCounters(r.providerId, -1, -r.rating);
    return true;
  }

  async unhideIf(id: string) {
    const r = await this.findById(id);
    if (!r) return false;
    const res = await this.db.providerReview.updateMany({
      where: { id, hiddenAt: { not: null } },
      data: { hiddenAt: null, hiddenById: null, hiddenReason: null },
    });
    if (res.count !== 1) return false;
    await this.adjustCounters(r.providerId, 1, r.rating);
    return true;
  }

  /** The provider's profile may be gone (account deleted); then there is nothing to update. */
  private async adjustCounters(providerId: string, count: number, sum: number) {
    await this.db.providerProfile.updateMany({
      where: { userId: providerId },
      data: { ratingCount: { increment: count }, ratingSum: { increment: sum } },
    });
  }
}
