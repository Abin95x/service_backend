import { Module } from '@nestjs/common';
import { PaymentUseCases } from './application/payment.use-cases';
import { PaymentRepository } from './domain/payment';
import { PrismaPaymentRepository } from './infrastructure/prisma-payment.repository';
import { PaymentsController } from './presentation/payments.controller';

/** Self-contained (reads the job parties itself) so JobsModule and AdminModule can import it without a cycle. */
@Module({
  controllers: [PaymentsController],
  providers: [PaymentUseCases, { provide: PaymentRepository, useClass: PrismaPaymentRepository }],
  exports: [PaymentUseCases],
})
export class PaymentsModule {}
