import type { ReportReason, ReportStatus } from '../../../shared/domain/enums';

export abstract class BlockRepository {
  abstract block(blockerId: string, blockedId: string): Promise<void>;
  abstract unblock(blockerId: string, blockedId: string): Promise<void>;
  abstract listBlocked(blockerId: string): Promise<Array<{ id: string; name: string; photoKey: string | null; blockedAt: Date }>>;
  /** True if either user has blocked the other. */
  abstract isBlockedEitherWay(a: string, b: string): Promise<boolean>;
  /** Users this user has blocked or been blocked by. */
  abstract relatedBlockIds(userId: string): Promise<string[]>;
}

export interface NewReport {
  reporterId: string;
  reportedUserId?: string | null;
  jobId?: string | null;
  chatRoomId?: string | null;
  messageId?: string | null;
  reason: ReportReason;
  details?: string | null;
}

export interface Report extends Required<NewReport> {
  id: string;
  status: ReportStatus;
  resolvedById: string | null;
  resolvedAt: Date | null;
  resolutionNote: string | null;
  createdAt: Date;
}

export abstract class ReportRepository {
  abstract create(input: NewReport): Promise<Report>;
  abstract findById(id: string): Promise<Report | null>;
  abstract update(id: string, input: { status: ReportStatus; resolvedById?: string; resolutionNote?: string | null }): Promise<Report>;
}
