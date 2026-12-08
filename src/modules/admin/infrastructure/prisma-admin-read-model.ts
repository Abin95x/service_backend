import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import type { JobStatus } from '../../../shared/domain/enums';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { AdminReadModel } from '../application/admin-read-model.port';

const person = { select: { id: true, name: true, email: true, status: true } } as const;

@Injectable()
export class PrismaAdminReadModel extends AdminReadModel {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  private get db() {
    return this.prisma.db;
  }

  async stats() {
    const [users, providers, pendingApplications, openJobs, assignedJobs, completedJobs, expiredJobs, openReports, openIncidents] = await Promise.all([
      this.db.user.count({ where: { status: { not: 'DELETED' } } }),
      this.db.providerProfile.count({ where: { status: 'ACTIVE', isActive: true } }),
      this.db.providerApplication.count({ where: { status: 'PENDING', isActive: true } }),
      this.db.job.count({ where: { status: 'OPEN' } }),
      this.db.job.count({ where: { status: 'ASSIGNED' } }),
      this.db.job.count({ where: { status: 'COMPLETED' } }),
      this.db.job.count({ where: { status: 'EXPIRED' } }),
      this.db.report.count({ where: { status: { in: ['OPEN', 'IN_REVIEW'] } } }),
      this.db.securityIncident.count({ where: { status: { not: 'CLOSED' } } }),
    ]);
    return { users, providers, pendingApplications, openJobs, assignedJobs, completedJobs, expiredJobs, openReports, openIncidents };
  }

