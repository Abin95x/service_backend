import type { JobStatus, ReportReason, ReportStatus, UserStatus } from '../../../shared/domain/enums';

/** Read-only queries for the admin panel tables. */
export abstract class AdminReadModel {
  abstract stats(): Promise<Record<string, number>>;
  abstract listUsers(
    f: { q?: string; status?: UserStatus; isProvider?: boolean },
    skip: number,
    take: number,
  ): Promise<[unknown[], number]>;
  abstract userDetail(id: string): Promise<unknown | null>;
  abstract listJobs(f: { q?: string; status?: JobStatus; categoryId?: string; ownerId?: string }, skip: number, take: number): Promise<[unknown[], number]>;
  abstract jobExtras(jobId: string): Promise<{ requests: unknown[]; chatRoomId: string | null }>;
  abstract listReports(f: { status?: ReportStatus; reason?: ReportReason; reportedUserId?: string; jobId?: string }, skip: number, take: number): Promise<[unknown[], number]>;
  abstract reportDetail(id: string): Promise<unknown | null>;
  abstract listAuditLogs(
    f: { adminId?: string; entityType?: string; entityId?: string; action?: string },
    skip: number,
    take: number,
  ): Promise<[unknown[], number]>;
}
