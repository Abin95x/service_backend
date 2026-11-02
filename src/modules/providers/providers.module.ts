import { Module } from '@nestjs/common';
import { AbnLookup } from './application/abn-lookup.port';
import { ProviderApplicationUseCases } from './application/provider-application.use-cases';
import { ProviderProfileUseCases } from './application/provider-profile.use-cases';
import { ProviderApplicationRepository, ProviderProfileRepository } from './domain/provider';
import { AbrAbnLookup } from './infrastructure/abr-abn-lookup';
import { CachedAbnLookup } from './infrastructure/cached-abn-lookup';
import {
  PrismaProviderApplicationRepository,
  PrismaProviderProfileRepository,
} from './infrastructure/prisma-provider.repositories';
import { AdminProvidersController, ProviderController } from './presentation/providers.controller';

@Module({
  controllers: [ProviderController, AdminProvidersController],
  providers: [
    ProviderApplicationUseCases,
    ProviderProfileUseCases,
    AbrAbnLookup,
    { provide: AbnLookup, useClass: CachedAbnLookup },
    { provide: ProviderApplicationRepository, useClass: PrismaProviderApplicationRepository },
    { provide: ProviderProfileRepository, useClass: PrismaProviderProfileRepository },
  ],
  exports: [ProviderApplicationUseCases, ProviderProfileRepository],
})
export class ProvidersModule {}
