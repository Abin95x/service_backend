import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  AdminOnly,
  CurrentAdmin,
  Public,
  ReqMeta,
  type AdminPrincipal,
  type RequestMeta,
} from '../../../shared/presentation/http/auth.decorators';
import { AdminRepository } from '../../admins/domain/admin';
import { AdminAuthUseCases } from '../application/admin-auth.use-cases';
import { UserAuthUseCases } from '../application/user-auth.use-cases';
import { UserPresenter } from '../../users/presentation/user.presenter';

class GoogleSignInDto extends createZodDto(
  z.object({
    idToken: z.string().min(20).max(4096),
    acceptedLegalDocumentIds: z.array(z.uuid()).max(10).optional(),
  }),
) {}
class RefreshDto extends createZodDto(z.object({ refreshToken: z.string().min(20).max(200) })) {}
class AdminLoginDto extends createZodDto(
  z.object({ email: z.email().max(254), password: z.string().min(1).max(200) }),
) {}

const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: UserAuthUseCases,
    private readonly presenter: UserPresenter,
  ) {}

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('google')
  async google(@Body() body: GoogleSignInDto, @ReqMeta() meta: RequestMeta) {
    const r = await this.auth.signInWithGoogle(body, meta);
    return { ...r, user: this.presenter.me(r.user) };
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('refresh')
  refresh(@Body() body: RefreshDto, @ReqMeta() meta: RequestMeta) {
    return this.auth.refresh(body.refreshToken, meta);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body() body: RefreshDto) {
    await this.auth.logout(body.refreshToken);
  }
}

@ApiTags('Admin / Auth')
@Controller('admin/auth')
export class AdminAuthController {
  constructor(
    private readonly auth: AdminAuthUseCases,
    private readonly admins: AdminRepository,
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  login(@Body() body: AdminLoginDto, @ReqMeta() meta: RequestMeta) {
    return this.auth.login(body.email, body.password, meta);
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('refresh')
  refresh(@Body() body: RefreshDto, @ReqMeta() meta: RequestMeta) {
    return this.auth.refresh(body.refreshToken, meta);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body() body: RefreshDto) {
    await this.auth.logout(body.refreshToken);
  }

  @ApiBearerAuth()
  @AdminOnly()
  @Get('me')
  me(@CurrentAdmin() admin: AdminPrincipal) {
    return this.admins.findById(admin.adminId);
  }
}
