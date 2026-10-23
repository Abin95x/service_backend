import type {
  ApplicationDocumentType,
  AustralianState,
  ProviderApplicationStatus,
  ProviderStatus,
} from '../../../shared/domain/enums';

export interface LicenceInput {
  categoryId: string;
  state: AustralianState;
  licenceNumber: string;
  licenceClass?: string | null;
  expiresAt?: Date | null;
}

export interface DocumentInput {
  type: ApplicationDocumentType;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
}

export interface NewApplication {
  id: string;
  userId: string;
  legalName: string;
  phone: string;
  suburb: string;
  state: AustralianState;
  postcode: string;
  bio?: string | null;
  abn: string;
  abnEntityName: string;
  abnStatus: string;
  abnGstRegistered: boolean;
  abnLookupResponse: unknown;
  insuranceProvider?: string | null;
  insurancePolicyNumber?: string | null;
  insuranceExpiresAt?: Date | null;
  categoryIds: string[];
  licences: LicenceInput[];
  documents: DocumentInput[];
}

export interface ApplicationDocument extends DocumentInput {
  id: string;
  purgedAt: Date | null;
  createdAt: Date;
}

export interface ProviderApplication {
  id: string;
  userId: string;
  status: ProviderApplicationStatus;
  legalName: string;
  phone: string;
  suburb: string;
  state: AustralianState;
  postcode: string;
  bio: string | null;
  abn: string;
  abnEntityName: string | null;
  abnStatus: string | null;
  abnGstRegistered: boolean | null;
  abnCheckedAt: Date | null;
  insuranceProvider: string | null;
  insurancePolicyNumber: string | null;
  insuranceExpiresAt: Date | null;
  rejectionReason: string | null;
  reviewedById: string | null;
  reviewedAt: Date | null;
  submittedAt: Date;
  categories: Array<{ id: string; name: string }>;
  licences: Array<LicenceInput & { id: string; categoryName: string }>;
  documents: ApplicationDocument[];
}

export interface ProviderProfile {
  userId: string;
  status: ProviderStatus;
  bio: string | null;
  abn: string;
  gstRegistered: boolean;
  approvedApplicationId: string;
  approvedAt: Date;
  categories: Array<{ id: string; name: string; slug: string }>;
}

export abstract class ProviderApplicationRepository {
  abstract create(input: NewApplication): Promise<ProviderApplication>;
  abstract findById(id: string): Promise<ProviderApplication | null>;
  abstract findLatestForUser(userId: string): Promise<ProviderApplication | null>;
  abstract hasPending(userId: string): Promise<boolean>;
  abstract list(
    filter: { status?: ProviderApplicationStatus; q?: string },
    skip: number,
    take: number,
  ): Promise<[Array<Omit<ProviderApplication, 'licences' | 'documents'> & { userName: string; userEmail: string | null }>, number]>;
  /** Conditional update; returns false if the application was no longer PENDING. */
  abstract markReviewed(
    id: string,
    input: { status: 'APPROVED' | 'REJECTED'; adminId: string; rejectionReason?: string },
  ): Promise<boolean>;
  abstract schedulePurge(applicationId: string, purgeAfter: Date): Promise<void>;
  abstract documentsDueForPurge(now: Date, take: number): Promise<Array<{ id: string; storageKey: string }>>;
  abstract markPurged(documentId: string): Promise<void>;
}

export abstract class ProviderProfileRepository {
  abstract findByUserId(userId: string): Promise<ProviderProfile | null>;
  /** Creates the profile on first approval, or points it at the newly approved application. */
  abstract upsertFromApplication(app: ProviderApplication): Promise<ProviderProfile>;
  abstract update(userId: string, input: { bio?: string | null; categoryIds?: string[] }): Promise<ProviderProfile>;
  abstract setStatus(userId: string, status: ProviderStatus, reason?: string | null): Promise<ProviderProfile>;
}
