import type { JobStatus } from '../../../shared/domain/enums';
import { AppError } from '../../../shared/domain/errors';
import { JobRules } from './job';

const FUTURE = new Date(Date.now() + 86_400_000);
const job = (over: Partial<{ ownerId: string; assignedProviderId: string | null; status: JobStatus; expiresAt: Date }> = {}) => ({
  ownerId: 'owner',
  assignedProviderId: null,
  status: 'OPEN' as JobStatus,
  expiresAt: FUTURE,
  ...over,
});

const code = (fn: () => void) => {
  try {
    fn();
    return null;
  } catch (e) {
    return (e as AppError).code;
  }
};

describe('JobRules', () => {
  it('shows the exact address to the owner and to the assigned provider only after assignment', () => {
    expect(JobRules.canSeeExactLocation(job(), 'owner')).toBe(true);
    expect(JobRules.canSeeExactLocation(job(), 'someone')).toBe(false);
    expect(JobRules.canSeeExactLocation(job({ assignedProviderId: 'p', status: 'ASSIGNED' }), 'p')).toBe(true);
    expect(JobRules.canSeeExactLocation(job({ assignedProviderId: 'p', status: 'COMPLETED' }), 'p')).toBe(true);
    expect(JobRules.canSeeExactLocation(job({ assignedProviderId: 'p', status: 'CANCELLED' }), 'p')).toBe(false);
  });

  it('only allows editing open jobs by the owner', () => {
    expect(code(() => JobRules.assertEditable(job(), 'owner'))).toBeNull();
    expect(code(() => JobRules.assertEditable(job(), 'x'))).toBe('NOT_JOB_OWNER');
    expect(code(() => JobRules.assertEditable(job({ status: 'ASSIGNED' }), 'owner'))).toBe('JOB_NOT_OPEN');
  });

  it('allows cancelling OPEN and ASSIGNED jobs only', () => {
    expect(code(() => JobRules.assertCancellable(job({ status: 'ASSIGNED' }), 'owner'))).toBeNull();
    expect(code(() => JobRules.assertCancellable(job({ status: 'COMPLETED' }), 'owner'))).toBe('JOB_NOT_CANCELLABLE');
  });

  it('lets either party complete an assigned job', () => {
    const j = job({ status: 'ASSIGNED', assignedProviderId: 'p' });
    expect(code(() => JobRules.assertCompletable(j, 'owner'))).toBeNull();
    expect(code(() => JobRules.assertCompletable(j, 'p'))).toBeNull();
    expect(code(() => JobRules.assertCompletable(j, 'x'))).toBe('FORBIDDEN');
    expect(code(() => JobRules.assertCompletable(job(), 'owner'))).toBe('JOB_NOT_ASSIGNED');
  });

  it('stops providers requesting their own or non-open jobs', () => {
    expect(code(() => JobRules.assertRequestable(job(), 'owner'))).toBe('OWN_JOB');
    expect(code(() => JobRules.assertRequestable(job({ status: 'ASSIGNED' }), 'p'))).toBe('JOB_NOT_OPEN');
    expect(code(() => JobRules.assertRequestable(job(), 'p'))).toBeNull();
  });

  it('treats an OPEN job past its expiry as closed to requests, even before the sweep runs', () => {
    expect(code(() => JobRules.assertRequestable(job({ expiresAt: new Date(Date.now() - 1000) }), 'p'))).toBe('JOB_NOT_OPEN');
    expect(code(() => JobRules.assertRequestable(job({ expiresAt: FUTURE }), 'p'))).toBeNull();
  });

  it('lets only the owner reopen, and only an expired job', () => {
    expect(code(() => JobRules.assertReopenable(job({ status: 'EXPIRED' }), 'owner'))).toBeNull();
    expect(code(() => JobRules.assertReopenable(job({ status: 'OPEN' }), 'owner'))).toBe('JOB_NOT_EXPIRED');
    expect(code(() => JobRules.assertReopenable(job({ status: 'EXPIRED' }), 'x'))).toBe('NOT_JOB_OWNER');
  });

  it('lets withdrawn and auto-rejected providers request again', () => {
    expect(JobRules.canReRequest('WITHDRAWN')).toBe(true);
    expect(JobRules.canReRequest('AUTO_REJECTED')).toBe(true);
    expect(JobRules.canReRequest('REJECTED')).toBe(false);
    expect(JobRules.canReRequest('PENDING')).toBe(false);
  });

  it('computes the expiry date from the configured number of days', () => {
    expect(JobRules.expiryFrom(new Date('2026-01-01T00:00:00Z'), 30).toISOString()).toBe('2026-01-31T00:00:00.000Z');
  });
});
