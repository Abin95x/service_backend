import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AdminsCoreModule } from '../admins/admins.module';
import { LegalModule } from '../legal/legal.module';
import { AdminAuthUseCases } from './application/admin-auth.use-cases';
import { AccessTokenService, GoogleIdTokenVerifier, PasswordHasher, SessionStore } from './application/auth.ports';
import { PrincipalResolver } from './application/principal-resolver';
import { SessionTokens } from './application/session-tokens.service';
import { UserAuthUseCases } from './application/user-auth.use-cases';
import { APP_CONFIG, AppConfig } from '../../shared/config/app-config';
import { Argon2PasswordHasher, DevFakeGoogleVerifier, GoogleAuthLibraryVerifier, JwtAccessTokenService } from './infrastructure/auth.adapters';
import { PrismaSessionStore } from './infrastructure/prisma-session.store';
import { AdminAuthController, AuthController } from './presentation/auth.controller';
import { AuthGuard } from './presentation/auth.guard';

@Module({
  imports: [JwtModule.register({}), LegalModule, AdminsCoreModule],
  controllers: [AuthController, AdminAuthController],
  providers: [
    SessionTokens,
    PrincipalResolver,
    UserAuthUseCases,
    AdminAuthUseCases,
    GoogleAuthLibraryVerifier,
    {
      provide: GoogleIdTokenVerifier,
      inject: [APP_CONFIG, GoogleAuthLibraryVerifier],
      useFactory: (config: AppConfig, real: GoogleAuthLibraryVerifier) =>
        config.DEV_FAKE_GOOGLE_LOGIN ? new DevFakeGoogleVerifier(real) : real,
    },
    { provide: AccessTokenService, useClass: JwtAccessTokenService },
    { provide: SessionStore, useClass: PrismaSessionStore },
    { provide: PasswordHasher, useClass: Argon2PasswordHasher },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [SessionTokens, PrincipalResolver, PasswordHasher, SessionStore, AccessTokenService],
})
export class AuthModule {}
