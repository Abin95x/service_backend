import type { JobStatus } from '../../../shared/domain/enums';
import { AppError } from '../../../shared/domain/errors';
import { JobParties, JobPayment, PaymentRules } from './payment';

const job = (status: JobStatus = 'ASSIGNED'): JobParties => ({ jobId: 'j', title: 'Fix tap', status, ownerId: 'owner', assignedProviderId: 'p' });
const payment = (status: JobPayment['status'] = 'PENDING'): JobPayment => ({
  id: 'pay',
  jobId: 'j',
  payerId: 'owner',
  payeeId: 'p',
  amountCents: 15000,
  currency: 'AUD',
  includesGst: true,
  method: 'MANUAL',
  status,
  note: null,
  recordedById: 'owner',
  confirmedById: null,
  paidAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
});
const code = (fn: () => void) => {
  try {
    fn();
    return null;
  } catch (e) {
    return (e as AppError).code;
  }
};

describe('PaymentRules', () => {
  it('lets the owner and the assigned provider record the amount on assigned and completed jobs', () => {
    for (const status of ['ASSIGNED', 'COMPLETED'] as const) {
      expect(code(() => PaymentRules.assertCanRecord(job(status), 'owner'))).toBeNull();
      expect(code(() => PaymentRules.assertCanRecord(job(status), 'p'))).toBeNull();
    }
  });

  it('stops anyone else recording a payment', () => {
    expect(code(() => PaymentRules.assertCanRecord(job(), 'stranger'))).toBe('FORBIDDEN');
  });

  it('needs a provider to be assigned', () => {
    expect(code(() => PaymentRules.assertCanRecord(job('OPEN'), 'owner'))).toBe('JOB_NOT_ASSIGNED');
    expect(code(() => PaymentRules.assertCanRecord(job('CANCELLED'), 'owner'))).toBe('JOB_NOT_ASSIGNED');
  });

  it('locks the amount once it is marked paid', () => {
    expect(code(() => PaymentRules.assertCanEdit(payment('PAID')))).toBe('PAYMENT_ALREADY_PAID');
    expect(code(() => PaymentRules.assertCanEdit(payment('PENDING')))).toBeNull();
    expect(code(() => PaymentRules.assertCanEdit(null))).toBeNull();
  });

  it('lets only the assigned provider confirm a recorded payment', () => {
    expect(code(() => PaymentRules.assertCanConfirm(job(), 'p', payment()))).toBeNull();
    expect(code(() => PaymentRules.assertCanConfirm(job(), 'owner', payment()))).toBe('NOT_ASSIGNED_PROVIDER');
    expect(code(() => PaymentRules.assertCanConfirm(job(), 'p', null))).toBe('PAYMENT_NOT_RECORDED');
  });
});
