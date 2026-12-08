import { Controller, Get, Injectable, Logger, Module, ServiceUnavailableException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiTags } from '@nestjs/swagger';
import { CacheService } from '../../shared/infrastructure/cache/cache.service';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { Public } from '../../shared/presentation/http/auth.decorators';
import { AuthModule } from '../auth/auth.module';
import { SessionStore } from '../auth/application/auth.ports';
import { ProviderApplicationUseCases } from '../providers/application/provider-application.use-cases';
import { ProvidersModule } from '../providers/providers.module';

/** Scheduled data retention tasks (APP 11.2: destroy personal data no longer needed). */
@Injectable()
export class RetentionTasks {
  private readonly logger = new Logger(RetentionTasks.name);

  constructor(
    private readonly applications: ProviderApplicationUseCases,
    private readonly sessions: SessionStore,
  ) {}

  @Cron('0 3 * * *', { name: 'retention', timeZone: 'Australia/Sydney' })
  async run() {
    const purged = await this.applications.purgeExpiredDocuments();
    const sessions = await this.sessions.deleteExpired(new Date(Date.now() - 7 * 86_400_000));
    this.logger.log(`Retention: purged ${purged} ID document(s), removed ${sessions} expired session(s)`);
  }
}

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  @Public()
  @SkipThrottle()
  @Get()
  async health() {
    // One ping checks the API and the DB; the mobile app calls this every 10 min while open.
    // cache: ok = Redis connected, off = REDIS_URL not set, down = set but unreachable (the API still works).
    const cache = !this.cache.redis ? 'off' : this.cache.available ? 'ok' : 'down';
    const started = Date.now();
    try {
      await this.prisma.client.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({ status: 'error', db: 'down', cache, time: new Date().toISOString() });
    }
    return { status: 'ok', db: 'ok', dbMs: Date.now() - started, cache, time: new Date().toISOString() };
  }
}

@Module({
  imports: [AuthModule, ProvidersModule],
  controllers: [HealthController],
  providers: [RetentionTasks],
})
export class MaintenanceModule {}
