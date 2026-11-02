import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../../shared/config/app-config';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import type { ApplicationDocumentType, AustralianState } from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';
import { uuidv7 } from '../../../shared/domain/uuidv7';
import { AuditLog } from '../../audit/application/audit-log.port';
import { CategoryRepository, requiresLicenceIn } from '../../categories/domain/category';
import { NotificationService } from '../../notifications/application/notification.service';
import { ObjectStorage } from '../../storage/application/object-storage.port';
import { StorageKeys } from '../../storage/application/storage-keys';
import { UploadedFile, UploadProcessor } from '../../storage/application/upload-processor';
import { UserRepository } from '../../users/domain/user';
import { DocumentInput, LicenceInput, ProviderApplicationRepository, ProviderProfileRepository } from '../domain/provider';
import { AbnLookup } from './abn-lookup.port';

export interface SubmitApplicationInput {
  legalName: string;
  phone: string; // normalised by the DTO (E.164 when recognised)
  suburb: string;
  state: string;
  postcode: string;
  bio?: string | null;
  abn: string; // checksum-valid (validated by DTO)
  categoryIds: string[];
  licences: LicenceInput[];
  insurance?: { provider: string; policyNumber: string; expiresAt?: Date | null } | null;
}

export interface ApplicationFiles {
  idDocument: UploadedFile[];
  licenceDocuments?: UploadedFile[];
  insuranceDocument?: UploadedFile[];
}

@Injectable()
export class ProviderApplicationUseCases {
  private readonly logger = new Logger(ProviderApplicationUseCases.name);

