import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { REPORT_REASONS } from '../../../shared/domain/enums';
import { CurrentUser, UserOnly, type UserPrincipal } from '../../../shared/presentation/http/auth.decorators';
import { UserPresenter } from '../../users/presentation/user.presenter';
import { SafetyUseCases } from '../application/safety.use-cases';

class CreateReportDto extends createZodDto(
  z.object({
    reportedUserId: z.uuid().optional(),
    jobId: z.uuid().optional(),
    chatRoomId: z.uuid().optional(),
    messageId: z.uuid().optional(),
    reason: z.enum(REPORT_REASONS),
    details: z.string().trim().max(2000).optional(),
  }),
) {}

@ApiTags('Safety')
@ApiBearerAuth()
@UserOnly()
@Controller()
export class SafetyController {
  constructor(
    private readonly safety: SafetyUseCases,
    private readonly presenter: UserPresenter,
  ) {}

  @Post('users/:id/block')
  @HttpCode(204)
  async block(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    await this.safety.block(me.userId, id);
  }

  @Delete('users/:id/block')
  @HttpCode(204)
  async unblock(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    await this.safety.unblock(me.userId, id);
  }

  @Get('me/blocks')
  async blocks(@CurrentUser() me: UserPrincipal) {
    const rows = await this.safety.listBlocked(me.userId);
    return rows.map((r) => ({ ...this.presenter.public(r), blockedAt: r.blockedAt }));
  }

  @Post('reports')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async report(@CurrentUser() me: UserPrincipal, @Body() body: CreateReportDto) {
    const r = await this.safety.report({ ...body, reporterId: me.userId });
    return { id: r.id, status: r.status, createdAt: r.createdAt };
  }
}
