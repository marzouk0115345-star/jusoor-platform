import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_COMMISSION_RATE_PERCENT,
  DEFAULT_WELCOME_BONUS_AMOUNT,
  calculateVirtualPurchaseSplit,
  toMinorUnits,
  fromMinorUnits,
  formatFixedUnits,
  isEligibleForWelcomeCredit,
  computeReleaseEligibleAt,
  isEligibleForAutoRelease,
  canRefundBeforeExecution,
  verifyLedgerEntriesBalanced,
  canApplyBalanceChange,
  formatVirtualCredits,
} from './walletDomain.ts';

test('integer minor-unit math avoids floating-point drift on 20% commission split', () => {
  assert.equal(DEFAULT_COMMISSION_RATE_PERCENT, 20);
  assert.equal(DEFAULT_WELCOME_BONUS_AMOUNT, 10000);

  const s1 = calculateVirtualPurchaseSplit(100, 20);
  assert.equal(s1.gross, 100);
  assert.equal(s1.commission, 20);
  assert.equal(s1.net, 80);
  assert.equal(s1.grossUnits, s1.commissionUnits + s1.netUnits);

  // Odd amounts like 49.82 or 33.33 must never leave penny discrepancies
  const s2 = calculateVirtualPurchaseSplit(49.82, 20);
  assert.equal(s2.grossUnits, 4982);
  assert.equal(s2.commissionUnits + s2.netUnits, 4982);
  assert.equal(s2.commission, 9.96);
  assert.equal(s2.net, 39.86);

  const s3 = calculateVirtualPurchaseSplit('33.33', 20);
  assert.equal(s3.grossUnits, 3333);
  assert.equal(s3.commissionUnits + s3.netUnits, 3333);
  assert.equal(formatFixedUnits(s3.commissionUnits), '6.67');
  assert.equal(formatFixedUnits(s3.netUnits), '26.66');

  // Dynamic commission rate (e.g., 15% or 0%)
  const s4 = calculateVirtualPurchaseSplit(250, 15);
  assert.equal(s4.commission, 37.5);
  assert.equal(s4.net, 212.5);

  assert.equal(fromMinorUnits(toMinorUnits('19.99')), 19.99);
});

test('welcome credit eligibility enforces active status, marketplace roles, and one-time grant', () => {
  assert.equal(
    isEligibleForWelcomeCredit({
      accountStatus: 'ACTIVE',
      roles: ['STUDENT'],
      alreadyGranted: false,
      welcomeEnabled: true,
    }).eligible,
    true
  );
  assert.equal(
    isEligibleForWelcomeCredit({
      accountStatus: 'ACTIVE',
      roles: ['TEACHER'],
      alreadyGranted: true,
      welcomeEnabled: true,
    }).eligible,
    false
  );
  assert.equal(
    isEligibleForWelcomeCredit({
      accountStatus: 'SUSPENDED',
      roles: ['STUDENT'],
      alreadyGranted: false,
      welcomeEnabled: true,
    }).eligible,
    false
  );
  assert.equal(
    isEligibleForWelcomeCredit({
      accountStatus: 'ACTIVE',
      roles: ['ADMIN'],
      alreadyGranted: false,
      welcomeEnabled: true,
    }).eligible,
    false
  );
  assert.equal(
    isEligibleForWelcomeCredit({
      accountStatus: 'ACTIVE',
      roles: ['STUDENT'],
      alreadyGranted: false,
      welcomeEnabled: false,
    }).eligible,
    false
  );
});