  constructor(
    private readonly applications: ProviderApplicationRepository,
    private readonly profiles: ProviderProfileRepository,
    private readonly categories: CategoryRepository,
    private readonly users: UserRepository,
    private readonly abnLookup: AbnLookup,
    private readonly storage: ObjectStorage,
    private readonly uploads: UploadProcessor,
    private readonly notifications: NotificationService,
    private readonly audit: AuditLog,
    private readonly uow: UnitOfWork,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async checkAbn(abn: string) {
    const details = await this.abnLookup.lookup(abn);
    if (!details) throw Errors.unprocessable('ABN_NOT_FOUND', 'This ABN is not on the Australian Business Register');
    return { abn: details.abn, status: details.status, entityName: details.entityName, businessNames: details.businessNames, gstRegistered: details.gstRegistered };
  }

  async submit(userId: string, input: SubmitApplicationInput, files: ApplicationFiles) {
    const user = await this.users.findById(userId);
    if (!user) throw Errors.notFound('User');
    if (user.provider?.status === 'ACTIVE') throw Errors.conflict('ALREADY_PROVIDER', 'You are already an approved provider');
    if (user.provider?.status === 'SUSPENDED') throw Errors.forbidden('PROVIDER_SUSPENDED', 'Your provider account is suspended. Contact support.');
    if (await this.applications.hasPending(userId)) throw Errors.conflict('APPLICATION_PENDING', 'You already have an application under review');

    // Categories and licences
    const categoryIds = [...new Set(input.categoryIds)];
    const categories = await this.categories.findByIds(categoryIds);
    if (categories.length !== categoryIds.length || categories.some((c) => !c.isActive)) {
      throw Errors.validation('INVALID_CATEGORY', 'One or more categories are not available');
    }
    const missing = categories.filter(
      (c) => requiresLicenceIn(c, input.state) && !input.licences.some((l) => l.categoryId === c.id && l.state === input.state),
    );
    if (missing.length) {
      throw Errors.validation('LICENCE_REQUIRED', `A ${input.state} trade licence is required for: ${missing.map((c) => c.name).join(', ')}`, {
        categoryIds: missing.map((c) => c.id),
      });
    }
    if (input.licences.some((l) => !categoryIds.includes(l.categoryId))) {
      throw Errors.validation('INVALID_LICENCE', 'Each licence must match one of the selected categories');
    }

    // ABN must be active on the register
    const abn = await this.abnLookup.lookup(input.abn);
    if (!abn) throw Errors.unprocessable('ABN_NOT_FOUND', 'This ABN is not on the Australian Business Register');
    if (abn.status.toLowerCase() !== 'active') throw Errors.unprocessable('ABN_INACTIVE', `This ABN is ${abn.status.toLowerCase()}`);

    // Documents: upload first (private), then insert rows in one transaction.
    if (!files.idDocument?.length) throw Errors.validation('ID_DOCUMENT_REQUIRED', 'Upload a photo ID (driver licence or passport)');
    const applicationId = uuidv7();
    const toUpload: Array<{ type: ApplicationDocumentType; file: UploadedFile }> = [
      ...files.idDocument.map((file) => ({ type: 'ID_DOCUMENT' as const, file })),
      ...(files.licenceDocuments ?? []).map((file) => ({ type: 'LICENCE' as const, file })),
      ...(files.insuranceDocument ?? []).map((file) => ({ type: 'INSURANCE' as const, file })),
    ];
    const documents: DocumentInput[] = [];
    try {
      for (const { type, file } of toUpload) {
        const p = await this.uploads.document(file);
        const key = StorageKeys.applicationDocument(applicationId, p.ext);
        await this.storage.put({ key, body: p.body, contentType: p.contentType });
        documents.push({ type, storageKey: key, mimeType: p.contentType, sizeBytes: p.size });
      }
      return await this.applications.create({
        id: applicationId,
        userId,
        legalName: input.legalName,
        phone: input.phone,
        suburb: input.suburb,
        state: input.state,
        postcode: input.postcode,
        bio: input.bio,
        abn: abn.abn,
        abnEntityName: abn.entityName,
        abnStatus: abn.status,
        abnGstRegistered: abn.gstRegistered,
        abnLookupResponse: abn.raw,
        insuranceProvider: input.insurance?.provider,
        insurancePolicyNumber: input.insurance?.policyNumber,
        insuranceExpiresAt: input.insurance?.expiresAt,
        categoryIds,
        licences: input.licences,
        documents,
      });
    } catch (err) {
      await Promise.allSettled(documents.map((d) => this.storage.delete(d.storageKey)));
      // A concurrent submit hits the one-pending-per-user unique index.
      if ((err as { code?: string }).code === 'P2002') throw Errors.conflict('APPLICATION_PENDING', 'You already have an application under review');
      throw err;
    }
  }

  latestForUser(userId: string) {
    return this.applications.findLatestForUser(userId);
  }

  // ----- Admin -----

  async approve(adminId: string, applicationId: string, meta: { ip?: string; userAgent?: string }) {
    const app = await this.uow.run(async () => {
      const app = await this.applications.findById(applicationId);
      if (!app) throw Errors.notFound('Application');
      const applicant = await this.users.findById(app.userId);
      if (applicant?.status !== 'ACTIVE') throw Errors.conflict('APPLICANT_NOT_ACTIVE', 'The applicant account is suspended or deleted');
      if (!(await this.applications.markReviewed(applicationId, { status: 'APPROVED', adminId }))) {
        throw Errors.conflict('APPLICATION_NOT_PENDING', 'This application has already been reviewed');
      }
      const profile = await this.profiles.upsertFromApplication(app);
      await this.audit.record({
        adminId,
        action: 'provider_application.approve',
        entityType: 'ProviderApplication',
        entityId: applicationId,
        before: { status: 'PENDING' },
        after: { status: 'APPROVED', categories: profile.categories.map((c) => c.slug) },
        ipAddress: meta.ip,
        userAgent: meta.userAgent,
      });
      return app;
    });
    await this.notifications.notify({
      userId: app.userId,
      type: 'PROVIDER_APPLICATION_APPROVED',
      title: 'You’re approved',
      body: 'Your provider application was approved. You can now request jobs.',
      data: { applicationId },
    });
    return this.applications.findById(applicationId);
  }

  async reject(adminId: string, applicationId: string, reason: string, meta: { ip?: string; userAgent?: string }) {
    const app = await this.uow.run(async () => {
      const app = await this.applications.findById(applicationId);
      if (!app) throw Errors.notFound('Application');
      if (!(await this.applications.markReviewed(applicationId, { status: 'REJECTED', adminId, rejectionReason: reason }))) {
        throw Errors.conflict('APPLICATION_NOT_PENDING', 'This application has already been reviewed');
      }
      const purgeAfter = new Date(Date.now() + this.config.ID_DOCUMENT_RETENTION_DAYS_REJECTED * 86_400_000);
      await this.applications.schedulePurge(applicationId, purgeAfter);
      await this.audit.record({
        adminId,
        action: 'provider_application.reject',
        entityType: 'ProviderApplication',
        entityId: applicationId,
        before: { status: 'PENDING' },
        after: { status: 'REJECTED', reason, documentsPurgeAfter: purgeAfter },
        ipAddress: meta.ip,
        userAgent: meta.userAgent,
      });
      return app;
    });
    await this.notifications.notify({
      userId: app.userId,
      type: 'PROVIDER_APPLICATION_REJECTED',
      title: 'Application not approved',
      body: `Your provider application was not approved: ${reason}`,
      data: { applicationId },
    });
    return this.applications.findById(applicationId);
  }

  /** Detail view for admins, with short-lived signed document URLs. Viewing ID documents is audited. */
  async adminDetail(adminId: string, applicationId: string, meta: { ip?: string; userAgent?: string }) {
    const app = await this.applications.findById(applicationId);
    if (!app) throw Errors.notFound('Application');
    const documents = await Promise.all(
      app.documents.map(async (d) => ({
        id: d.id,
        type: d.type,
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes,
        purgedAt: d.purgedAt,
        createdAt: d.createdAt,
        url: d.purgedAt ? null : await this.storage.signedReadUrl(d.storageKey, 300),
      })),
    );
    if (documents.some((d) => d.url)) {
      await this.audit.record({
        adminId,
        action: 'provider_application.view_documents',
        entityType: 'ProviderApplication',
        entityId: applicationId,
        ipAddress: meta.ip,
        userAgent: meta.userAgent,
      });
    }
    const user = await this.users.findById(app.userId);
    return { ...app, documents, user: user && { id: user.id, name: user.name, email: user.email, status: user.status } };
  }

  /** Daily job: delete ID documents past their retention date. */
  async purgeExpiredDocuments(): Promise<number> {
    let purged = 0;
    for (;;) {
      const due = await this.applications.documentsDueForPurge(new Date(), 100);
      if (due.length === 0) return purged;
      for (const d of due) {
        try {
          await this.storage.delete(d.storageKey);
          await this.applications.markPurged(d.id);
          purged++;
        } catch (err) {
          this.logger.error(`Failed to purge document ${d.id}`, (err as Error).stack);
          return purged; // retry tomorrow rather than loop on a failing object
        }
      }
    }
  }
}
