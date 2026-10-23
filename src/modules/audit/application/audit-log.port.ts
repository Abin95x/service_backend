export interface AuditEntry {
  adminId: string;
  /** dot.case verb, e.g. "provider_application.approve" */
  action: string;
  entityType: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  ipAddress?: string;
  userAgent?: string;
}

/** Port: append-only log of admin actions. Joins the current transaction when called inside UnitOfWork. */
export abstract class AuditLog {
  abstract record(entry: AuditEntry): Promise<void>;
}
