import { Injectable } from '@nestjs/common';
import { Errors } from '../../../shared/domain/errors';
import { UserRepository } from '../../users/domain/user';
import { BlockRepository, NewReport, ReportRepository } from '../domain/safety';

/** Lookups used to check that a report's references are visible to the reporter. */
export abstract class ReportContextReader {
  abstract jobOwner(jobId: string): Promise<string | null>;
  abstract chatParticipants(roomId: string): Promise<[string, string] | null>;
  abstract messageRoom(messageId: string): Promise<{ roomId: string; senderId: string | null } | null>;
}

@Injectable()
export class SafetyUseCases {
  constructor(
    private readonly blocks: BlockRepository,
    private readonly reports: ReportRepository,
    private readonly users: UserRepository,
    private readonly context: ReportContextReader,
  ) {}

  async block(me: string, otherId: string) {
    if (me === otherId) throw Errors.validation('CANNOT_BLOCK_SELF', 'You cannot block yourself');
    if (!(await this.users.findById(otherId))) throw Errors.notFound('User');
    await this.blocks.block(me, otherId);
  }

  unblock(me: string, otherId: string) {
    return this.blocks.unblock(me, otherId);
  }

  listBlocked(me: string) {
    return this.blocks.listBlocked(me);
  }

  async report(input: NewReport) {
    let reportedUserId = input.reportedUserId ?? null;

    if (input.messageId) {
      const m = await this.context.messageRoom(input.messageId);
      if (!m) throw Errors.notFound('Message');
      input.chatRoomId ??= m.roomId;
      if (input.chatRoomId !== m.roomId) throw Errors.validation('INVALID_REPORT', 'Message is not in that chat');
      reportedUserId ??= m.senderId;
    }
    if (input.chatRoomId) {
      const parties = await this.context.chatParticipants(input.chatRoomId);
      if (!parties || !parties.includes(input.reporterId)) throw Errors.notFound('Chat');
      reportedUserId ??= parties.find((p) => p !== input.reporterId) ?? null;
    }
    if (input.jobId) {
      const owner = await this.context.jobOwner(input.jobId);
      if (!owner) throw Errors.notFound('Job');
      reportedUserId ??= owner;
    }
    if (!reportedUserId && !input.jobId) throw Errors.validation('INVALID_REPORT', 'Say who or what you are reporting');
    if (reportedUserId === input.reporterId) throw Errors.validation('INVALID_REPORT', 'You cannot report yourself');
    if (reportedUserId && !(await this.users.findById(reportedUserId))) throw Errors.notFound('User');

    return this.reports.create({ ...input, reportedUserId });
  }
}
