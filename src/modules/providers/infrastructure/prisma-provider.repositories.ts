import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { CacheKeys } from '../../../shared/infrastructure/cache/cache-keys';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import {
  NewApplication,
  ProviderApplication,
  ProviderApplicationRepository,
  ProviderProfile,
  ProviderProfileRepository,
} from '../domain/provider';

const active = { isActive: true } as const;

const appInclude = {
  categories: { where: active, include: { category: { select: { id: true, name: true } } } },
  licences: { where: active, include: { category: { select: { name: true } } } },
  documents: { where: active, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.ProviderApplicationInclude;

type AppRow = Prisma.ProviderApplicationGetPayload<{ include: typeof appInclude }>;

const toApplication = (a: AppRow): ProviderApplication => ({
  id: a.id,
  userId: a.userId,
  status: a.status,
  legalName: a.legalName,
  phone: a.phone,
  suburb: a.suburb,
  state: a.state,
  postcode: a.postcode,
  bio: a.bio,
  abn: a.abn,
  abnEntityName: a.abnEntityName,
  abnStatus: a.abnStatus,
  abnGstRegistered: a.abnGstRegistered,
  abnCheckedAt: a.abnCheckedAt,
  insuranceProvider: a.insuranceProvider,
  insurancePolicyNumber: a.insurancePolicyNumber,
  insuranceExpiresAt: a.insuranceExpiresAt,
  rejectionReason: a.rejectionReason,
  reviewedById: a.reviewedById,
  reviewedAt: a.reviewedAt,
  submittedAt: a.submittedAt,
  categories: a.categories.map((c) => c.category),
  licences: a.licences.map((l) => ({
    id: l.id,
    categoryId: l.categoryId,
    categoryName: l.category.name,
    state: l.state,
    licenceNumber: l.licenceNumber,
    licenceClass: l.licenceClass,
    expiresAt: l.expiresAt,
  })),
  documents: a.documents.map((d) => ({
    id: d.id,
    type: d.type,
    storageKey: d.storageKey,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    purgedAt: d.purgedAt,
    createdAt: d.createdAt,
  })),
});

@Injectable()
export class PrismaProviderApplicationRepository extends ProviderApplicationRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async create(i: NewApplication) {
    const a = await this.prisma.db.providerApplication.create({
      data: {
        id: i.id,
        userId: i.userId,
        legalName: i.legalName,
        phone: i.phone,
        suburb: i.suburb,
        state: i.state,
        postcode: i.postcode,
        bio: i.bio,
        abn: i.abn,
        abnEntityName: i.abnEntityName,
        abnStatus: i.abnStatus,
        abnGstRegistered: i.abnGstRegistered,
        abnLookupResponse: i.abnLookupResponse as Prisma.InputJsonValue,
        abnCheckedAt: new Date(),
        insuranceProvider: i.insuranceProvider,
        insurancePolicyNumber: i.insurancePolicyNumber,
        insuranceExpiresAt: i.insuranceExpiresAt,
        categories: { create: i.categoryIds.map((categoryId) => ({ categoryId })) },
        licences: { create: i.licences },
        documents: { create: i.documents },
      },
      include: appInclude,
    });
    return toApplication(a);
  }

  async findById(id: string) {
    const a = await this.prisma.db.providerApplication.findUnique({ where: { id, ...active }, include: appInclude });
    return a ? toApplication(a) : null;
  }

  async findLatestForUser(userId: string) {
    const a = await this.prisma.db.providerApplication.findFirst({
      where: { userId, ...active },
      orderBy: { submittedAt: 'desc' },
      include: appInclude,
    });
    return a ? toApplication(a) : null;
  }

  async hasPending(userId: string) {
    return (await this.prisma.db.providerApplication.count({ where: { userId, status: 'PENDING', ...active } })) > 0;
  }

  async list(filter: { status?: ProviderApplication['status']; q?: string }, skip: number, take: number) {
    const where: Prisma.ProviderApplicationWhereInput = {
      ...active,
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.q
        ? {
            OR: [
              { legalName: { contains: filter.q, mode: 'insensitive' } },
              { abn: { contains: filter.q.replace(/\s/g, '') } },
              { user: { email: { contains: filter.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.db.providerApplication.findMany({
        where,
        orderBy: { submittedAt: filter.status === 'PENDING' ? 'asc' : 'desc' },
        skip,
        take,
        include: {
          categories: { where: active, include: { category: { select: { id: true, name: true } } } },
          user: { select: { name: true, email: true } },
        },
      }),
      this.prisma.db.providerApplication.count({ where }),
    ]);
    const items = rows.map(({ user, categories, abnLookupResponse: _r, updatedAt: _u, ...a }) => ({
      ...a,
      categories: categories.map((c) => c.category),
      userName: user.name,
      userEmail: user.email,
    }));
    return [items, total] as [typeof items, number];
  }

  async markReviewed(id: string, i: { status: 'APPROVED' | 'REJECTED'; adminId: string; rejectionReason?: string }) {
    const res = await this.prisma.db.providerApplication.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: i.status, reviewedById: i.adminId, reviewedAt: new Date(), rejectionReason: i.rejectionReason ?? null },
    });
    return res.count === 1;
  }

  async schedulePurge(applicationId: string, purgeAfter: Date) {
    await this.prisma.db.applicationDocument.updateMany({ where: { applicationId, purgedAt: null }, data: { purgeAfter } });
  }

  documentsDueForPurge(now: Date, take: number) {
    return this.prisma.db.applicationDocument.findMany({
      where: { purgeAfter: { lte: now }, purgedAt: null, ...active },
      select: { id: true, storageKey: true },
      take,
    });
  }

  async markPurged(documentId: string) {
    await this.prisma.db.applicationDocument.update({ where: { id: documentId }, data: { purgedAt: new Date() } });
  }
}

const profileInclude = {
  categories: { where: active, include: { category: { select: { id: true, name: true, slug: true } } } },
} satisfies Prisma.ProviderProfileInclude;

type ProfileRow = Prisma.ProviderProfileGetPayload<{ include: typeof profileInclude }>;

const toProfile = (p: ProfileRow): ProviderProfile => ({
  userId: p.userId,
  status: p.status,
  bio: p.bio,
  abn: p.abn,
  gstRegistered: p.gstRegistered,
  approvedApplicationId: p.approvedApplicationId,
  approvedAt: p.approvedAt,
  categories: p.categories.map((c) => c.category),
});

@Injectable()
export class PrismaProviderProfileRepository extends ProviderProfileRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {
    super();
  }

  async findByUserId(userId: string) {
    const p = await this.prisma.db.providerProfile.findUnique({ where: { userId, ...active }, include: profileInclude });
    return p ? toProfile(p) : null;
  }

  /** Soft-deletes categories no longer chosen and (re)activates the chosen ones. */
  private async setCategories(providerId: string, categoryIds: string[]) {
    await this.prisma.db.providerCategory.updateMany({
      where: { providerId, categoryId: { notIn: categoryIds }, ...active },
      data: { isActive: false },
    });
    for (const categoryId of categoryIds) {
      await this.prisma.db.providerCategory.upsert({
        where: { providerId_categoryId: { providerId, categoryId } },
        create: { providerId, categoryId },
        update: active,
      });
    }
  }

  async upsertFromApplication(app: ProviderApplication) {
    const data = {
      bio: app.bio,
      abn: app.abn,
      gstRegistered: app.abnGstRegistered ?? false,
      approvedApplicationId: app.id,
      approvedAt: new Date(),
      status: 'ACTIVE' as const,
      suspendedAt: null,
      suspendedReason: null,
      isActive: true,
    };
    await this.prisma.db.providerProfile.upsert({ where: { userId: app.userId }, create: { userId: app.userId, ...data }, update: data });
    await this.setCategories(
      app.userId,
      app.categories.map((c) => c.id),
    );
    await this.prisma.afterCommit(() => this.cache.del(CacheKeys.userAccess(app.userId)));
    return (await this.findByUserId(app.userId))!;
  }

  async update(userId: string, input: { bio?: string | null; categoryIds?: string[] }) {
    if (input.bio !== undefined) await this.prisma.db.providerProfile.update({ where: { userId }, data: { bio: input.bio } });
    if (input.categoryIds) await this.setCategories(userId, input.categoryIds);
    return (await this.findByUserId(userId))!;
  }

  async setStatus(userId: string, status: ProviderProfile['status'], reason?: string | null) {
    const p = await this.prisma.db.providerProfile.update({
      where: { userId },
      data: { status, suspendedAt: status === 'SUSPENDED' ? new Date() : null, suspendedReason: status === 'SUSPENDED' ? reason : null },
      include: profileInclude,
    });
    await this.prisma.afterCommit(() => this.cache.del(CacheKeys.userAccess(userId)));
    return toProfile(p);
  }
}
