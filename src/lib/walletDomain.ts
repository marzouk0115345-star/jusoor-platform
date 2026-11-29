export const DEFAULT_WELCOME_BONUS_AMOUNT = 10000;
export const DEFAULT_COMMISSION_RATE_PERCENT = 20;
export const DEFAULT_ESCROW_HOLD_DAYS = 7;
export const VIRTUAL_WALLET_CURRENCY = 'EGP';

export const VIRTUAL_WALLET_DISCLAIMER_AR =
  'هذا رصيد افتراضي تجريبي داخل منصة جسور، وليس أموالاً حقيقية، ولا يمكن سحبه أو تحويله إلى أموال حقيقية.';

export const VIRTUAL_WALLET_SHORT_DISCLAIMER_AR =
  'رصيد افتراضي تجريبي غير قابل للسحب النقدي';

export const VIRTUAL_WALLET_BADGE_AR = 'رصيد افتراضي تجريبي';

export const VIRTUAL_WALLET_DISCLAIMER_EN =
  'This is a simulated virtual balance inside the JUSOOR platform, not real money, and cannot be withdrawn or converted to real cash.';

export type WalletTransactionType =
  | 'WELCOME_CREDIT'
  | 'PURCHASE'
  | 'EARNING_HOLD'
  | 'EARNING_RELEASE'
  | 'REFUND'
  | 'DISPUTE_FREEZE'
  | 'DISPUTE_UNFREEZE'
  | 'COMMISSION_CREDIT'
  | 'COMMISSION_REVERSAL'
  | 'ADMIN_ADJUSTMENT';

export type WalletServiceType =
  | 'COURSE_ENROLLMENT'
  | 'TASK_OFFER'
  | 'BOOKING'
  | 'SESSION_ENROLLMENT'
  | 'WELCOME_BONUS'
  | 'ADMIN_ADJUSTMENT';

export type WalletPaymentStatus =
  | 'PENDING_SETUP'
  | 'PENDING'
  | 'HELD'
  | 'FROZEN'
  | 'RELEASED'
  | 'REFUNDED'
  | 'FAILED';

export type WalletEarningStatus =
  | 'PENDING'
  | 'HELD'
  | 'FROZEN'
  | 'RELEASED'
  | 'AVAILABLE'
  | 'REVERSED'
  | 'REFUNDED'
  | 'WITHDRAWN';

export type DisputeStatus =
  | 'OPEN'
  | 'UNDER_REVIEW'
  | 'RESOLVED_RELEASE_PROVIDER'
  | 'RESOLVED_REFUND_BUYER'
  | 'DISMISSED';

export type LedgerEntrySide = 'DEBIT' | 'CREDIT';

export type LedgerAccountCode =
  | 'USER_AVAILABLE'
  | 'PROVIDER_HELD'
  | 'PROVIDER_FROZEN'
  | 'PLATFORM_VIRTUAL_COMMISSION'
  | 'VIRTUAL_MINT_TREASURY';

export const WALLET_TX_TYPE_LABELS_AR: Record<string, string> = {
  WELCOME_CREDIT: 'رصيد ترحيبي افتراضي',
  PURCHASE: 'شراء خدمة تعليمية',
  EARNING_HOLD: 'أرباح معلّقة بالضمان',
  EARNING_RELEASE: 'تحرير أرباح مكتملة',
  REFUND: 'استرداد رصيد افتراضي',
  DISPUTE_FREEZE: 'تجميد أرباح بسبب نزاع',
  DISPUTE_UNFREEZE: 'فك تجميد أرباح',
  COMMISSION_CREDIT: 'عمولة المنصة الافتراضية',
  COMMISSION_REVERSAL: 'عكس عمولة المنصة الافتراضية',
  ADMIN_ADJUSTMENT: 'تعديل إداري موثق',
};

export const WALLET_SERVICE_TYPE_LABELS_AR: Record<string, string> = {
  COURSE_ENROLLMENT: 'شراء دورة تدريبية',
  TASK_OFFER: 'تنفيذ مهمة تعليمية',
  BOOKING: 'حجز جلسة / استشارة فردية',
  SESSION_ENROLLMENT: 'حجز حصة تعليمية',
  WELCOME_BONUS: 'منحة ترحيبية',
  ADMIN_ADJUSTMENT: 'تسوية إدارية',
};

