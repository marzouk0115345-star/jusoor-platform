import { fromMinorUnits, toMinorUnits } from './walletDomain.ts';

export type CheckoutServiceType =
  | 'COURSE_ENROLLMENT'
  | 'TASK_OFFER'
  | 'BOOKING'
  | 'SESSION_ENROLLMENT';

export type CheckoutTargetParams =
  | { type: 'COURSE_ENROLLMENT'; courseId: number }
  | { type: 'TASK_OFFER'; taskId: number; offerId: number }
  | { type: 'BOOKING'; availabilityId: number; topic?: string; notes?: string }
  | { type: 'SESSION_ENROLLMENT'; sessionId: number; notes?: string };

export type SimulatedCardBrand = 'VISA' | 'MASTERCARD' | 'MEEZA' | 'CARD';

export interface SimulatedCardFormInput {
  cardHolder: string;
  cardNumber: string;
  expiry: string;
  cvv: string;
}

export interface SimulatedCardValidationResult {
  valid: boolean;
  errors: Partial<Record<keyof SimulatedCardFormInput, string>>;
}

export interface CheckoutBalanceStatus {
  hasSufficientBalance: boolean;
  availableUnits: number;
  totalUnits: number;
  missingUnits: number;
  availableAmount: number;
  totalAmount: number;
  missingAmount: number;
}

export const CHECKOUT_SERVICE_TYPE_LABELS_AR: Record<CheckoutServiceType, string> = {
  COURSE_ENROLLMENT: 'اشتراك في دورة تدريبية',
  TASK_OFFER: 'قبول عرض وتنفيذ مهمة تعليمية',
  BOOKING: 'حجز جلسة فردية مع مقدّم خدمة',
  SESSION_ENROLLMENT: 'حجز مقعد في حصة تعليمية',
};

export function buildCheckoutPath(params: CheckoutTargetParams): string {
  const qs = new URLSearchParams();
  qs.set('type', params.type);
  if (params.type === 'COURSE_ENROLLMENT') {
    qs.set('courseId', String(params.courseId));
  } else if (params.type === 'TASK_OFFER') {
    qs.set('taskId', String(params.taskId));
    qs.set('offerId', String(params.offerId));
  } else if (params.type === 'BOOKING') {
    qs.set('availabilityId', String(params.availabilityId));
    if (params.topic && params.topic.trim()) {
      qs.set('topic', params.topic.trim());
    }
    if (params.notes && params.notes.trim()) {
      qs.set('notes', params.notes.trim());
    }
  } else if (params.type === 'SESSION_ENROLLMENT') {
    qs.set('sessionId', String(params.sessionId));
    if (params.notes && params.notes.trim()) {
      qs.set('notes', params.notes.trim());
    }
  }
  return `/checkout?${qs.toString()}`;
}

export function parseCheckoutSearchParams(
  searchParams: URLSearchParams
): CheckoutTargetParams | null {
  const rawType = searchParams.get('type');
  if (rawType === 'COURSE_ENROLLMENT') {
    const courseId = Number(searchParams.get('courseId'));
    if (Number.isInteger(courseId) && courseId > 0) {
      return { type: 'COURSE_ENROLLMENT', courseId };
    }
    return null;
  }
  if (rawType === 'TASK_OFFER') {
    const taskId = Number(searchParams.get('taskId'));
    const offerId = Number(searchParams.get('offerId'));
    if (Number.isInteger(taskId) && taskId > 0 && Number.isInteger(offerId) && offerId > 0) {
      return { type: 'TASK_OFFER', taskId, offerId };
    }
    return null;
  }
  if (rawType === 'BOOKING') {
    const availabilityId = Number(searchParams.get('availabilityId'));
    if (Number.isInteger(availabilityId) && availabilityId > 0) {
      return {
        type: 'BOOKING',
        availabilityId,
        topic: searchParams.get('topic') || undefined,
        notes: searchParams.get('notes') || undefined,
      };
    }
    return null;
  }
  if (rawType === 'SESSION_ENROLLMENT') {
    const sessionId = Number(searchParams.get('sessionId'));
    if (Number.isInteger(sessionId) && sessionId > 0) {
      return {
        type: 'SESSION_ENROLLMENT',
        sessionId,
        notes: searchParams.get('notes') || undefined,
      };
    }
    return null;
  }
  return null;
}

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