test('7-day escrow auto-release timing respects disputes and valid delivery confirmation', () => {
  const deliveredAt = new Date('2026-11-01T10:00:00Z');
  const dueAt = computeReleaseEligibleAt(deliveredAt, 7);
  assert.equal(dueAt.toISOString(), '2026-11-08T10:00:00.000Z');

  // Before 7 days -> not eligible
  assert.equal(
    isEligibleForAutoRelease({
      paymentStatus: 'HELD',
      earningStatus: 'HELD',
      releaseEligibleAt: dueAt,
      hasOpenDispute: false,
      now: new Date('2026-11-07T23:59:59Z'),
    }),
    false
  );

  // After 7 days without dispute -> eligible
  assert.equal(
    isEligibleForAutoRelease({
      paymentStatus: 'HELD',
      earningStatus: 'HELD',
      releaseEligibleAt: dueAt,
      hasOpenDispute: false,
      now: new Date('2026-11-08T10:00:01Z'),
    }),
    true
  );

  // Open dispute blocks auto-release even after 7 days
  assert.equal(
    isEligibleForAutoRelease({
      paymentStatus: 'FROZEN',
      earningStatus: 'FROZEN',
      releaseEligibleAt: dueAt,
      hasOpenDispute: true,
      now: new Date('2026-11-15T10:00:00Z'),
    }),
    false
  );
  assert.equal(
    isEligibleForAutoRelease({
      paymentStatus: 'HELD',
      earningStatus: 'HELD',
      releaseEligibleAt: dueAt,
      hasOpenDispute: true,
      now: new Date('2026-11-15T10:00:00Z'),
    }),
    false
  );
});

test('refund rules allow pre-execution refunds and require admin dispute once execution starts', () => {
  // Course before starting lessons -> refund allowed
  assert.equal(
    canRefundBeforeExecution({
      serviceType: 'COURSE_ENROLLMENT',
      serviceStatus: 'ACTIVE',
      completedLessonsCount: 0,
    }).allowed,
    true
  );
  // Course after completing lessons -> requires dispute
  const courseStarted = canRefundBeforeExecution({
    serviceType: 'COURSE_ENROLLMENT',
    serviceStatus: 'ACTIVE',
    completedLessonsCount: 1,
  });
  assert.equal(courseStarted.allowed, false);
  assert.equal(courseStarted.requiresDispute, true);

  // Task before IN_PROGRESS -> allowed; after IN_PROGRESS -> requires dispute
  assert.equal(
    canRefundBeforeExecution({
      serviceType: 'TASK_OFFER',
      serviceStatus: 'OFFER_ACCEPTED',
    }).allowed,
    true
  );
  const taskStarted = canRefundBeforeExecution({
    serviceType: 'TASK_OFFER',
    serviceStatus: 'IN_PROGRESS',
  });
  assert.equal(taskStarted.allowed, false);
  assert.equal(taskStarted.requiresDispute, true);

  // Session before start vs after start
  assert.equal(
    canRefundBeforeExecution({
      serviceType: 'SESSION_ENROLLMENT',
      serviceStatus: 'ACCEPTED',
      sessionStartTime: '2026-12-10T14:00:00Z',
      now: new Date('2026-12-01T10:00:00Z'),
    }).allowed,
    true
  );
  assert.equal(
    canRefundBeforeExecution({
      serviceType: 'SESSION_ENROLLMENT',
      serviceStatus: 'ACCEPTED',
      sessionStartTime: '2026-12-01T09:00:00Z',
      now: new Date('2026-12-01T10:00:00Z'),
    }).requiresDispute,
    true
  );
});

test('double-entry ledger balance check and negative balance guard enforce financial invariants', () => {
  assert.equal(
    verifyLedgerEntriesBalanced([
      { entrySide: 'DEBIT', amount: '100.00' },
      { entrySide: 'CREDIT', amount: '80.00' },
      { entrySide: 'CREDIT', amount: '20.00' },
    ]),
    true
  );
  assert.equal(
    verifyLedgerEntriesBalanced([
      { entrySide: 'DEBIT', amount: '100.00' },
      { entrySide: 'CREDIT', amount: '79.00' },
      { entrySide: 'CREDIT', amount: '20.00' },
    ]),
    false
  );

  assert.equal(canApplyBalanceChange('100.00', '-100.00').allowed, true);
  assert.equal(canApplyBalanceChange('100.00', '-100.01').allowed, false);
  assert.ok(formatVirtualCredits(10000, 'ar').includes('افتراضي'));
});
