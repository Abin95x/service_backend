import { Injectable } from '@nestjs/common';
import { CacheKeys, CacheTtl } from '../../../shared/infrastructure/cache/cache-keys';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import {
  AcceptanceMeta,
  LegalDocument,
  LegalDocumentRepository,
  LegalDocumentSummary,
  REQUIRED_LEGAL_TYPES,
} from '../domain/legal-document';

const summary = { id: true, type: true, version: true, title: true, publishedAt: true, createdAt: true } as const;

@Injectable()
export class PrismaLegalDocumentRepository extends LegalDocumentRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {
    super();
  }

  // Read on every sign-in and profile load; cleared when a document is edited or published.
  async currentDocuments(): Promise<LegalDocumentSummary[]> {
    const docs = await this.cache.wrap(CacheKeys.currentLegalDocuments, CacheTtl.legal, () => this.loadCurrentDocuments());
    // JSON turns Dates into strings.
    return docs.map((d) => ({ ...d, publishedAt: d.publishedAt && new Date(d.publishedAt), createdAt: new Date(d.createdAt) }));
  }

  private async loadCurrentDocuments() {
    const docs = await Promise.all(
      REQUIRED_LEGAL_TYPES.map((type) =>
        this.prisma.db.legalDocument.findFirst({
          where: { type, publishedAt: { not: null, lte: new Date() } },
          orderBy: { publishedAt: 'desc' },
          select: summary,
        }),
      ),
    );
    return docs.filter((d) => d !== null);
  }

  findById(id: string) {
    return this.prisma.db.legalDocument.findUnique({ where: { id } });
  }

  list() {
    return this.prisma.db.legalDocument.findMany({ orderBy: [{ type: 'asc' }, { createdAt: 'desc' }], select: summary });
  }

  create(input: Pick<LegalDocument, 'type' | 'version' | 'title' | 'contentMd'>) {
    return this.prisma.db.legalDocument.create({ data: input });
  }

  async update(id: string, input: Partial<Pick<LegalDocument, 'title' | 'contentMd'>>) {
    const doc = await this.prisma.db.legalDocument.update({ where: { id }, data: input });
    await this.prisma.afterCommit(() => this.cache.del(CacheKeys.currentLegalDocuments));
    return doc;
  }

  async publish(id: string) {
    const doc = await this.prisma.db.legalDocument.update({ where: { id }, data: { publishedAt: new Date() } });
    await this.prisma.afterCommit(() => this.cache.del(CacheKeys.currentLegalDocuments));
    return doc;
  }

  async acceptedDocumentIds(userId: string) {
    const rows = await this.prisma.db.legalAcceptance.findMany({ where: { userId }, select: { legalDocumentId: true } });
    return new Set(rows.map((r) => r.legalDocumentId));
  }

  async recordAcceptance(userId: string, documentIds: string[], meta: AcceptanceMeta) {
    await this.prisma.db.legalAcceptance.createMany({
      data: documentIds.map((legalDocumentId) => ({ userId, legalDocumentId, ...meta })),
      skipDuplicates: true,
    });
  }
}
