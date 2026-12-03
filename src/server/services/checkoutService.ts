import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  availability,
  courses,
  educationalTasks,
  enrollments,
  providerProfiles,
  sessionEnrollments,
  taskOffers,
  teachingSessions,
  users,
  wallets,
} from '../../db/schema.ts';
import {
  canCourseAcceptNewEnrollment,
  computeSessionAvailability,
  type SessionStatus,
  type SessionType,
} from '../../lib/domain.ts';

const CHECKOUT_BOOKING_SERVICE_LABELS_AR: Record<string, string> = {
  PRIVATE_LESSON: 'درس خصوصي',
  MENTORSHIP: 'إرشاد مهني عملي',
  CONSULTATION: 'استشارة خبير',
};

const CHECKOUT_SESSION_TYPE_LABELS_AR: Record<string, string> = {
  ONE_TO_ONE: 'جلسة فردية (1:1)',
  GROUP: 'جلسة جماعية',
};
import {
  calculateVirtualPurchaseSplit,
  VIRTUAL_WALLET_CURRENCY,
} from '../../lib/walletDomain.ts';
import {
  computeCheckoutBalanceStatus,
  type CheckoutServiceType,
} from '../../lib/checkoutDomain.ts';
import {
  ensureAndLockWalletTx,
  getWalletFinancialConfig,
} from './walletService.ts';

export class CheckoutPreviewError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface CheckoutPreviewResult {
  serviceType: CheckoutServiceType;
  entitySummary: {
    id: number;
    secondaryId?: number;
  };
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  providerId: number;
  providerName: string;
  originalPrice: number;
  buyerFee: number;
  totalAmount: number;
  currency: string;
  commissionRatePercent: number;
  platformCommissionPreview: number;
  providerNetPreview: number;
  escrowDays: number;
  isFree: boolean;
  wallet: {
    availableBalance: number;
    isFrozen: boolean;
  };
  hasSufficientBalance: boolean;
  missingAmount: number;
  eligible: boolean;
  ineligibleCode: string | null;
  ineligibleReason: string | null;
  serviceReturnUrl: string;
  successPrimaryUrl: string;
  successPrimaryLabel: string;
}

export type CheckoutPreviewQuery =
  | { type: 'COURSE_ENROLLMENT'; courseId: number }
  | { type: 'TASK_OFFER'; taskId: number; offerId: number }
  | { type: 'BOOKING'; availabilityId: number }
  | { type: 'SESSION_ENROLLMENT'; sessionId: number };

async function getOrCreateBuyerWalletSnapshot(userId: number): Promise<{
  availableBalance: number;
  isFrozen: boolean;
}> {
  const [existing] = await db
    .select()
    .from(wallets)
    .where(eq(wallets.userId, userId))
    .limit(1);
  if (existing) {
    return {
      availableBalance: Number(existing.availableBalance),
      isFrozen: existing.isFrozen,
    };
  }
  const locked = await db.transaction(async (tx) => ensureAndLockWalletTx(tx, userId));
  return {
    availableBalance: Number(locked.availableBalance),
    isFrozen: locked.isFrozen,
  };
}

export async function buildInsufficientBalanceErrorPayload(
  userId: number,
  requiredAmount: number,
  message: string
): Promise<{
  error: string;
  code: 'INSUFFICIENT_WALLET_BALANCE';
  requiredAmount: number;
  availableBalance: number;
  missingAmount: number;
}> {
  const walletSnap = await getOrCreateBuyerWalletSnapshot(userId);
  const status = computeCheckoutBalanceStatus(
    walletSnap.availableBalance,
    Math.max(0, requiredAmount)
  );
  return {
    error: message,
    code: 'INSUFFICIENT_WALLET_BALANCE',
    requiredAmount: status.totalAmount,
    availableBalance: status.availableAmount,
    missingAmount: status.missingAmount,
  };
}

