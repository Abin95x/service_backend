import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentUser, UserOnly, type UserPrincipal } from '../../../shared/presentation/http/auth.decorators';
import { audCents } from '../../../shared/presentation/http/schemas';
import { PaymentUseCases } from '../application/payment.use-cases';
import { presentPayment } from './payment.presenter';

class RecordPaymentDto extends createZodDto(
  z.object({
    amountCents: audCents.min(1),
    includesGst: z.boolean().default(true),
    note: z.string().trim().max(500).nullish().transform((v) => v || null),
  }),
) {}

/** Payments are settled offline today; these endpoints record what was agreed and whether it was paid. */
@ApiTags('Payments')
@ApiBearerAuth()
@UserOnly()
@Controller('jobs/:id/payment')
export class PaymentsController {
  constructor(private readonly payments: PaymentUseCases) {}

  @Get()
  async get(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return presentPayment(await this.payments.get(me.userId, id));
  }

  /** Owner or assigned provider records/changes the agreed amount (until it's marked paid). */
  @Put()
  async record(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: RecordPaymentDto) {
    return presentPayment(await this.payments.record(me.userId, id, body));
  }

  /** Assigned provider confirms the money arrived. */
  @Post('paid')
  async paid(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return presentPayment(await this.payments.markPaid(me.userId, id));
  }

  /** Assigned provider undoes a mistaken confirmation. */
  @Post('unpaid')
  async unpaid(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return presentPayment(await this.payments.markUnpaid(me.userId, id));
  }
}
