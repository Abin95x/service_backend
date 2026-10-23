import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import { Errors } from '../../../shared/domain/errors';
import { AuditLog } from '../../audit/application/audit-log.port';
import { ProviderApplicationRepository, ProviderProfileRepository } from '../domain/provider';

@Injectable()
export class ProviderProfileUseCases {
  constructor(
    private readonly profiles: ProviderProfileRepository,
    private readonly applications: ProviderApplicationRepository,
    private readonly audit: AuditLog,
    private readonly uow: UnitOfWork,
  ) {}

  async get(userId: string) {
    const p = await this.profiles.findByUserId(userId);
    if (!p) throw Errors.notFound('Provider profile');
    return p;
  }

  /** Profile plus the categories approved on the application (the set a provider can switch on). */
  async getWithApproved(userId: string) {
    const p = await this.get(userId);
    const app = await this.applications.findById(p.approvedApplicationId);
    return { ...p, approvedCategories: app?.categories ?? [] };
  }

  /** Providers can edit their bio and drop categories; adding categories needs a new application. */
  async update(userId: string, input: { bio?: string | null; categoryIds?: string[] }) {
    const profile = await this.get(userId);
    if (input.categoryIds) {
      const app = await this.applications.findById(profile.approvedApplicationId);
      const approved = new Set(app?.categories.map((c) => c.id) ?? []);
      if (input.categoryIds.some((id) => !approved.has(id))) {
        throw Errors.validation('CATEGORY_NOT_APPROVED', 'To add a new category, submit a new provider application');
      }
      if (input.categoryIds.length === 0) throw Errors.validation('CATEGORY_REQUIRED', 'Keep at least one category');
    }
    return this.profiles.update(userId, input);
  }

  setStatus(adminId: string, userId: string, status: 'ACTIVE' | 'SUSPENDED', reason: string | null, meta: { ip?: string; userAgent?: string }) {
    return this.uow.run(async () => {
      const before = await this.get(userId);
      const after = await this.profiles.setStatus(userId, status, reason);
      await this.audit.record({
        adminId,
        action: status === 'SUSPENDED' ? 'provider.suspend' : 'provider.unsuspend',
        entityType: 'ProviderProfile',
        entityId: userId,
        before: { status: before.status },
        after: { status: after.status, reason },
        ipAddress: meta.ip,
        userAgent: meta.userAgent,
      });
      return after;
    });
  }
}
