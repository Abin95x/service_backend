import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Errors } from '../../../shared/domain/errors';
import { CurrentUser, UserOnly, type UserPrincipal } from '../../../shared/presentation/http/auth.decorators';
import { cursorQuerySchema } from '../../../shared/presentation/http/pagination';
import { MAX_IMAGE_BYTES } from '../../storage/application/upload-processor';
import { UserPresenter } from '../../users/presentation/user.presenter';
import { ChatUseCases } from '../application/chat.use-cases';
import { sendMessageSchema, toSendInput } from './chat.schemas';

class MessagesQueryDto extends createZodDto(cursorQuerySchema.extend({ limit: z.coerce.number().int().min(1).max(100).default(30) })) {}
class SendMessageDto extends createZodDto(sendMessageSchema) {}
class ImageCaptionDto extends createZodDto(z.object({ caption: z.string().trim().max(500).optional() })) {}

export const CHAT_THROTTLE = { default: { limit: 60, ttl: 60_000 } };

@ApiTags('Chat')
@ApiBearerAuth()
@UserOnly()
@Controller('chats')
export class ChatController {
  constructor(
    private readonly chat: ChatUseCases,
    private readonly users: UserPresenter,
  ) {}

  @Get()
  async rooms(@CurrentUser() me: UserPrincipal) {
    const rows = await this.chat.listRooms(me.userId);
    return Promise.all(
      rows.map(async (r) => ({
        id: r.room.id,
        status: r.room.status,
        closedAt: r.room.closedAt,
        job: r.job,
        counterpart: this.users.public(r.counterpart),
        role: r.room.ownerId === me.userId ? 'OWNER' : 'PROVIDER',
        lastMessage: r.lastMessage ? await this.chat.toView(r.lastMessage) : null,
        unreadCount: r.unreadCount,
        createdAt: r.room.createdAt,
      })),
    );
  }

  @Get(':id')
  async room(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    const room = await this.chat.roomFor(me.userId, id);
    return {
      id: room.id,
      jobId: room.jobId,
      status: room.status,
      closedAt: room.closedAt,
      role: room.ownerId === me.userId ? 'OWNER' : 'PROVIDER',
      counterpartLastReadAt: room.ownerId === me.userId ? room.providerLastReadAt : room.ownerLastReadAt,
    };
  }

  /** Newest first. Pass `cursor` (oldest message id you have) to load older messages. */
  @Get(':id/messages')
  async messages(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Query() q: MessagesQueryDto) {
    const rows = await this.chat.messages(me.userId, id, q.cursor, q.limit);
    const hasMore = rows.length > q.limit;
    const items = hasMore ? rows.slice(0, q.limit) : rows;
    return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
  }

  /** REST fallback; the app normally sends over the socket. */
  @Post(':id/messages')
  @Throttle(CHAT_THROTTLE)
  send(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: SendMessageDto) {
    return this.chat.send(me.userId, id, toSendInput(body));
  }

  @Post(':id/images')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, caption: { type: 'string' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } }))
  sendImage(
    @CurrentUser() me: UserPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ImageCaptionDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw Errors.validation('FILE_REQUIRED', 'Attach an image in the "file" field');
    return this.chat.sendImage(me.userId, id, file, body.caption ?? null);
  }

  @Post(':id/read')
  @HttpCode(204)
  async read(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    await this.chat.markRead(me.userId, id);
  }

  @Post(':id/close')
  @HttpCode(204)
  async close(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    await this.chat.close(me.userId, id);
  }
}
