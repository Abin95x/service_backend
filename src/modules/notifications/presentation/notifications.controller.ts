import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Errors } from '../../../shared/domain/errors';
import { CurrentUser, UserOnly, type UserPrincipal } from '../../../shared/presentation/http/auth.decorators';
import { cursorQuerySchema, toPage } from '../../../shared/presentation/http/pagination';
import { DeviceTokenRepository, NotificationRepository } from '../domain/notification.repository';

class CursorQueryDto extends createZodDto(cursorQuerySchema) {}
class RegisterDeviceDto extends createZodDto(
  z.object({ token: z.string().min(10).max(4096), platform: z.enum(['IOS', 'ANDROID']) }),
) {}
class RemoveDeviceDto extends createZodDto(z.object({ token: z.string().min(10).max(4096) })) {}

@ApiTags('Notifications')
@ApiBearerAuth()
@UserOnly()
@Controller()
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationRepository,
    private readonly devices: DeviceTokenRepository,
  ) {}

  @Get('notifications')
  async list(@CurrentUser() me: UserPrincipal, @Query() q: CursorQueryDto) {
    const rows = await this.notifications.listForUser(me.userId, q.cursor, q.limit);
    return toPage(rows, q.limit);
  }

  @Get('notifications/unread-count')
  async unread(@CurrentUser() me: UserPrincipal) {
    return { count: await this.notifications.unreadCount(me.userId) };
  }

  @Post('notifications/:id/read')
  @HttpCode(204)
  async read(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    const ok = await this.notifications.markRead(me.userId, id);
    if (!ok) throw Errors.notFound('Notification');
  }

  @Post('notifications/read-all')
  @HttpCode(204)
  async readAll(@CurrentUser() me: UserPrincipal) {
    await this.notifications.markAllRead(me.userId);
  }

  @Post('me/devices')
  @HttpCode(204)
  async registerDevice(@CurrentUser() me: UserPrincipal, @Body() body: RegisterDeviceDto) {
    await this.devices.upsert(me.userId, body.token, body.platform);
  }

  @Delete('me/devices')
  @HttpCode(204)
  async removeDevice(@CurrentUser() me: UserPrincipal, @Body() body: RemoveDeviceDto) {
    await this.devices.remove(me.userId, body.token);
  }
}
