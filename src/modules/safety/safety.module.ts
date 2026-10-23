import { Global, Module } from '@nestjs/common';
import { ReportContextReader, SafetyUseCases } from './application/safety.use-cases';
import { BlockRepository, ReportRepository } from './domain/safety';
import {
  PrismaBlockRepository,
  PrismaReportContextReader,
  PrismaReportRepository,
} from './infrastructure/prisma-safety.repositories';
import { SafetyController } from './presentation/safety.controller';

@Global()
@Module({
  controllers: [SafetyController],
  providers: [
    SafetyUseCases,
    { provide: BlockRepository, useClass: PrismaBlockRepository },
    { provide: ReportRepository, useClass: PrismaReportRepository },
    { provide: ReportContextReader, useClass: PrismaReportContextReader },
  ],
  exports: [BlockRepository, ReportRepository],
})
export class SafetyModule {}