export function detectSimulatedCardBrand(rawNumber: string): SimulatedCardBrand {
  const digits = digitsOnly(rawNumber);
  if (/^5078/.test(digits)) return 'MEEZA';
  if (/^4/.test(digits)) return 'VISA';
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'MASTERCARD';
  return 'CARD';
}

export function formatSimulatedCardNumber(input: string): string {
  const digits = digitsOnly(input).slice(0, 16);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function maskSimulatedCardPreview(rawNumber: string): string {
  const digits = digitsOnly(rawNumber).slice(0, 16);
  if (!digits) {
    return '••••  ••••  ••••  ••••';
  }
  const padded = digits.padEnd(16, '•');
  const groups = padded.match(/.{1,4}/g) || [];
  return groups
    .map((group, idx) => {
      if (idx === 1 || idx === 2) {
        return group
          .split('')
          .map((ch) => (ch === '•' ? '•' : '•'))
          .join('');
      }
      return group;
    })
    .join('  ');
}

export function formatSimulatedExpiry(input: string): string {
  const digits = digitsOnly(input).slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

export function luhnCheck(rawNumber: string): boolean {
  const digits = digitsOnly(rawNumber);
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function validateSimulatedCardForm(
  input: SimulatedCardFormInput,
  now: Date = new Date()
): SimulatedCardValidationResult {
  const errors: Partial<Record<keyof SimulatedCardFormInput, string>> = {};

  const trimmedHolder = input.cardHolder.trim();
  if (trimmedHolder.length < 2) {
    errors.cardHolder = 'يرجى إدخال اسم حامل البطاقة التجريبية.';
  } else if (trimmedHolder.length > 80) {
    errors.cardHolder = 'اسم حامل البطاقة طويل جداً.';
  }

  const cardDigits = digitsOnly(input.cardNumber);
  if (!cardDigits) {
    errors.cardNumber = 'يرجى إدخال رقم البطاقة التجريبية.';
  } else if (cardDigits.length < 13 || cardDigits.length > 19 || !luhnCheck(cardDigits)) {
    errors.cardNumber = 'رقم البطاقة التجريبية غير صالح (جرّب مثلاً 4242 4242 4242 4242).';
  }

  const expMatch = /^(\d{2})\/(\d{2})$/.exec(input.expiry.trim());
  if (!expMatch) {
    errors.expiry = 'أدخل تاريخ الانتهاء بصيغة MM/YY.';
  } else {
    const month = Number(expMatch[1]);
    const yearTwoDigit = Number(expMatch[2]);
    if (month < 1 || month > 12) {
      errors.expiry = 'الشهر يجب أن يكون بين 01 و 12.';
    } else {
      const fullYear = 2000 + yearTwoDigit;
      const currentYear = now.getFullYear();
      const currentMonth = now.getMonth() + 1;
      if (fullYear < currentYear || (fullYear === currentYear && month < currentMonth)) {
        errors.expiry = 'تاريخ انتهاء البطاقة التجريبية منتهي الصلاحية.';
      }
    }
  }

  const cvvDigits = digitsOnly(input.cvv);
  if (cvvDigits.length < 3 || cvvDigits.length > 4) {
    errors.cvv = 'رمز الأمان (CVV) يجب أن يتكون من 3 أو 4 أرقام.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function computeCheckoutBalanceStatus(
  availableBalance: number | string,
  totalAmount: number | string
): CheckoutBalanceStatus {
  const availableUnits = Math.max(0, toMinorUnits(availableBalance));
  const totalUnits = Math.max(0, toMinorUnits(totalAmount));
  const missingUnits = Math.max(0, totalUnits - availableUnits);
  return {
    hasSufficientBalance: availableUnits >= totalUnits,
    availableUnits,
    totalUnits,
    missingUnits,
    availableAmount: fromMinorUnits(availableUnits),
    totalAmount: fromMinorUnits(totalUnits),
    missingAmount: fromMinorUnits(missingUnits),
  };
}
