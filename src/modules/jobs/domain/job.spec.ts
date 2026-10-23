import { AppError } from '../../../shared/domain/errors';
import { JobRules } from './job';

const job = (over: Partial<{ ownerId: string; assignedProviderId: string | null; status: 'OPEN' | 'ASSIGNED' | 'COMPLETED' | 'CANCELLED' }> = {}) => ({
  ownerId: 'owner',
  assignedProviderId: null,
  status: 'OPEN' as const,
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
});
