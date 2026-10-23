import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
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
import { auState, ianaAuTimezone, postcode, suburb } from '../../../shared/presentation/http/schemas';
import { MAX_IMAGE_BYTES } from '../../storage/application/upload-processor';
import { LegalService } from '../../legal/application/legal.use-cases';
import { ProfileUseCases } from '../application/profile.use-cases';
import { UserPresenter } from './user.presenter';

class UpdateProfileDto extends createZodDto(
  z
    .object({
      name: z.string().trim().min(1).max(80),
      phone: z.string().trim().min(8).max(20).nullable(),
      suburb: suburb.nullable(),
      state: auState.nullable(),
      postcode: postcode.nullable(),
      timezone: ianaAuTimezone,
    })
    .partial(),
) {}

class DeleteAccountDto extends createZodDto(z.object({ confirm: z.literal('DELETE') })) {}

export const UPLOAD_THROTTLE = { default: { limit: 20, ttl: 60_000 } };

@ApiTags('Me')
@ApiBearerAuth()
@UserOnly()
@Controller('me')
export class MeController {
  constructor(
    private readonly profile: ProfileUseCases,
    private readonly presenter: UserPresenter,
    private readonly legal: LegalService,
  ) {}

  @Get()
  async me(@CurrentUser() me: UserPrincipal) {
    const [user, pendingLegalDocuments] = await Promise.all([this.profile.get(me.userId), this.legal.pendingFor(me.userId)]);
    return { ...this.presenter.me(user), pendingLegalDocuments };
  }

  @Patch()
  async update(@CurrentUser() me: UserPrincipal, @Body() body: UpdateProfileDto) {
    return this.presenter.me(await this.profile.update(me.userId, body));
  }

  @Post('photo')
  @Throttle(UPLOAD_THROTTLE)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } }))
  async photo(@CurrentUser() me: UserPrincipal, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw Errors.validation('FILE_REQUIRED', 'Attach an image in the "file" field');
    return this.presenter.me(await this.profile.setPhoto(me.userId, file));
  }

  @Delete('photo')
  async removePhoto(@CurrentUser() me: UserPrincipal) {
    return this.presenter.me(await this.profile.removePhoto(me.userId));
  }

  /** Permanently deletes the account. Body must be { "confirm": "DELETE" }. */
  @Delete()
  @HttpCode(204)
  async deleteAccount(@CurrentUser() me: UserPrincipal, @Body() _body: DeleteAccountDto) {
    await this.profile.deleteAccount(me.userId);
  }
}
