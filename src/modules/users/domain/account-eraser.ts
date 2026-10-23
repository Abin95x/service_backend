export interface ErasureResult {
  /** Storage objects to delete once the transaction has committed. */
  objectKeys: string[];
  /** People affected by cancelled/unassigned jobs. */
  affected: Array<{ userId: string; jobId: string; jobTitle: string; reason: 'JOB_CANCELLED' | 'PROVIDER_LEFT' }>;
}

/**
 * Port: erases a user's personal data (account deletion, APP 11.2).
 *
 * Kept for records: the anonymised user row, jobs (without exact address or
 * images), chat messages (needed for reports and disputes), reports, legal
 * acceptances and audit logs.
 * Deleted: sessions, devices, notifications, blocks, provider profile and
 * applications (including ID documents), job addresses and images, photo.
 */
export abstract class AccountEraser {
  abstract erase(userId: string): Promise<ErasureResult>;
}