  async listUsers(f: { q?: string; status?: 'ACTIVE' | 'SUSPENDED' | 'DELETED'; isProvider?: boolean }, skip: number, take: number) {
    const where: Prisma.UserWhereInput = {
      ...(f.status ? { status: f.status } : {}),
      ...(f.isProvider === true ? { providerProfile: { is: { isActive: true } } } : {}),
      ...(f.isProvider === false ? { NOT: { providerProfile: { is: { isActive: true } } } } : {}),
      ...(f.q
        ? {
            OR: [
              { name: { contains: f.q, mode: 'insensitive' } },
              { email: { contains: f.q, mode: 'insensitive' } },
              { phone: { contains: f.q.replace(/\s/g, '') } },
              { suburb: { contains: f.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.db.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          suburb: true,
          state: true,
          status: true,
          createdAt: true,
          lastSeenAt: true,
          providerProfile: { select: { status: true, isActive: true } },
          _count: { select: { jobs: true, reportsReceived: true } },
        },
      }),
      this.db.user.count({ where }),
    ]);
    // To-one relations can't be filtered in `select`, so a soft-deleted profile is dropped here.
    const items = rows.map(({ providerProfile: p, ...u }) => ({ ...u, providerProfile: p?.isActive ? { status: p.status } : null }));
    return [items, total] as [typeof items, number];
  }

  async userDetail(id: string) {
    const u = await this.db.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        photoKey: true,
        suburb: true,
        state: true,
        postcode: true,
        timezone: true,
        status: true,
        suspendedAt: true,
        suspendedReason: true,
        deletedAt: true,
        lastSeenAt: true,
        createdAt: true,
        providerProfile: {
          include: { categories: { where: { isActive: true }, include: { category: { select: { id: true, name: true } } } } },
        },
        providerApplications: {
          where: { isActive: true },
          orderBy: { submittedAt: 'desc' },
          select: { id: true, status: true, submittedAt: true, reviewedAt: true, rejectionReason: true },
        },
        legalAcceptances: {
          orderBy: { acceptedAt: 'desc' },
          select: { acceptedAt: true, legalDocument: { select: { type: true, version: true } } },
        },
        jobs: { orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, title: true, status: true, createdAt: true } },
        _count: {
          select: {
            jobs: true,
            assignedJobs: { where: { status: 'COMPLETED' } },
            reportsReceived: true,
            reportsMade: true,
            blocksReceived: { where: { isActive: true } },
          },
        },
      },
    });
    if (!u) return null;
    return { ...u, providerProfile: u.providerProfile?.isActive ? u.providerProfile : null };
  }

  async listJobs(f: { q?: string; status?: JobStatus; categoryId?: string; ownerId?: string }, skip: number, take: number) {
    const where: Prisma.JobWhereInput = {
      ...(f.status ? { status: f.status } : {}),
      ...(f.categoryId ? { categoryId: f.categoryId } : {}),
      ...(f.ownerId ? { ownerId: f.ownerId } : {}),
      ...(f.q
        ? {
            OR: [
              { title: { contains: f.q, mode: 'insensitive' } },
              { suburb: { contains: f.q, mode: 'insensitive' } },
              { postcode: f.q },
            ],
          }
        : {}),
    };
    return Promise.all([
      this.db.job.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          title: true,
          status: true,
          suburb: true,
          state: true,
          postcode: true,
          budgetCents: true,
          budgetIncludesGst: true,
          createdAt: true,
          category: { select: { id: true, name: true } },
          owner: { select: { id: true, name: true } },
          assignedProvider: { select: { id: true, name: true } },
          _count: { select: { requests: true, reports: true } },
        },
      }),
      this.db.job.count({ where }),
    ]);
  }

  async jobExtras(jobId: string) {
    const [requests, room] = await Promise.all([
      this.db.jobRequest.findMany({
        where: { jobId },
        orderBy: { createdAt: 'asc' },
        select: { id: true, status: true, message: true, createdAt: true, decidedAt: true, provider: { select: { id: true, name: true } } },
      }),
      this.db.chatRoom.findFirst({ where: { jobId }, orderBy: { createdAt: 'desc' }, select: { id: true } }),
    ]);
    return { requests, chatRoomId: room?.id ?? null };
  }

  async listReports(f: { status?: 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'DISMISSED'; reason?: Prisma.ReportWhereInput['reason']; reportedUserId?: string; jobId?: string }, skip: number, take: number) {
    const where: Prisma.ReportWhereInput = {
      ...(f.jobId ? { jobId: f.jobId } : {}),
      ...(f.status ? { status: f.status } : {}),
      ...(f.reason ? { reason: f.reason } : {}),
      ...(f.reportedUserId ? { reportedUserId: f.reportedUserId } : {}),
    };
    return Promise.all([
      this.db.report.findMany({
        where,
        orderBy: { createdAt: f.status === 'OPEN' ? 'asc' : 'desc' },
        skip,
        take,
        include: { reporter: person, reportedUser: person, job: { select: { id: true, title: true } } },
      }),
      this.db.report.count({ where }),
    ]);
  }

  async reportDetail(id: string) {
    const report = await this.db.report.findUnique({
      where: { id },
      include: {
        reporter: person,
        reportedUser: person,
        resolvedBy: { select: { id: true, name: true } },
        job: { select: { id: true, title: true, status: true } },
        message: true,
      },
    });
    if (!report) return null;
    // Context for the moderator: the 30 messages up to (and including) the reported one.
    const roomId = report.chatRoomId ?? report.message?.roomId;
    const context = roomId
      ? await this.db.message.findMany({
          where: { roomId, ...(report.messageId ? { id: { lte: report.messageId } } : {}) },
          orderBy: { id: 'desc' },
          take: 30,
          select: { id: true, senderId: true, type: true, body: true, imageKey: true, lat: true, lng: true, createdAt: true },
        })
      : [];
    const otherReports = report.reportedUserId ? await this.db.report.count({ where: { reportedUserId: report.reportedUserId, id: { not: id } } }) : 0;
    return { ...report, context: context.reverse(), otherReportsAgainstUser: otherReports };
  }

  async listAuditLogs(f: { adminId?: string; entityType?: string; entityId?: string; action?: string }, skip: number, take: number) {
    const where: Prisma.AdminAuditLogWhereInput = {
      ...(f.adminId ? { adminId: f.adminId } : {}),
      ...(f.entityType ? { entityType: f.entityType } : {}),
      ...(f.entityId ? { entityId: f.entityId } : {}),
      ...(f.action ? { action: { startsWith: f.action } } : {}),
    };
    return Promise.all([
      this.db.adminAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: { admin: { select: { id: true, name: true, email: true } } },
      }),
      this.db.adminAuditLog.count({ where }),
    ]);
  }
}
