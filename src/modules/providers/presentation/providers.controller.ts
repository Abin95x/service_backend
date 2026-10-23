import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Errors } from '../../../shared/domain/errors';
import {
  AdminOnly,
  CurrentAdmin,
  CurrentUser,
  ProviderOnly,
  ReqMeta,
  UserOnly,
  type AdminPrincipal,
  type RequestMeta,
  type UserPrincipal,
} from '../../../shared/presentation/http/auth.decorators';
import { offsetQuerySchema } from '../../../shared/presentation/http/pagination';
import { abn, auPhone, auState, jsonString, postcode, suburb } from '../../../shared/presentation/http/schemas';
import { MAX_DOCUMENT_BYTES } from '../../storage/application/upload-processor';
import { UPLOAD_THROTTLE } from '../../users/presentation/me.controller';
import { ProviderApplicationUseCases } from '../application/provider-application.use-cases';
import { ProviderProfileUseCases } from '../application/provider-profile.use-cases';
import { ProviderApplicationRepository } from '../domain/provider';

const isoDate = z.iso.date().transform((d) => new Date(`${d}T00:00:00Z`));

export const applicationPayloadSchema = z.object({
  legalName: z.string().trim().min(2).max(120),
  phone: auPhone,
  suburb,
  state: auState,
  postcode,
  bio: z.string().trim().max(2000).nullish(),
  abn,
  categoryIds: z.array(z.uuid()).min(1).max(10),
  licences: z
    .array(
      z.object({
        categoryId: z.uuid(),
        state: auState,
        licenceNumber: z.string().trim().min(3).max(40),
        licenceClass: z.string().trim().max(80).nullish(),
        expiresAt: isoDate.nullish(),
      }),
    )
    .max(20)
    .default([]),
  insurance: z
    .object({
      provider: z.string().trim().min(2).max(120),
      policyNumber: z.string().trim().min(3).max(60),
      expiresAt: isoDate.nullish(),
    })
    .nullish(),
});

class SubmitApplicationDto extends createZodDto(z.object({ payload: jsonString(applicationPayloadSchema) })) {}
class UpdateProviderProfileDto extends createZodDto(
  z.object({ bio: z.string().trim().max(2000).nullable().optional(), categoryIds: z.array(z.uuid()).max(10).optional() }),
) {}
class AbnParamDto extends createZodDto(z.object({ abn })) {}
class ListApplicationsDto extends createZodDto(
  offsetQuerySchema.extend({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(), q: z.string().trim().max(100).optional() }),
) {}
class RejectDto extends createZodDto(z.object({ reason: z.string().trim().min(5).max(1000) })) {}
class SuspendDto extends createZodDto(z.object({ reason: z.string().trim().min(5).max(1000) })) {}

type Files = { idDocument?: Express.Multer.File[]; licenceDocuments?: Express.Multer.File[]; insuranceDocument?: Express.Multer.File[] };

@ApiTags('Provider')
@ApiBearerAuth()
@UserOnly()
@Controller('provider')
export class ProviderController {
  constructor(
    private readonly applications: ProviderApplicationUseCases,
    private readonly profiles: ProviderProfileUseCases,
  ) {}

  @Get('abn/:abn')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  checkAbn(@Param() p: AbnParamDto) {
    return this.applications.checkAbn(p.abn);
  }

  /** Latest application (any status), or null. */
  @Get('application')
  async myApplication(@CurrentUser() me: UserPrincipal) {
    const app = await this.applications.latestForUser(me.userId);
    if (!app) return null;
    // Never return storage keys to the client.
    return { ...app, documents: app.documents.map(({ storageKey: _k, ...d }) => d) };
  }

  /**
   * multipart/form-data:
   * - payload: JSON string (see schema)
   * - idDocument: 1 file (image or PDF), required
   * - licenceDocuments: up to 5 files
   * - insuranceDocument: 1 file
   */
  @Post('applications')
  @Throttle(UPLOAD_THROTTLE)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['payload', 'idDocument'],
      properties: {
        payload: { type: 'string', description: 'JSON: legalName, phone, suburb, state, postcode, bio, abn, categoryIds, licences[], insurance' },
        idDocument: { type: 'string', format: 'binary' },
        licenceDocuments: { type: 'array', items: { type: 'string', format: 'binary' } },
        insuranceDocument: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'idDocument', maxCount: 1 },
        { name: 'licenceDocuments', maxCount: 5 },
        { name: 'insuranceDocument', maxCount: 1 },
      ],
      { limits: { fileSize: MAX_DOCUMENT_BYTES, files: 7 } },
    ),
  )
  async submit(@CurrentUser() me: UserPrincipal, @Body() body: SubmitApplicationDto, @UploadedFiles() files: Files = {}) {
    if (!files.idDocument?.length) throw Errors.validation('ID_DOCUMENT_REQUIRED', 'Upload a photo ID in the "idDocument" field');
    const app = await this.applications.submit(me.userId, body.payload, {
      idDocument: files.idDocument,
      licenceDocuments: files.licenceDocuments,
      insuranceDocument: files.insuranceDocument,
    });
    return { ...app, documents: app.documents.map(({ storageKey: _k, ...d }) => d) };
  }

  @ProviderOnly()
  @Get('profile')
  profile(@CurrentUser() me: UserPrincipal) {
    return this.profiles.getWithApproved(me.userId);
  }

  @ProviderOnly()
  @Patch('profile')
  async updateProfile(@CurrentUser() me: UserPrincipal, @Body() body: UpdateProviderProfileDto) {
    await this.profiles.update(me.userId, body);
    return this.profiles.getWithApproved(me.userId);
  }
}

@ApiTags('Admin / Providers')
@ApiBearerAuth()
@AdminOnly('SUPER_ADMIN', 'ADMIN')
@Controller('admin')
export class AdminProvidersController {
  constructor(
    private readonly useCases: ProviderApplicationUseCases,
    private readonly profiles: ProviderProfileUseCases,
    private readonly applications: ProviderApplicationRepository,
  ) {}

  @Get('provider-applications')
  async list(@Query() q: ListApplicationsDto) {
    const [items, total] = await this.applications.list({ status: q.status, q: q.q }, (q.page - 1) * q.pageSize, q.pageSize);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  @Get('provider-applications/:id')
  detail(@CurrentAdmin() admin: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @ReqMeta() meta: RequestMeta) {
    return this.useCases.adminDetail(admin.adminId, id, meta);
  }

  @Post('provider-applications/:id/approve')
  approve(@CurrentAdmin() admin: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @ReqMeta() meta: RequestMeta) {
    return this.useCases.approve(admin.adminId, id, meta);
  }

  @Post('provider-applications/:id/reject')
  reject(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.useCases.reject(admin.adminId, id, body.reason, meta);
  }

  @Post('providers/:userId/suspend')
  suspend(
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: SuspendDto,
    @ReqMeta() meta: RequestMeta,
  ) {
    return this.profiles.setStatus(admin.adminId, userId, 'SUSPENDED', body.reason, meta);
  }

  @Post('providers/:userId/unsuspend')
  unsuspend(@CurrentAdmin() admin: AdminPrincipal, @Param('userId', ParseUUIDPipe) userId: string, @ReqMeta() meta: RequestMeta) {
    return this.profiles.setStatus(admin.adminId, userId, 'ACTIVE', null, meta);
  }
}
