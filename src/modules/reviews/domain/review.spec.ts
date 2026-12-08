import type { JobStatus } from '../../../shared/domain/enums';
import { AppError } from '../../../shared/domain/errors';
import { ReviewRules, ratingSummary } from './review';

const DAY = 86_400_000;
const NOW = new Date('2026-06-30T12:00:00Z');
const job = (over: Partial<{ ownerId: string; assignedProviderId: string | null; status: JobStatus; completedAt: Date | null }> = {}) => ({
  ownerId: 'owner',
  assignedProviderId: 'p',
  status: 'COMPLETED' as JobStatus,
  completedAt: new Date(NOW.getTime() - DAY),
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

describe('ReviewRules.assertCanReview', () => {
  it('lets the owner review a completed job once', () => {
    expect(code(() => ReviewRules.assertCanReview(job(), 'owner', false, 30, NOW))).toBeNull();
  });

  it('stops anyone but the owner', () => {
    expect(code(() => ReviewRules.assertCanReview(job(), 'p', false, 30, NOW))).toBe('NOT_JOB_OWNER');
  });

  it('needs a completed job with a provider', () => {
    expect(code(() => ReviewRules.assertCanReview(job({ status: 'ASSIGNED' }), 'owner', false, 30, NOW))).toBe('JOB_NOT_COMPLETED');
    expect(code(() => ReviewRules.assertCanReview(job({ assignedProviderId: null }), 'owner', false, 30, NOW))).toBe('JOB_NOT_COMPLETED');
  });

  it('allows only one review per job', () => {
    expect(code(() => ReviewRules.assertCanReview(job(), 'owner', true, 30, NOW))).toBe('ALREADY_REVIEWED');
  });

  it('closes the window after the configured days', () => {
    const exactly30 = job({ completedAt: new Date(NOW.getTime() - 30 * DAY) });
    const past30 = job({ completedAt: new Date(NOW.getTime() - 30 * DAY - 60_000) });
    expect(code(() => ReviewRules.assertCanReview(exactly30, 'owner', false, 30, NOW))).toBeNull();
    expect(code(() => ReviewRules.assertCanReview(past30, 'owner', false, 30, NOW))).toBe('REVIEW_WINDOW_CLOSED');
  });

  it('answers canReview without throwing', () => {
    expect(ReviewRules.canReview(job(), 'owner', false, 30, NOW)).toBe(true);
    expect(ReviewRules.canReview(job(), 'owner', true, 30, NOW)).toBe(false);
  });
});

describe('ratingSummary', () => {
  it('averages to one decimal place', () => {
    expect(ratingSummary(9, 2)).toEqual({ average: 4.5, count: 2 });
    expect(ratingSummary(13, 3)).toEqual({ average: 4.3, count: 3 });
  });

  it('has no average without reviews', () => {
    expect(ratingSummary(0, 0)).toEqual({ average: null, count: 0 });
  });
});
