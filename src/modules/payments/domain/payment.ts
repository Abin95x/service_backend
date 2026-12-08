import type { JobStatus, PaymentMethod, PaymentStatus } from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';

/**
 * A payment for a job. Today every payment is MANUAL: the customer pays the provider offline and the
 * provider confirms it here. A payment gateway later adds a method and fills the gateway columns;
 * jobs and these rules don't change.
 */
export interface JobPayment {
  id: string;
  jobId: string;
  payerId: string | null; // job owner
  payeeId: string | null; // assigned provider
  amountCents: number;
  currency: string;
  includesGst: boolean;
  method: PaymentMethod;
  status: PaymentStatus;
  note: string | null;
  recordedById: string | null;
  confirmedById: string | null;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** The parts of a job the payment rules need. Read by this module directly, so it doesn't depend on JobsModule. */
export interface JobParties {
  jobId: string;
  title: string;
  status: JobStatus;
  ownerId: string;
  assignedProviderId: string | null;
}

export interface PaymentAmount {
  amountCents: number;
  includesGst: boolean;
  note: string | null;
}

export const PaymentRules = {
  isParty(job: JobParties, userId: string) {
    return userId === job.ownerId || (job.assignedProviderId !== null && userId === job.assignedProviderId);
  },

  /** Owner or assigned provider, once a provider is assigned (ASSIGNED or COMPLETED). */
  assertCanRecord(job: JobParties, userId: string) {
    if (!PaymentRules.isParty(job, userId)) throw Errors.forbidden();
    if (!job.assignedProviderId || (job.status !== 'ASSIGNED' && job.status !== 'COMPLETED')) {
      throw Errors.conflict('JOB_NOT_ASSIGNED', 'A payment can be recorded once a provider is assigned');
    }
  },

  assertCanEdit(payment: JobPayment | null) {
    if (payment?.status === 'PAID') throw Errors.conflict('PAYMENT_ALREADY_PAID', 'This payment is already marked as paid');
  },

  /** The provider receives the money, so only they can confirm it (or undo a mistaken confirmation). */
  assertCanConfirm(job: JobParties, userId: string, payment: JobPayment | null) {
    if (userId !== job.assignedProviderId) throw Errors.forbidden('NOT_ASSIGNED_PROVIDER', 'Only the assigned provider can confirm payment');
    if (!payment) throw Errors.conflict('PAYMENT_NOT_RECORDED', 'Record the amount first');
  },
};

export abstract class PaymentRepository {
  abstract jobParties(jobId: string): Promise<JobParties | null>;
  /** The live (non-cancelled) payment for the job, if any. */
  abstract findLiveForJob(jobId: string): Promise<JobPayment | null>;
  /** Creates the job's PENDING payment or updates it. Fails with P2002 if a concurrent call created one first. */
  abstract savePending(job: JobParties, input: PaymentAmount, recordedById: string): Promise<JobPayment>;
  /** Conditional status change; returns false if the payment was no longer in `from`. */
  abstract setStatusIf(
    id: string,
    from: PaymentStatus,
    to: PaymentStatus,
    data: { confirmedById: string | null; paidAt: Date | null },
  ): Promise<boolean>;
  /** Cancels the job's PENDING payment (job cancelled). PAID payments are kept. */
  abstract cancelPendingForJob(jobId: string): Promise<number>;
}
