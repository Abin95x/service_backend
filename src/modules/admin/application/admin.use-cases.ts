import { Injectable } from '@nestjs/common';
import { RealtimePublisher } from '../../../shared/application/realtime.port';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import type { AdminRole, ReportStatus, SecurityIncidentSeverity, SecurityIncidentStatus } from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';
import { AdminRepository } from '../../admins/domain/admin';
import { AuditLog } from '../../audit/application/audit-log.port';
import { PasswordHasher } from '../../auth/application/auth.ports';
import { SessionTokens } from '../../auth/application/session-tokens.service';
import { JobUseCases } from '../../jobs/application/job.use-cases';
import { ReportRepository } from '../../safety/domain/safety';
import { BreachResponseService } from '../../security/application/breach-response.service';
import { SecurityIncidentRepository } from '../../security/domain/security-incident.repository';
import { UserRepository } from '../../users/domain/user';

export interface Meta {
  ip?: string;
  userAgent?: string;
}

const auditMeta = (m: Meta) => ({ ipAddress: m.ip, userAgent: m.userAgent });

/** Moderation actions. Every action writes an audit entry in the same transaction. */
@Injectable()
export class AdminModerationUseCases {
  constructor(
    private readonly users: UserRepository,
    private readonly reports: ReportRepository,
    private readonly jobs: JobUseCases,
    private readonly sessions: SessionTokens,
    private readonly realtime: RealtimePublisher,
    private readonly audit: AuditLog,
    private readonly uow: UnitOfWork,
  ) {}

  async setUserStatus(adminId: string, userId: string, status: 'ACTIVE' | 'SUSPENDED', reason: string | null, meta: Meta) {
    const updated = await this.uow.run(async () => {
      const user = await this.users.findById(userId);
      if (!user) throw Errors.notFound('User');
      if (user.status === 'DELETED') throw Errors.conflict('USER_DELETED', 'This account has been deleted');
      if (user.status === status) return user;
      const after = await this.users.setStatus(userId, status, reason);
      await this.audit.record({
        adminId,
        action: status === 'SUSPENDED' ? 'user.suspend' : 'user.unsuspend',
        entityType: 'User',
        entityId: userId,
        before: { status: user.status },
        after: { status, reason },
        ...auditMeta(meta),
      });
      return after;
    });
    if (status === 'SUSPENDED') {
      await this.sessions.revokeAll('user', userId);
      this.realtime.disconnectUser(userId);
    }
    return updated;
  }

  async cancelJob(adminId: string, jobId: string, reason: string, meta: Meta) {
    const before = await this.jobs.get(jobId);
    const after = await this.jobs.adminCancel(jobId, reason);
    await this.audit.record({
      adminId,
      action: 'job.cancel',
      entityType: 'Job',
      entityId: jobId,
      before: { status: before.status },
      after: { status: after.status, reason },
      ...auditMeta(meta),
    });
    return after;
  }

  updateReport(adminId: string, reportId: string, status: ReportStatus, note: string | null, meta: Meta) {
    return this.uow.run(async () => {
      const before = await this.reports.findById(reportId);
      if (!before) throw Errors.notFound('Report');
      const after = await this.reports.update(reportId, { status, resolvedById: adminId, resolutionNote: note });
      await this.audit.record({
        adminId,
        action: `report.${status.toLowerCase()}`,
        entityType: 'Report',
        entityId: reportId,
        before: { status: before.status },
        after: { status, note },
        ...auditMeta(meta),
      });
      return after;
    });
  }
}

/** Admin account management (SUPER_ADMIN only). */
@Injectable()
export class AdminAccountUseCases {
  constructor(
    private readonly admins: AdminRepository,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionTokens,
    private readonly audit: AuditLog,
    private readonly uow: UnitOfWork,
  ) {}

  list() {
    return this.admins.list();
  }

  async create(actorId: string, input: { email: string; name: string; role: AdminRole; password: string }, meta: Meta) {
    const passwordHash = await this.hasher.hash(input.password);
    return this.uow.run(async () => {
      if (await this.admins.findByEmailWithHash(input.email)) throw Errors.conflict('EMAIL_TAKEN', 'An admin with this email already exists');
      const admin = await this.admins.create({ email: input.email, name: input.name, role: input.role, passwordHash });
      await this.audit.record({ adminId: actorId, action: 'admin.create', entityType: 'Admin', entityId: admin.id, after: { email: admin.email, role: admin.role }, ...auditMeta(meta) });
      return admin;
    });
  }

  async update(actorId: string, id: string, input: { name?: string; role?: AdminRole; isActive?: boolean; password?: string }, meta: Meta) {
    if (actorId === id && (input.isActive === false || (input.role && input.role !== 'SUPER_ADMIN'))) {
      throw Errors.validation('CANNOT_DEMOTE_SELF', 'You cannot deactivate or demote your own account');
    }
    const passwordHash = input.password ? await this.hasher.hash(input.password) : undefined;
    const after = await this.uow.run(async () => {
      const before = await this.admins.findById(id);
      if (!before) throw Errors.notFound('Admin');
      const after = await this.admins.update(id, { name: input.name, role: input.role, isActive: input.isActive, passwordHash });
      await this.audit.record({
        adminId: actorId,
        action: 'admin.update',
        entityType: 'Admin',
        entityId: id,
        before: { name: before.name, role: before.role, isActive: before.isActive },
        after: { name: after.name, role: after.role, isActive: after.isActive, passwordReset: Boolean(passwordHash) },
        ...auditMeta(meta),
      });
      return after;
    });
    if (input.isActive === false || passwordHash || input.role) await this.sessions.revokeAll('admin', id);
    return after;
  }
}

@Injectable()
export class SecurityIncidentUseCases {
  constructor(
    private readonly incidents: SecurityIncidentRepository,
    private readonly breach: BreachResponseService,
    private readonly audit: AuditLog,
  ) {}

  list(status: SecurityIncidentStatus | undefined, skip: number, take: number) {
    return this.incidents.list({ status }, skip, take);
  }

  async get(id: string) {
    const i = await this.incidents.findById(id);
    if (!i) throw Errors.notFound('Incident');
    return i;
  }

  async create(adminId: string, input: { type: string; severity: SecurityIncidentSeverity; summary: string; affectedUserCount?: number }, meta: Meta) {
    const id = await this.breach.report({ ...input, details: { reportedByAdminId: adminId } });
    if (!id) throw Errors.upstream('INCIDENT_NOT_RECORDED', 'The incident could not be recorded. Check server logs.');
    await this.audit.record({ adminId, action: 'security_incident.create', entityType: 'SecurityIncident', entityId: id, after: input, ...auditMeta(meta) });
    return this.get(id);
  }

  async update(
    adminId: string,
    id: string,
    input: { status?: SecurityIncidentStatus; severity?: SecurityIncidentSeverity; summary?: string; affectedUserCount?: number | null },
    meta: Meta,
  ) {
    const before = await this.get(id);
    const now = new Date();
    const after = await this.incidents.update(id, {
      ...input,
      ...(input.status && input.status !== 'DETECTED' && !before.assessedAt ? { assessedAt: now } : {}),
      ...(input.status === 'NOTIFIED' && !before.notifiedAt ? { notifiedAt: now } : {}),
      ...(input.status === 'CLOSED' && !before.closedAt ? { closedAt: now } : {}),
    });
    await this.audit.record({
      adminId,
      action: 'security_incident.update',
      entityType: 'SecurityIncident',
      entityId: id,
      before: { status: before.status, severity: before.severity },
      after: { status: after.status, severity: after.severity },
      ...auditMeta(meta),
    });
    return after;
  }
}
