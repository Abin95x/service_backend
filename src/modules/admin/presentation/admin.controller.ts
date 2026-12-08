import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  ADMIN_ROLES,
  INCIDENT_SEVERITIES,
  JOB_STATUSES,
  INCIDENT_STATUSES,
  REPORT_REASONS,
  REPORT_STATUSES,
} from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';
import { AdminOnly, CurrentAdmin, ReqMeta, type AdminPrincipal, type RequestMeta } from '../../../shared/presentation/http/auth.decorators';
import { offsetQuerySchema } from '../../../shared/presentation/http/pagination';
import { JobUseCases } from '../../jobs/application/job.use-cases';
import { PaymentUseCases } from '../../payments/application/payment.use-cases';
import { presentPayment } from '../../payments/presentation/payment.presenter';
import { ObjectStorage } from '../../storage/application/object-storage.port';
import { AdminReadModel } from '../application/admin-read-model.port';
import { AdminAccountUseCases, AdminModerationUseCases, SecurityIncidentUseCases } from '../application/admin.use-cases';

const boolString = z.enum(['true', 'false']).transform((v) => v === 'true');
const reason = z.string().trim().min(5).max(1000);
// At least 12 characters with a letter and a digit.
const password = z.string().min(12).max(200).regex(/[A-Za-z]/).regex(/\d/);

class ListUsersDto extends createZodDto(
  offsetQuerySchema.extend({ q: z.string().trim().max(100).optional(), status: z.enum(['ACTIVE', 'SUSPENDED', 'DELETED']).optional(), isProvider: boolString.optional() }),
) {}
class ListJobsDto extends createZodDto(
  offsetQuerySchema.extend({
    q: z.string().trim().max(100).optional(),
    status: z.enum(JOB_STATUSES).optional(),
    categoryId: z.uuid().optional(),
    ownerId: z.uuid().optional(),
  }),
) {}
class ListReportsDto extends createZodDto(
  offsetQuerySchema.extend({ status: z.enum(REPORT_STATUSES).optional(), reason: z.enum(REPORT_REASONS).optional(), reportedUserId: z.uuid().optional(), jobId: z.uuid().optional() }),
) {}
class ListAuditDto extends createZodDto(
  offsetQuerySchema.extend({
    adminId: z.uuid().optional(),
    entityType: z.string().max(60).optional(),
    entityId: z.string().max(60).optional(),
    action: z.string().max(80).optional(),
  }),
) {}
class ReasonDto extends createZodDto(z.object({ reason })) {}
class UpdateReportDto extends createZodDto(z.object({ status: z.enum(REPORT_STATUSES), note: z.string().trim().max(2000).nullish().transform((v) => v ?? null) })) {}
class CreateAdminDto extends createZodDto(
  z.object({ email: z.email().max(254), name: z.string().trim().min(2).max(80), role: z.enum(ADMIN_ROLES), password }),
) {}
class UpdateAdminDto extends createZodDto(
  z.object({ name: z.string().trim().min(2).max(80).optional(), role: z.enum(ADMIN_ROLES).optional(), isActive: z.boolean().optional(), password: password.optional() }),
) {}
class ListIncidentsDto extends createZodDto(offsetQuerySchema.extend({ status: z.enum(INCIDENT_STATUSES).optional() })) {}
class CreateIncidentDto extends createZodDto(
  z.object({
    type: z.string().trim().min(3).max(80),
    severity: z.enum(INCIDENT_SEVERITIES),
    summary: z.string().trim().min(10).max(5000),
    affectedUserCount: z.number().int().min(0).optional(),
  }),
) {}
class UpdateIncidentDto extends createZodDto(
  z.object({
    status: z.enum(INCIDENT_STATUSES).optional(),
    severity: z.enum(INCIDENT_SEVERITIES).optional(),
    summary: z.string().trim().min(10).max(5000).optional(),
    affectedUserCount: z.number().int().min(0).nullable().optional(),
  }),
) {}

const paged = <T>([items, total]: [T[], number], q: { page: number; pageSize: number }) => ({ items, total, page: q.page, pageSize: q.pageSize });
const skip = (q: { page: number; pageSize: number }) => (q.page - 1) * q.pageSize;

@ApiTags('Admin')
@ApiBearerAuth()
@AdminOnly()
@Controller('admin')
export class AdminController {
  constructor(
    private readonly read: AdminReadModel,
    private readonly moderation: AdminModerationUseCases,
    private readonly jobs: JobUseCases,
    private readonly storage: ObjectStorage,
    private readonly payments: PaymentUseCases,
  ) {}

  @Get('stats')
  stats() {
    return this.read.stats();
  }

