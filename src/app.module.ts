import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ZodValidationPipe } from 'nestjs-zod';
import { AdminModule } from './modules/admin/admin.module';
import { AuditModule } from './modules/audit/audit.module';
import { AccessTokenService } from './modules/auth/application/auth.ports';
import { AuthModule } from './modules/auth/auth.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { ChatModule } from './modules/chat/chat.module';
import { RealtimeModule } from './modules/chat/infrastructure/socket-io-realtime.publisher';
import { JobsModule } from './modules/jobs/jobs.module';
import { LegalModule } from './modules/legal/legal.module';
import { MaintenanceModule } from './modules/maintenance/maintenance.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PlacesModule } from './modules/places/places.module';
import { ProvidersModule } from './modules/providers/providers.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { SafetyModule } from './modules/safety/safety.module';
import { SecurityModule } from './modules/security/security.module';
import { StorageModule } from './modules/storage/storage.module';
import { UsersCoreModule, UsersModule } from './modules/users/users.module';
import { AppConfigModule } from './shared/config/app-config';
import { CacheModule } from './shared/infrastructure/cache/cache.module';
import { CacheService } from './shared/infrastructure/cache/cache.service';
import { RedisThrottlerStorage } from './shared/infrastructure/cache/redis-throttler.storage';
import { PrismaModule } from './shared/infrastructure/prisma/prisma.module';
import { GlobalExceptionFilter } from './shared/presentation/http/http-exception.filter';

@Module({
  imports: [
    // Infrastructure (global)
    AppConfigModule,
    PrismaModule,
    CacheModule,
    ScheduleModule.forRoot(),
    // Default limit; auth, uploads and chat set tighter limits per route. Counters live in Redis when configured.
    ThrottlerModule.forRootAsync({
      imports: [CacheModule, AuthModule],
      inject: [CacheService, AccessTokenService],
      useFactory: (cache: CacheService, access: AccessTokenService) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: 120 }],
        storage: new RedisThrottlerStorage(cache),
        // Signed-in requests count per account, so people behind one shared mobile-carrier IP don't
        // use up each other's limit, and one account can't escape its limit by changing IP.
        // Everything else (sign-in, refresh, health) counts per IP.
        getTracker: async (req: { headers?: Record<string, unknown>; ip?: string }) => {
          const auth = req.headers?.authorization;
          if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
            const claims = await access.verify(auth.slice(7));
            if (claims) return `${claims.realm}:${claims.sub}`;
          }
          return req.ip ?? 'unknown';
        },
      }),
    }),
    StorageModule,
    RealtimeModule,
    AuditModule,
    SecurityModule,
    NotificationsModule,
    UsersCoreModule,
    CategoriesModule,
    SafetyModule,
    // Features
    AuthModule,
    LegalModule,
    UsersModule,
    ProvidersModule,
    ChatModule,
    PaymentsModule,
    ReviewsModule,
    JobsModule,
    PlacesModule,
    AdminModule,
    MaintenanceModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule {}
