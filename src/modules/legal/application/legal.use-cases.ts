import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import type { LegalDocumentType } from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';
import { AuditLog } from '../../audit/application/audit-log.port';
import { AcceptanceMeta, LegalDocumentRepository, LegalDocumentSummary } from '../domain/legal-document';

@Injectable()
export class LegalService {
  constructor(private readonly docs: LegalDocumentRepository) {}

  current() {
    return this.docs.currentDocuments();
  }

  /** Current documents the user has not accepted yet. */
  async pendingFor(userId: string): Promise<LegalDocumentSummary[]> {
    const [current, accepted] = await Promise.all([this.docs.currentDocuments(), this.docs.acceptedDocumentIds(userId)]);
    return current.filter((d) => !accepted.has(d.id));
  }

  /**
   * Records acceptance. Only current published versions can be accepted.
   * Pass `requireAll` at signup: every current document must be included.
   */
  async accept(userId: string, documentIds: string[], meta: AcceptanceMeta, requireAll = false) {
    const current = await this.docs.currentDocuments();
    if (current.length === 0) throw Errors.unprocessable('LEGAL_NOT_CONFIGURED', 'Terms and Privacy Policy are not published yet');
    const currentIds = new Set(current.map((d) => d.id));
    const unknown = documentIds.filter((id) => !currentIds.has(id));
    if (unknown.length) {
      throw Errors.unprocessable('LEGAL_VERSION_OUTDATED', 'One or more documents are not the current version', {
        documents: current,
      });
    }
    if (requireAll && current.some((d) => !documentIds.includes(d.id))) {
      throw Errors.unprocessable('LEGAL_ACCEPTANCE_REQUIRED', 'You must accept the Terms of Service and Privacy Policy', {
        documents: current,
      });
    }
    await this.docs.recordAcceptance(userId, documentIds, meta);
  }
}

@Injectable()
export class AdminLegalUseCases {
  constructor(
    private readonly docs: LegalDocumentRepository,
    private readonly uow: UnitOfWork,
    private readonly audit: AuditLog,
  ) {}

  list() {
    return this.docs.list();
  }

  async get(id: string) {
    const doc = await this.docs.findById(id);
    if (!doc) throw Errors.notFound('Legal document');
    return doc;
  }

  createDraft(adminId: string, input: { type: LegalDocumentType; version: string; title: string; contentMd: string }) {
    return this.uow.run(async () => {
      const doc = await this.docs.create(input);
      await this.audit.record({ adminId, action: 'legal_document.create', entityType: 'LegalDocument', entityId: doc.id, after: { type: doc.type, version: doc.version } });
      return doc;
    });
  }

  updateDraft(adminId: string, id: string, input: { title?: string; contentMd?: string }) {
    return this.uow.run(async () => {
      const doc = await this.get(id);
      if (doc.publishedAt) throw Errors.conflict('LEGAL_DOCUMENT_PUBLISHED', 'Published documents cannot be edited. Create a new version.');
      const updated = await this.docs.update(id, input);
      await this.audit.record({ adminId, action: 'legal_document.update', entityType: 'LegalDocument', entityId: id });
      return updated;
    });
  }

  publish(adminId: string, id: string) {
    return this.uow.run(async () => {
      const doc = await this.get(id);
      if (doc.publishedAt) throw Errors.conflict('LEGAL_DOCUMENT_PUBLISHED', 'Document is already published');
      const published = await this.docs.publish(id);
      await this.audit.record({ adminId, action: 'legal_document.publish', entityType: 'LegalDocument', entityId: id, after: { version: doc.version } });
      return published;
    });
  }
}