export const WALLET_PAYMENT_STATUS_LABELS_AR: Record<string, string> = {
  PENDING_SETUP: 'سجل تاريخي قبل المحفظة',
  PENDING: 'قيد الانتظار',
  HELD: 'محتجز بالضمان',
  FROZEN: 'مجمّد (نزاع مفتوح)',
  RELEASED: 'تم تحرير الأرباح',
  REFUNDED: 'مسترد للمشتري',
  FAILED: 'فشلت العملية',
};

export const WALLET_EARNING_STATUS_LABELS_AR: Record<string, string> = {
  PENDING: 'معلّق',
  HELD: 'قيد الضمان (بانتظار الإتمام)',
  FROZEN: 'مجمّد بسبب نزاع',
  RELEASED: 'محرّر بالمحفظة',
  AVAILABLE: 'متاح بالمحفظة',
  REVERSED: 'ملغى / مسترد',
  REFUNDED: 'مسترد للمشتري',
  WITHDRAWN: 'مسحوب',
};

export const DISPUTE_STATUS_LABELS_AR: Record<string, string> = {
  OPEN: 'نزاع مفتوح',
  UNDER_REVIEW: 'قيد المراجعة الإدارية',
  RESOLVED_RELEASE_PROVIDER: 'تم الحل: تحرير لمقدّم الخدمة',
  RESOLVED_REFUND_BUYER: 'تم الحل: استرداد للمشتري',
  DISMISSED: 'مغلق',
};

/**
 * Converts a decimal currency value into exact integer minor units (piastres/cents).
 * Rejects NaN, Infinity, or more than 2 significant decimal places drift via Math.round.
 */
export function toMinorUnits(value: number | string): number {
  const num = typeof value === 'string' ? Number(value.trim()) : value;
  if (!Number.isFinite(num)) {
    throw new Error('قيمة مالية غير صالحة.');
  }
  return Math.round((num + Number.EPSILON) * 100);
}

export function fromMinorUnits(units: number): number {
  if (!Number.isFinite(units)) {
    throw new Error('وحدات مالية غير صالحة.');
  }
  return Math.round(units) / 100;
}

export function formatFixedUnits(units: number): string {
  return fromMinorUnits(units).toFixed(2);
}

export function formatFixedAmount(value: number | string): string {
  return formatFixedUnits(toMinorUnits(value));
}

export interface PurchaseSplitResult {
  grossUnits: number;
  commissionUnits: number;
  netUnits: number;
  gross: number;
  commission: number;
  net: number;
  commissionRate: number;
}

/**
 * Computes exact virtual marketplace commission & provider net payout in integer minor units.
 * Guarantees grossUnits === commissionUnits + netUnits with zero floating-point drift.
 */
export function calculateVirtualPurchaseSplit(
  grossAmount: number | string,
  commissionRatePercent = DEFAULT_COMMISSION_RATE_PERCENT
): PurchaseSplitResult {
  const grossUnits = toMinorUnits(grossAmount);
  if (grossUnits < 0) {
    throw new Error('المبلغ يجب أن يكون صفراً أو أكبر.');
  }
  if (!Number.isFinite(commissionRatePercent) || commissionRatePercent < 0 || commissionRatePercent > 100) {
    throw new Error('نسبة العمولة يجب أن تكون بين 0 و 100.');
  }

  // Exact integer calculation: round half-up on basis points (rate * 100)
  const rateBasisPoints = Math.round(commissionRatePercent * 100);
  const commissionUnits = Math.round((grossUnits * rateBasisPoints) / 10000);
  const netUnits = grossUnits - commissionUnits;

  return {
    grossUnits,
    commissionUnits,
    netUnits,
    gross: fromMinorUnits(grossUnits),
    commission: fromMinorUnits(commissionUnits),
    net: fromMinorUnits(netUnits),
    commissionRate: Number(commissionRatePercent.toFixed(2)),
  };
}

