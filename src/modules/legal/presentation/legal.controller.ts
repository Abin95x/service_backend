import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { LEGAL_DOCUMENT_TYPES } from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';
import {
  AdminOnly,
  CurrentAdmin,
  CurrentUser,
  Public,
  ReqMeta,
  UserOnly,
  type AdminPrincipal,
  type RequestMeta,
  type UserPrincipal,
} from '../../../shared/presentation/http/auth.decorators';
import { AdminLegalUseCases, LegalService } from '../application/legal.use-cases';
import { LegalDocumentRepository } from '../domain/legal-document';

class AcceptLegalDto extends createZodDto(z.object({ documentIds: z.array(z.uuid()).min(1).max(10) })) {}
class CreateLegalDto extends createZodDto(
  z.object({
    type: z.enum(LEGAL_DOCUMENT_TYPES),
    version: z.string().trim().min(1).max(40),
    title: z.string().trim().min(1).max(200),
    contentMd: z.string().min(1).max(200_000),
  }),
) {}
class UpdateLegalDto extends createZodDto(
  z.object({ title: z.string().trim().min(1).max(200).optional(), contentMd: z.string().min(1).max(200_000).optional() }),
) {}

@ApiTags('Legal')
@Controller('legal')
export class LegalController {
  constructor(
    private readonly legal: LegalService,
    private readonly docs: LegalDocumentRepository,
  ) {}

  @Public()
  @Get('current')
  current() {
    return this.legal.current();
  }

  @Public()
  @Get('documents/:id')
  async document(@Param('id', ParseUUIDPipe) id: string) {
    const doc = await this.docs.findById(id);
    if (!doc || !doc.publishedAt) throw Errors.notFound('Legal document');
    return doc;
  }

  @ApiBearerAuth()
  @UserOnly()
  @Get('pending')
  pending(@CurrentUser() me: UserPrincipal) {
    return this.legal.pendingFor(me.userId);
  }

  @ApiBearerAuth()
  @UserOnly()
  @Post('accept')
  @HttpCode(204)
  async accept(@CurrentUser() me: UserPrincipal, @Body() body: AcceptLegalDto, @ReqMeta() meta: RequestMeta) {
    await this.legal.accept(me.userId, body.documentIds, { ipAddress: meta.ip, userAgent: meta.userAgent });
  }
}

@ApiTags('Admin / Legal')
@ApiBearerAuth()
@AdminOnly('SUPER_ADMIN', 'ADMIN')
@Controller('admin/legal')
export class AdminLegalController {
  constructor(private readonly legal: AdminLegalUseCases) {}

  @Get()
  list() {
    return this.legal.list();
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.legal.get(id);
  }

  @Post()
  create(@CurrentAdmin() admin: AdminPrincipal, @Body() body: CreateLegalDto) {
    return this.legal.createDraft(admin.adminId, body);
  }

  @Patch(':id')
  update(@CurrentAdmin() admin: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateLegalDto) {
    return this.legal.updateDraft(admin.adminId, id, body);
  }

  @Post(':id/publish')
  publish(@CurrentAdmin() admin: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.legal.publish(admin.adminId, id);
  }
}