  // ----- Users -----

  @Get('users')
  async users(@Query() q: ListUsersDto) {
    return paged(await this.read.listUsers(q, skip(q), q.pageSize), q);
  }

  @Get('users/:id')
  async user(@Param('id', ParseUUIDPipe) id: string) {
    const u = (await this.read.userDetail(id)) as { photoKey: string | null } | null;
    if (!u) throw Errors.notFound('User');
    return { ...u, photoUrl: u.photoKey ? this.storage.publicUrl(u.photoKey) : null };
  }

  @Post('users/:id/suspend')
  suspend(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReasonDto, @ReqMeta() m: RequestMeta) {
    return this.moderation.setUserStatus(a.adminId, id, 'SUSPENDED', body.reason, m);
  }

  @Post('users/:id/unsuspend')
  unsuspend(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @ReqMeta() m: RequestMeta) {
    return this.moderation.setUserStatus(a.adminId, id, 'ACTIVE', null, m);
  }

  // ----- Jobs -----

  @Get('jobs')
  async jobsList(@Query() q: ListJobsDto) {
    return paged(await this.read.listJobs(q, skip(q), q.pageSize), q);
  }

  @Get('jobs/:id')
  async job(@Param('id', ParseUUIDPipe) id: string) {
    const job = await this.jobs.get(id);
    const extras = await this.read.jobExtras(id);
    return {
      ...job,
      images: job.images.map((i) => ({ id: i.id, url: this.storage.publicUrl(i.storageKey) })),
      ...extras,
      payment: presentPayment(await this.payments.forJob(id)),
    };
  }

  @AdminOnly('SUPER_ADMIN', 'ADMIN', 'MODERATOR')
  @Post('jobs/:id/cancel')
  cancelJob(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReasonDto, @ReqMeta() m: RequestMeta) {
    return this.moderation.cancelJob(a.adminId, id, body.reason, m);
  }

  // ----- Reports -----

  @Get('reports')
  async reports(@Query() q: ListReportsDto) {
    return paged(await this.read.listReports(q, skip(q), q.pageSize), q);
  }

  @Get('reports/:id')
  async report(@Param('id', ParseUUIDPipe) id: string) {
    const r = (await this.read.reportDetail(id)) as { context: Array<{ imageKey: string | null }> } | null;
    if (!r) throw Errors.notFound('Report');
    const context = await Promise.all(
      r.context.map(async ({ imageKey, ...m }) => ({ ...m, imageUrl: imageKey ? await this.storage.signedReadUrl(imageKey, 300) : null })),
    );
    return { ...r, context };
  }

  @Patch('reports/:id')
  updateReport(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateReportDto, @ReqMeta() m: RequestMeta) {
    return this.moderation.updateReport(a.adminId, id, body.status, body.note, m);
  }

  // ----- Audit log -----

  @AdminOnly('SUPER_ADMIN', 'ADMIN')
  @Get('audit-logs')
  async auditLogs(@Query() q: ListAuditDto) {
    return paged(await this.read.listAuditLogs(q, skip(q), q.pageSize), q);
  }
}

@ApiTags('Admin / Accounts')
@ApiBearerAuth()
@AdminOnly('SUPER_ADMIN')
@Controller('admin/admins')
export class AdminAccountsController {
  constructor(private readonly accounts: AdminAccountUseCases) {}

  @Get()
  list() {
    return this.accounts.list();
  }

  @Post()
  create(@CurrentAdmin() a: AdminPrincipal, @Body() body: CreateAdminDto, @ReqMeta() m: RequestMeta) {
    return this.accounts.create(a.adminId, body, m);
  }

  @Patch(':id')
  update(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateAdminDto, @ReqMeta() m: RequestMeta) {
    return this.accounts.update(a.adminId, id, body, m);
  }
}

@ApiTags('Admin / Security incidents')
@ApiBearerAuth()
@AdminOnly('SUPER_ADMIN', 'ADMIN')
@Controller('admin/security-incidents')
export class AdminIncidentsController {
  constructor(private readonly incidents: SecurityIncidentUseCases) {}

  @Get()
  async list(@Query() q: ListIncidentsDto) {
    return paged(await this.incidents.list(q.status, skip(q), q.pageSize), q);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.incidents.get(id);
  }

  @Post()
  create(@CurrentAdmin() a: AdminPrincipal, @Body() body: CreateIncidentDto, @ReqMeta() m: RequestMeta) {
    return this.incidents.create(a.adminId, body, m);
  }

  @Patch(':id')
  update(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateIncidentDto, @ReqMeta() m: RequestMeta) {
    return this.incidents.update(a.adminId, id, body, m);
  }
}