export function formatVirtualCredits(
  amount: number | string,
  locale: 'ar' | 'en' = 'ar'
): string {
  const num = typeof amount === 'string' ? Number(amount) : amount;
  const safe = Number.isFinite(num) ? num : 0;
  const formatted = new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {
    minimumFractionDigits: Number.isInteger(safe) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
  return locale === 'ar' ? `${formatted} ج.م افتراضي` : `${formatted} EGP (Virtual)`;
}

export interface WelcomeEligibilityInput {
  accountStatus: string;
  roles: string[];
  alreadyGranted: boolean;
  welcomeEnabled: boolean;
}

export function isEligibleForWelcomeCredit(input: WelcomeEligibilityInput): {
  eligible: boolean;
  reason: string;
} {
  if (!input.welcomeEnabled) {
    return { eligible: false, reason: 'المكافأة الترحيبية معطّلة من الإعدادات.' };
  }
  if (input.alreadyGranted) {
    return { eligible: false, reason: 'تم منح الرصيد الترحيبي لهذا الحساب مسبقاً.' };
  }
  if (input.accountStatus !== 'ACTIVE') {
    return { eligible: false, reason: 'الحساب غير نشط.' };
  }
  const eligibleUserRoles = [
    'STUDENT',
    'TEACHER',
    'MENTOR',
    'EXPERT',
    'CENTER_OWNER',
    'CENTER_STAFF',
  ];
  const hasMarketplaceRole = input.roles.some((r) => eligibleUserRoles.includes(r));
  if (!hasMarketplaceRole) {
    return {
      eligible: false,
      reason: 'الحساب مخصص للإدارة فقط ولا ينطبق عليه الرصيد الترحيبي التلقائي.',
    };
  }
  return { eligible: true, reason: 'مؤهل للحصول على الرصيد الترحيبي الافتراضي لمرة واحدة.' };
}

export function computeReleaseEligibleAt(
  deliveryDate: Date,
  holdDays = DEFAULT_ESCROW_HOLD_DAYS
): Date {
  const safeDays = Math.max(0, Number.isFinite(holdDays) ? holdDays : DEFAULT_ESCROW_HOLD_DAYS);
  return new Date(deliveryDate.getTime() + safeDays * 86_400_000);
}

export function isEligibleForAutoRelease(input: {
  paymentStatus: string;
  earningStatus: string;
  releaseEligibleAt: Date | string | null;
  hasOpenDispute: boolean;
  now?: Date;
}): boolean {
  if (input.hasOpenDispute) return false;
  if (input.paymentStatus !== 'HELD') return false;
  if (input.earningStatus !== 'HELD' && input.earningStatus !== 'PENDING') return false;
  if (!input.releaseEligibleAt) return false;
  const due =
    input.releaseEligibleAt instanceof Date
      ? input.releaseEligibleAt
      : new Date(input.releaseEligibleAt);
  if (Number.isNaN(due.getTime())) return false;
  const now = input.now ?? new Date();
  return now.getTime() >= due.getTime();
}

export function canRefundBeforeExecution(input: {
  serviceType: 'COURSE_ENROLLMENT' | 'TASK_OFFER' | 'BOOKING' | 'SESSION_ENROLLMENT';
  serviceStatus: string;
  completedLessonsCount?: number;
  sessionStartTime?: Date | string | null;
  now?: Date;
}): {
  allowed: boolean;
  requiresDispute: boolean;
  reason: string;
} {
  const now = input.now ?? new Date();

  if (input.serviceType === 'COURSE_ENROLLMENT') {
    if (input.serviceStatus === 'CANCELLED') {
      return { allowed: false, requiresDispute: false, reason: 'تم إلغاء الاشتراك مسبقاً.' };
    }
    if ((input.completedLessonsCount ?? 0) > 0 || input.serviceStatus === 'COMPLETED') {
      return {
        allowed: false,
        requiresDispute: true,
        reason: 'بدأت دراسة الدورة بالفعل. يمكنك فتح نزاع لمراجعة الإدارة بدلاً من الإلغاء المباشر.',
      };
    }
    return { allowed: true, requiresDispute: false, reason: 'مؤهل للاسترداد الكامل قبل بدء الدروس.' };
  }

  if (input.serviceType === 'TASK_OFFER') {
    if (input.serviceStatus === 'OFFER_ACCEPTED') {
      return { allowed: true, requiresDispute: false, reason: 'مؤهل للإلغاء والاسترداد قبل بدء التنفيذ.' };
    }
    if (input.serviceStatus === 'IN_PROGRESS' || input.serviceStatus === 'DELIVERED') {
      return {
        allowed: false,
        requiresDispute: true,
        reason: 'بدأ تنفيذ المهمة بالفعل. في حال وجود خلاف يرجى فتح نزاع لمراجعة الإدارة.',
      };
    }
    return {
      allowed: false,
      requiresDispute: false,
      reason: 'لا يمكن إلغاء المهمة واستردادها في حالتها الحالية.',
    };
  }

  if (input.serviceType === 'BOOKING') {
    if (input.serviceStatus === 'CANCELLED') {
      return { allowed: false, requiresDispute: false, reason: 'تم إلغاء الحجز مسبقاً.' };
    }
    if (input.serviceStatus === 'COMPLETED') {
      return {
        allowed: false,
        requiresDispute: true,
        reason: 'تم إتمام الحجز بالفعل. يمكنك فتح نزاع إذا كان هناك خلاف.',
      };
    }
    if (input.sessionStartTime) {
      const start =
        input.sessionStartTime instanceof Date
          ? input.sessionStartTime
          : new Date(String(input.sessionStartTime).replace(' ', 'T'));
      if (!Number.isNaN(start.getTime()) && now.getTime() >= start.getTime()) {
        return {
          allowed: false,
          requiresDispute: true,
          reason: 'بدأ موعد الجلسة بالفعل. يتطلب الإلغاء بعد الموعد مراجعة الإدارة عبر نزاع.',
        };
      }
    }
    return { allowed: true, requiresDispute: false, reason: 'مؤهل للاسترداد الكامل قبل موعد الجلسة.' };
  }

  // SESSION_ENROLLMENT
  if (input.serviceStatus === 'CANCELLED' || input.serviceStatus === 'REJECTED') {
    return { allowed: false, requiresDispute: false, reason: 'الطلب ملغى أو مرفوض بالفعل.' };
  }
  if (input.sessionStartTime) {
    const start =
      input.sessionStartTime instanceof Date
        ? input.sessionStartTime
        : new Date(input.sessionStartTime);
    if (!Number.isNaN(start.getTime()) && now.getTime() >= start.getTime()) {
      return {
        allowed: false,
        requiresDispute: true,
        reason: 'بدأت الجلسة بالفعل ولا يمكن الاسترداد التلقائي؛ يرجى فتح نزاع للمراجعة.',
      };
    }
  }
  return { allowed: true, requiresDispute: false, reason: 'مؤهل للاسترداد الكامل قبل بدء الجلسة.' };
}

export function verifyLedgerEntriesBalanced(
  entries: Array<{ entrySide: LedgerEntrySide; amount: number | string }>
): boolean {
  if (entries.length === 0) return false;
  let debitUnits = 0;
  let creditUnits = 0;
  for (const e of entries) {
    const units = toMinorUnits(e.amount);
    if (units <= 0) return false;
    if (e.entrySide === 'DEBIT') debitUnits += units;
    else creditUnits += units;
  }
  return debitUnits > 0 && debitUnits === creditUnits;
}

export function canApplyBalanceChange(
  currentBalance: number | string,
  delta: number | string
): { allowed: boolean; nextBalanceUnits: number; reason?: string } {
  const curUnits = toMinorUnits(currentBalance);
  const deltaUnits = toMinorUnits(delta);
  const nextUnits = curUnits + deltaUnits;
  if (nextUnits < 0) {
    return {
      allowed: false,
      nextBalanceUnits: curUnits,
      reason: 'الرصيد الافتراضي غير كافٍ ولا يُسمح بالرصيد السالب.',
    };
  }
  return { allowed: true, nextBalanceUnits: nextUnits };
}
