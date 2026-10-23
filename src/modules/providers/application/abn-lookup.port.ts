export interface AbnDetails {
  abn: string;
  /** e.g. "Active", "Cancelled" */
  status: string;
  entityName: string;
  businessNames: string[];
  gstRegistered: boolean;
  raw: unknown;
}

/** Port: Australian Business Register lookup. */
export abstract class AbnLookup {
  /** Returns null when the ABN is not on the register. Throws AppError UPSTREAM when the service is unavailable. */
  abstract lookup(abn: string): Promise<AbnDetails | null>;
}
