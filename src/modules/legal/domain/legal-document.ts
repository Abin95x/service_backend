import type { LegalDocumentType } from '../../../shared/domain/enums';

export interface LegalDocument {
  id: string;
  type: LegalDocumentType;
  version: string;
  title: string;
  contentMd: string;
  publishedAt: Date | null;
  createdAt: Date;
}

export type LegalDocumentSummary = Omit<LegalDocument, 'contentMd'>;

/** Documents every user must have accepted. */
export const REQUIRED_LEGAL_TYPES: LegalDocumentType[] = ['TERMS_OF_SERVICE', 'PRIVACY_POLICY'];

export interface AcceptanceMeta {
  ipAddress?: string;
  userAgent?: string;
}

export abstract class LegalDocumentRepository {
  /** Latest published version of each required type. */
  abstract currentDocuments(): Promise<LegalDocumentSummary[]>;
  abstract findById(id: string): Promise<LegalDocument | null>;
  abstract list(): Promise<LegalDocumentSummary[]>;
  abstract create(input: Pick<LegalDocument, 'type' | 'version' | 'title' | 'contentMd'>): Promise<LegalDocument>;
  abstract update(id: string, input: Partial<Pick<LegalDocument, 'title' | 'contentMd'>>): Promise<LegalDocument>;
  abstract publish(id: string): Promise<LegalDocument>;
  abstract acceptedDocumentIds(userId: string): Promise<Set<string>>;
  abstract recordAcceptance(userId: string, documentIds: string[], meta: AcceptanceMeta): Promise<void>;
}
