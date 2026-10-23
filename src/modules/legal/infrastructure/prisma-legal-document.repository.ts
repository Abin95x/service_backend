import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import {
  AcceptanceMeta,
  LegalDocument,
  LegalDocumentRepository,
  REQUIRED_LEGAL_TYPES,
} from '../domain/legal-document';

const summary = { id: true, type: true, version: true, title: true, publishedAt: true, createdAt: true } as const;

@Injectable()
export class PrismaLegalDocumentRepository extends LegalDocumentRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async currentDocuments() {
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

  update(id: string, input: Partial<Pick<LegalDocument, 'title' | 'contentMd'>>) {
    return this.prisma.db.legalDocument.update({ where: { id }, data: input });
  }

  publish(id: string) {
    return this.prisma.db.legalDocument.update({ where: { id }, data: { publishedAt: new Date() } });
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
