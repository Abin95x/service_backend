import { Module } from '@nestjs/common';
import { AdminLegalUseCases, LegalService } from './application/legal.use-cases';
import { LegalDocumentRepository } from './domain/legal-document';
import { PrismaLegalDocumentRepository } from './infrastructure/prisma-legal-document.repository';
import { AdminLegalController, LegalController } from './presentation/legal.controller';

@Module({
  controllers: [LegalController, AdminLegalController],
  providers: [
    LegalService,
    AdminLegalUseCases,
    { provide: LegalDocumentRepository, useClass: PrismaLegalDocumentRepository },
  ],
  exports: [LegalService],
})
export class LegalModule {}