export async function getCheckoutPreview(
  buyerUserId: number,
  query: CheckoutPreviewQuery
): Promise<CheckoutPreviewResult> {
  const [walletSnap, config] = await Promise.all([
    getOrCreateBuyerWalletSnapshot(buyerUserId),
    getWalletFinancialConfig(db),
  ]);

  let title = '';
  let subtitle: string | null = null;
  let imageUrl: string | null = null;
  let providerId = 0;
  let providerName = '';
  let originalPrice = 0;
  let eligible = true;
  let ineligibleCode: string | null = null;
  let ineligibleReason: string | null = null;
  let serviceReturnUrl = '/';
  let successPrimaryUrl = '/dashboard';
  let successPrimaryLabel = 'عرض الخدمة';
  let entitySummary: { id: number; secondaryId?: number } = { id: 0 };

  if (query.type === 'COURSE_ENROLLMENT') {
    const [row] = await db
      .select({
        id: courses.id,
        title: courses.title,
        subtitle: courses.subtitle,
        thumbnailUrl: courses.thumbnailUrl,
        price: courses.price,
        status: courses.status,
        enrollmentStatus: courses.enrollmentStatus,
        maxStudents: courses.maxStudents,
        instructorUserId: courses.instructorUserId,
        instructorName: users.fullName,
        instructorStatus: users.accountStatus,
      })
      .from(courses)
      .innerJoin(users, eq(courses.instructorUserId, users.id))
      .where(eq(courses.id, query.courseId))
      .limit(1);

    if (!row || row.instructorStatus !== 'ACTIVE') {
      throw new CheckoutPreviewError(404, 'NOT_FOUND', 'الدورة غير متاحة للتسجيل.');
    }

    title = row.title;
    subtitle = row.subtitle;
    imageUrl = row.thumbnailUrl || null;
    providerId = row.instructorUserId;
    providerName = row.instructorName;
    originalPrice = Math.max(0, Number(row.price || 0));
    entitySummary = { id: row.id };
    serviceReturnUrl = `/courses/${row.id}`;
    successPrimaryUrl = `/courses/${row.id}`;
    successPrimaryLabel = 'الدخول إلى الدورة والدروس';

    if (row.instructorUserId === buyerUserId) {
      eligible = false;
      ineligibleCode = 'SELF_PURCHASE';
      ineligibleReason = 'لا يمكنك شراء أو التسجيل في دورتك التدريبية الخاصة.';
    } else {
      const enrRows = await db
        .select({
          id: enrollments.id,
          studentUserId: enrollments.studentUserId,
          status: enrollments.status,
        })
        .from(enrollments)
        .where(eq(enrollments.courseId, row.id));

      const myActive = enrRows.find(
        (e) => e.studentUserId === buyerUserId && e.status !== 'CANCELLED'
      );
      if (myActive) {
        eligible = false;
        ineligibleCode = 'ALREADY_ENROLLED';
        ineligibleReason = 'أنت مسجل بالفعل في هذه الدورة التدريبية.';
      } else {
        const capCheck = canCourseAcceptNewEnrollment({
          status: row.status,
          enrollmentStatus: row.enrollmentStatus,
          maxStudents: row.maxStudents,
          activeEnrolledCount: enrRows.filter((e) => e.status !== 'CANCELLED').length,
        });
        if (!capCheck.allowed) {
          eligible = false;
          ineligibleCode = 'REGISTRATION_CLOSED';
          ineligibleReason = capCheck.reason || 'التسجيل مغلق لهذه الدورة.';
        }
      }
    }
  } else if (query.type === 'TASK_OFFER') {
    const [taskRow] = await db
      .select()
      .from(educationalTasks)
      .where(eq(educationalTasks.id, query.taskId))
      .limit(1);

    if (!taskRow) {
      throw new CheckoutPreviewError(404, 'NOT_FOUND', 'المهمة غير موجودة.');
    }
    if (taskRow.studentUserId !== buyerUserId) {
      throw new CheckoutPreviewError(
        403,
        'FORBIDDEN',
        'فقط صاحب المهمة يمكنه إتمام الدفع وقبول العرض.'
      );
    }

    const [offerRow] = await db
      .select({
        id: taskOffers.id,
        taskId: taskOffers.taskId,
        teacherUserId: taskOffers.teacherUserId,
        proposedPrice: taskOffers.proposedPrice,
        expectedDuration: taskOffers.expectedDuration,
        status: taskOffers.status,
        teacherName: users.fullName,
        teacherStatus: users.accountStatus,
      })
      .from(taskOffers)
      .innerJoin(users, eq(taskOffers.teacherUserId, users.id))
      .where(and(eq(taskOffers.id, query.offerId), eq(taskOffers.taskId, query.taskId)))
      .limit(1);

    if (!offerRow || offerRow.teacherStatus !== 'ACTIVE') {
      throw new CheckoutPreviewError(404, 'NOT_FOUND', 'العرض غير متاح للقبول.');
    }

    title = `مهمة: ${taskRow.title}`;
    subtitle = `مدة التنفيذ المتوقعة: ${offerRow.expectedDuration}`;
    providerId = offerRow.teacherUserId;
    providerName = offerRow.teacherName;
    originalPrice = Math.max(0, Number(offerRow.proposedPrice || 0));
    entitySummary = { id: taskRow.id, secondaryId: offerRow.id };
    serviceReturnUrl = `/tasks/${taskRow.id}`;
    successPrimaryUrl = `/tasks/${taskRow.id}?focus=status`;
    successPrimaryLabel = 'متابعة تنفيذ المهمة والمحادثة';

    if (offerRow.teacherUserId === buyerUserId) {
      eligible = false;
      ineligibleCode = 'SELF_PURCHASE';
      ineligibleReason = 'لا يمكنك قبول عرض من نفسك.';
    } else if (
      taskRow.acceptedOfferId !== null ||
      (taskRow.status !== 'OPEN' && taskRow.status !== 'OFFERS_RECEIVED') ||
      offerRow.status !== 'PENDING'
    ) {
      eligible = false;
      ineligibleCode = 'OFFER_UNAVAILABLE';
      ineligibleReason = 'تم قبول عرض مسبقاً لهذه المهمة أو لم يعد العرض متاحاً.';
    }
  } else if (query.type === 'BOOKING') {
    const [slotRow] = await db
      .select({
        id: availability.id,
        providerUserId: availability.providerUserId,
        dayOfWeek: availability.dayOfWeek,
        slotDate: availability.slotDate,
        startTime: availability.startTime,
        endTime: availability.endTime,
        serviceType: availability.serviceType,
        isBooked: availability.isBooked,
        providerName: users.fullName,
        providerStatus: users.accountStatus,
      })
      .from(availability)
      .innerJoin(users, eq(availability.providerUserId, users.id))
      .where(eq(availability.id, query.availabilityId))
      .limit(1);

    if (!slotRow || slotRow.providerStatus !== 'ACTIVE') {
      throw new CheckoutPreviewError(404, 'NOT_FOUND', 'الموعد المطلوب غير متاح.');
    }

    const [pp] = await db
      .select({ hourlyRate: providerProfiles.hourlyRate })
      .from(providerProfiles)
      .where(eq(providerProfiles.userId, slotRow.providerUserId))
      .limit(1);

    const serviceLabel =
      CHECKOUT_BOOKING_SERVICE_LABELS_AR[slotRow.serviceType] || slotRow.serviceType;
    title = `${serviceLabel} مع ${slotRow.providerName}`;
    subtitle = `الموعد: ${slotRow.dayOfWeek} ${slotRow.slotDate} (${slotRow.startTime} - ${slotRow.endTime})`;
    providerId = slotRow.providerUserId;
    providerName = slotRow.providerName;
    originalPrice = Math.max(0, pp ? Number(pp.hourlyRate) : 30);
    entitySummary = { id: slotRow.id };
    serviceReturnUrl = '/providers';
    successPrimaryUrl = '/providers?focus=bookings';
    successPrimaryLabel = 'عرض حجوزاتي وتفاصيل الجلسة';

    if (slotRow.providerUserId === buyerUserId) {
      eligible = false;
      ineligibleCode = 'SELF_PURCHASE';
      ineligibleReason = 'لا يمكنك حجز موعد مع نفسك.';
    } else if (slotRow.isBooked) {
      eligible = false;
      ineligibleCode = 'SLOT_UNAVAILABLE';
      ineligibleReason = 'عذراً، هذا الموعد غير متاح أو تم حجزه مسبقاً.';
    }
  } else {
    const [sessionRow] = await db
      .select({
        id: teachingSessions.id,
        teacherUserId: teachingSessions.teacherUserId,
        sessionType: teachingSessions.sessionType,
        title: teachingSessions.title,
        startTime: teachingSessions.startTime,
        endTime: teachingSessions.endTime,
        capacity: teachingSessions.capacity,
        price: teachingSessions.price,
        status: teachingSessions.status,
        registrationDeadline: teachingSessions.registrationDeadline,
        teacherName: users.fullName,
        teacherStatus: users.accountStatus,
      })
      .from(teachingSessions)
      .innerJoin(users, eq(teachingSessions.teacherUserId, users.id))
      .where(eq(teachingSessions.id, query.sessionId))
      .limit(1);

    if (!sessionRow || sessionRow.teacherStatus !== 'ACTIVE') {
      throw new CheckoutPreviewError(404, 'NOT_FOUND', 'الحصة التعليمية غير موجودة.');
    }

    const typeLabel =
      CHECKOUT_SESSION_TYPE_LABELS_AR[sessionRow.sessionType] || sessionRow.sessionType;
    title = sessionRow.title;
    subtitle = `${typeLabel} · ${sessionRow.startTime.toLocaleString('ar-EG', {
      dateStyle: 'medium',
      timeStyle: 'short',
    })}`;
    providerId = sessionRow.teacherUserId;
    providerName = sessionRow.teacherName;
    originalPrice = Math.max(0, Number(sessionRow.price || 0));
    entitySummary = { id: sessionRow.id };
    serviceReturnUrl = `/instructors/${sessionRow.teacherUserId}`;
    successPrimaryUrl = '/dashboard?section=my-sessions';
    successPrimaryLabel = 'متابعة طلبات وجلسات التعلّم';

    if (sessionRow.teacherUserId === buyerUserId) {
      eligible = false;
      ineligibleCode = 'SELF_PURCHASE';
      ineligibleReason = 'لا يمكنك تقديم طلب حجز لجلستك الخاصة.';
    } else {
      const existingEnrs = await db
        .select({
          id: sessionEnrollments.id,
          studentUserId: sessionEnrollments.studentUserId,
          status: sessionEnrollments.status,
        })
        .from(sessionEnrollments)
        .where(eq(sessionEnrollments.sessionId, sessionRow.id));

      const duplicate = existingEnrs.find(
        (e) =>
          e.studentUserId === buyerUserId &&
          (e.status === 'PENDING' || e.status === 'ACCEPTED')
      );
      if (duplicate) {
        eligible = false;
        ineligibleCode = 'ALREADY_ENROLLED';
        ineligibleReason = 'لديك طلب حجز أو تسجيل نشط بالفعل في هذه الحصة.';
      } else {
        const avail = computeSessionAvailability({
          sessionType: sessionRow.sessionType as SessionType,
          capacity: sessionRow.capacity,
          acceptedCount: existingEnrs.filter((e) => e.status === 'ACCEPTED').length,
          status: sessionRow.status as SessionStatus,
          startTime: sessionRow.startTime,
          registrationDeadline: sessionRow.registrationDeadline,
        });
        if (!avail.isRegistrationOpen) {
          eligible = false;
          ineligibleCode = 'REGISTRATION_CLOSED';
          ineligibleReason = 'التسجيل مغلق لهذه الحصة أو اكتمل عدد المقاعد المتاحة.';
        }
      }
    }
  }

  if (eligible && walletSnap.isFrozen && originalPrice > 0) {
    eligible = false;
    ineligibleCode = 'BUYER_WALLET_FROZEN';
    ineligibleReason = 'محفظتك الافتراضية مجمّدة حالياً؛ تواصل مع الإدارة.';
  }

  const split = calculateVirtualPurchaseSplit(
    originalPrice,
    config.commissionRatePercent
  );
  const balanceStatus = computeCheckoutBalanceStatus(
    walletSnap.availableBalance,
    split.gross
  );

  return {
    serviceType: query.type,
    entitySummary,
    title,
    subtitle,
    imageUrl,
    providerId,
    providerName,
    originalPrice: split.gross,
    buyerFee: 0,
    totalAmount: split.gross,
    currency: VIRTUAL_WALLET_CURRENCY,
    commissionRatePercent: split.commissionRate,
    platformCommissionPreview: split.commission,
    providerNetPreview: split.net,
    escrowDays: config.escrowReleaseDays,
    isFree: split.gross <= 0,
    wallet: walletSnap,
    hasSufficientBalance: split.gross <= 0 ? true : balanceStatus.hasSufficientBalance,
    missingAmount: split.gross <= 0 ? 0 : balanceStatus.missingAmount,
    eligible,
    ineligibleCode,
    ineligibleReason,
    serviceReturnUrl,
    successPrimaryUrl,
    successPrimaryLabel,
  };
}
