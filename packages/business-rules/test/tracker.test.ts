import { describe, expect, it } from 'vitest';
import { APPLICATION_STATES, TRACKER_STAGES, deriveTrackerStage } from '../src';

describe('approval tracker', () => {
  it('lists the five stages in order with the agreed labels', () => {
    expect(TRACKER_STAGES.map((s) => s.label)).toEqual(['Submitted', 'Yet to be approved', 'Approved', 'Rejected', 'Failed']);
  });

  it('demo (financing off): a checkout that reached Pay with ARAF shows Submitted', () => {
    expect(deriveTrackerStage('CREATED', false)).toBe('SUBMITTED');
    expect(deriveTrackerStage('IDENTITY_PENDING', false)).toBe('SUBMITTED');
  });

  it('follows the application when financing is on', () => {
    expect(deriveTrackerStage('IDENTITY_PENDING', true)).toBeNull();
    expect(deriveTrackerStage('OFFER_PRESENTED', true)).toBeNull();
    expect(deriveTrackerStage('ARAF_SUBMITTED', true)).toBe('SUBMITTED');
    expect(deriveTrackerStage('ARAF_UNDER_REVIEW', true)).toBe('PENDING_APPROVAL');
    expect(deriveTrackerStage('ADDITIONAL_INFORMATION_REQUIRED', true)).toBe('PENDING_APPROVAL');
    expect(deriveTrackerStage('FINANCING_APPROVED', true)).toBe('APPROVED');
    expect(deriveTrackerStage('COMPLETED', true)).toBe('APPROVED');
    expect(deriveTrackerStage('DECLINED', true)).toBe('REJECTED');
    expect(deriveTrackerStage('CANCELLED', true)).toBe('FAILED');
    expect(deriveTrackerStage('EXPIRED', false)).toBe('FAILED');
  });

  it('never shows Approved before the application is approved', () => {
    const approvedFrom = APPLICATION_STATES.indexOf('FINANCING_APPROVED');
    for (const s of APPLICATION_STATES.slice(0, approvedFrom)) {
      expect(deriveTrackerStage(s, true)).not.toBe('APPROVED');
      expect(deriveTrackerStage(s, false)).not.toBe('APPROVED');
    }
  });
});
