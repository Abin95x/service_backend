import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import { Errors } from '../../../shared/domain/errors';
import { formatAud } from '../../../shared/domain/value-objects';
import { NotificationService } from '../../notifications/application/notification.service';
import { JobParties, JobPayment, PaymentAmount, PaymentRepository, PaymentRules } from '../domain/payment';

/** Manual (offline) payments: either party records the agreed amount, the provider confirms receipt. */
@Injectable()
export class PaymentUseCases {
  constructor(
    private readonly payments: PaymentRepository,
    private readonly notifications: NotificationService,
    private readonly uow: UnitOfWork,
  ) {}

  private async parties(jobId: string) {
    const job = await this.payments.jobParties(jobId);
    if (!job) throw Errors.notFound('Job');
    return job;
  }

  /** For the owner and the assigned provider only. */
  async get(userId: string, jobId: string) {
    const job = await this.parties(jobId);
    if (!PaymentRules.isParty(job, userId)) throw Errors.notFound('Job');
    return this.payments.findLiveForJob(jobId);
  }

  /** No access check: callers (admin, job detail for a party) have already checked. */
  forJob(jobId: string) {
    return this.payments.findLiveForJob(jobId);
  }

  async record(userId: string, jobId: string, input: PaymentAmount) {
    const { job, payment } = await this.uow.run(async () => {
      const job = await this.parties(jobId);
      PaymentRules.assertCanRecord(job, userId);
      PaymentRules.assertCanEdit(await this.payments.findLiveForJob(jobId));
      try {
        return { job, payment: await this.payments.savePending(job, input, userId) };
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') throw Errors.conflict('PAYMENT_CHANGED', 'The payment was just updated. Refresh and try again.');
        throw err;
      }
    });
    const other = userId === job.ownerId ? job.assignedProviderId : job.ownerId;
    if (other) {
      await this.notifications.notify({
        userId: other,
        type: 'PAYMENT_UPDATED',
        title: 'Payment amount recorded',
        body: `${formatAud(payment.amountCents, payment.includesGst)} recorded for "${job.title}".`,
        data: { jobId },
      });
    }
    return payment;
  }

  markPaid(userId: string, jobId: string) {
    return this.confirm(userId, jobId, true);
  }

  /** Undo a mistaken "paid". */
  markUnpaid(userId: string, jobId: string) {
    return this.confirm(userId, jobId, false);
  }

  private async confirm(userId: string, jobId: string, paid: boolean) {
    const { job, changed } = await this.uow.run(async () => {
      const job = await this.parties(jobId);
      PaymentRules.assertCanRecord(job, userId);
      const payment = await this.payments.findLiveForJob(jobId);
      PaymentRules.assertCanConfirm(job, userId, payment);
      const p = payment as JobPayment;
      if ((p.status === 'PAID') === paid) return { job, changed: false };
      const ok = paid
        ? await this.payments.setStatusIf(p.id, 'PENDING', 'PAID', { confirmedById: userId, paidAt: new Date() })
        : await this.payments.setStatusIf(p.id, 'PAID', 'PENDING', { confirmedById: null, paidAt: null });
      if (!ok) throw Errors.conflict('PAYMENT_CHANGED', 'The payment was just updated. Refresh and try again.');
      return { job, changed: true };
    });
    if (changed) await this.notifyOwner(job, paid);
    return this.payments.findLiveForJob(jobId);
  }

  private notifyOwner(job: JobParties, paid: boolean) {
    return this.notifications.notify({
      userId: job.ownerId,
      type: paid ? 'PAYMENT_CONFIRMED' : 'PAYMENT_UPDATED',
      title: paid ? 'Payment received' : 'Payment marked unpaid',
      body: paid ? `Your provider confirmed payment for "${job.title}".` : `Your provider marked "${job.title}" as not yet paid.`,
      data: { jobId: job.jobId },
    });
  }

  /** Called inside the job-cancel transaction. */
  cancelPendingForJob(jobId: string) {
    return this.payments.cancelPendingForJob(jobId);
  }
}
