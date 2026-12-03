import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCheckoutPath,
  computeCheckoutBalanceStatus,
  detectSimulatedCardBrand,
  formatSimulatedCardNumber,
  formatSimulatedExpiry,
  luhnCheck,
  maskSimulatedCardPreview,
  parseCheckoutSearchParams,
  validateSimulatedCardForm,
} from './checkoutDomain.ts';

test('buildCheckoutPath and parseCheckoutSearchParams roundtrip all 4 service types', () => {
  const coursePath = buildCheckoutPath({ type: 'COURSE_ENROLLMENT', courseId: 12 });
  const courseParsed = parseCheckoutSearchParams(new URLSearchParams(coursePath.split('?')[1]));
  assert.deepEqual(courseParsed, { type: 'COURSE_ENROLLMENT', courseId: 12 });

  const taskPath = buildCheckoutPath({ type: 'TASK_OFFER', taskId: 7, offerId: 44 });
  const taskParsed = parseCheckoutSearchParams(new URLSearchParams(taskPath.split('?')[1]));
  assert.deepEqual(taskParsed, { type: 'TASK_OFFER', taskId: 7, offerId: 44 });

  const bookingPath = buildCheckoutPath({
    type: 'BOOKING',
    availabilityId: 91,
    topic: 'مراجعة مشروع التخرج',
    notes: 'يفضل التركيز على قاعدة البيانات',
  });
  const bookingParsed = parseCheckoutSearchParams(new URLSearchParams(bookingPath.split('?')[1]));
  assert.deepEqual(bookingParsed, {
    type: 'BOOKING',
    availabilityId: 91,
    topic: 'مراجعة مشروع التخرج',
    notes: 'يفضل التركيز على قاعدة البيانات',
  });

  const sessionPath = buildCheckoutPath({
    type: 'SESSION_ENROLLMENT',
    sessionId: 33,
    notes: 'سؤال حول التفاضل',
  });
  const sessionParsed = parseCheckoutSearchParams(new URLSearchParams(sessionPath.split('?')[1]));
  assert.deepEqual(sessionParsed, {
    type: 'SESSION_ENROLLMENT',
    sessionId: 33,
    notes: 'سؤال حول التفاضل',
  });

  assert.equal(parseCheckoutSearchParams(new URLSearchParams('type=UNKNOWN')), null);
  assert.equal(parseCheckoutSearchParams(new URLSearchParams('type=COURSE_ENROLLMENT&courseId=-5')), null);
});

test('simulated card formatting, masking, brand detection, and Luhn validation', () => {
  assert.equal(formatSimulatedCardNumber('4242424242424242'), '4242 4242 4242 4242');
  assert.equal(formatSimulatedExpiry('1228'), '12/28');
  assert.equal(detectSimulatedCardBrand('4242 4242 4242 4242'), 'VISA');
  assert.equal(detectSimulatedCardBrand('5100 1234 5678 9012'), 'MASTERCARD');
  assert.equal(detectSimulatedCardBrand('5078 0312 3456 7890'), 'MEEZA');
  assert.equal(luhnCheck('4242 4242 4242 4242'), true);
  assert.equal(luhnCheck('4242 4242 4242 4243'), false);
  assert.equal(maskSimulatedCardPreview('4242424242424242'), '4242  ••••  ••••  4242');
});

test('validateSimulatedCardForm accepts valid demo card and rejects expired/invalid inputs', () => {
  const refNow = new Date('2026-06-15T12:00:00Z');
  const ok = validateSimulatedCardForm(
    {
      cardHolder: 'سارة أحمد',
      cardNumber: '4242 4242 4242 4242',
      expiry: '12/28',
      cvv: '123',
    },
    refNow
  );
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.errors, {});

  const bad = validateSimulatedCardForm(
    {
      cardHolder: 'A',
      cardNumber: '1234',
      expiry: '05/26',
      cvv: '12',
    },
    refNow
  );
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.cardHolder);
  assert.ok(bad.errors.cardNumber);
  assert.ok(bad.errors.expiry);
  assert.ok(bad.errors.cvv);
});

test('computeCheckoutBalanceStatus computes exact shortfall without float drift', () => {
  const enough = computeCheckoutBalanceStatus(10000, 499.95);
  assert.equal(enough.hasSufficientBalance, true);
  assert.equal(enough.missingAmount, 0);

  const short = computeCheckoutBalanceStatus('150.25', '200.00');
  assert.equal(short.hasSufficientBalance, false);
  assert.equal(short.availableAmount, 150.25);
  assert.equal(short.totalAmount, 200);
  assert.equal(short.missingAmount, 49.75);
});
