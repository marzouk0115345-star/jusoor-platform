import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  apiFetch,
  ApiError,
  CHECKOUT_SERVICE_TYPE_LABELS_AR,
  createIdempotencyKey,
  fetchCheckoutPreview,
  formatVirtualCredits,
  parseCheckoutSearchParams,
  VIRTUAL_WALLET_SHORT_DISCLAIMER_AR,
  type CheckoutPreviewItem,
  type CheckoutTargetParams,
  type WalletPaymentItem,
} from '../lib/api';
import {
  detectSimulatedCardBrand,
  formatSimulatedCardNumber,
  formatSimulatedExpiry,
  maskSimulatedCardPreview,
  validateSimulatedCardForm,
  type SimulatedCardFormInput,
} from '../lib/checkoutDomain';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { SafeImage } from '../components/SafeImage';
import { PageHeader } from '../components/ui/PageHeader';
import { StateBanner } from '../components/ui/StateBanner';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton';
import { JUSOOR_TRANSITION } from '../components/ui/MotionPrimitives';

type CheckoutStepState = 'FORM' | 'SUCCESS' | 'FAILURE' | 'INSUFFICIENT_BALANCE';

interface PaymentReceiptInfo {
  serviceTitle: string;
  amount: number;
  paymentReference: string;
  paidAt: string;
  statusLabel: string;
}

interface ShortfallInfo {
  availableBalance: number;
  requiredAmount: number;
  missingAmount: number;
}

const INITIAL_CARD_STATE: SimulatedCardFormInput = {
  cardHolder: '',
  cardNumber: '',
  expiry: '',
  cvv: '',
};

export function CheckoutPage() {
  const [searchParams] = useSearchParams();
  const { user, loading: authLoading, openAuthModal, refreshUser } = useAuth();
  const { showToast } = useToast();
  const reduced = useReducedMotion();

  const target = useMemo(
    () => parseCheckoutSearchParams(searchParams),
    [searchParams]
  );

  const [preview, setPreview] = useState<CheckoutPreviewItem | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Transient client-only simulated card state (NEVER sent to API, NEVER persisted)
  const [cardForm, setCardForm] = useState<SimulatedCardFormInput>(INITIAL_CARD_STATE);
  const [cardErrors, setCardErrors] = useState<
    Partial<Record<keyof SimulatedCardFormInput, string>>
  >({});

  // Optional contextual fields for booking topic/notes when coming directly or via modal
  const [bookingTopic, setBookingTopic] = useState(
    () => (target?.type === 'BOOKING' ? target.topic || '' : '')
  );
  const [bookingNotes, setBookingNotes] = useState(
    () => (target?.type === 'BOOKING' ? target.notes || '' : '')
  );
  const [topicError, setTopicError] = useState<string | null>(null);

  const [step, setStep] = useState<CheckoutStepState>('FORM');
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<PaymentReceiptInfo | null>(null);
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [shortfall, setShortfall] = useState<ShortfallInfo | null>(null);

  const idempotencyKeyRef = useRef<string>(createIdempotencyKey('checkout'));

  const clearCardMemory = useCallback(() => {
    setCardForm(INITIAL_CARD_STATE);
    setCardErrors({});
  }, []);

  // Always wipe transient card fields on unmount or route navigation
  useEffect(() => {
    return () => {
      setCardForm(INITIAL_CARD_STATE);
      setCardErrors({});
    };
  }, []);

  useEffect(() => {
    if (target?.type === 'BOOKING') {
      setBookingTopic(target.topic || '');
      setBookingNotes(target.notes || '');
    }
  }, [target]);

  useEffect(() => {
    if (step !== 'FORM') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [step]);

  const loadPreview = useCallback(async () => {
    if (!target || !user) {
      setLoadingPreview(false);
      return;
    }
    setLoadingPreview(true);
    setPreviewError(null);
    try {
      const apiTarget =
        target.type === 'COURSE_ENROLLMENT'
          ? { type: 'COURSE_ENROLLMENT' as const, courseId: target.courseId }
          : target.type === 'TASK_OFFER'
          ? { type: 'TASK_OFFER' as const, taskId: target.taskId, offerId: target.offerId }
          : target.type === 'BOOKING'
          ? { type: 'BOOKING' as const, availabilityId: target.availabilityId }
          : { type: 'SESSION_ENROLLMENT' as const, sessionId: target.sessionId };

      const res = await fetchCheckoutPreview(apiTarget);
      setPreview(res.preview);
      if (!res.preview.isFree && !res.preview.hasSufficientBalance) {
        setShortfall({
          availableBalance: res.preview.wallet.availableBalance,
          requiredAmount: res.preview.totalAmount,
          missingAmount: res.preview.missingAmount,
        });
        setStep('INSUFFICIENT_BALANCE');
      }
    } catch (err) {
      setPreview(null);
      setPreviewError(
        err instanceof Error ? err.message : 'تعذر تحميل بيانات الطلب من الخادم.'
      );
    } finally {
      setLoadingPreview(false);
    }
  }, [target, user]);

  useEffect(() => {
    if (authLoading) return;
    if (user && target) {
      loadPreview();
    } else {
      setLoadingPreview(false);
    }
  }, [authLoading, user, target, loadPreview]);

  const executeBackendPurchase = async (activeTarget: CheckoutTargetParams) => {
    const idempotencyKey = idempotencyKeyRef.current;

    if (activeTarget.type === 'COURSE_ENROLLMENT') {
      return apiFetch<{ payment?: WalletPaymentItem | null }>(
        `/api/courses/${activeTarget.courseId}/enroll`,
        {
          method: 'POST',
          body: JSON.stringify({ idempotencyKey }),
        }
      );
    }

    if (activeTarget.type === 'TASK_OFFER') {
      return apiFetch<{ payment?: WalletPaymentItem | null }>(
        `/api/tasks/${activeTarget.taskId}/accept-offer/${activeTarget.offerId}`,
        {
          method: 'POST',
          body: JSON.stringify({ idempotencyKey }),
        }
      );
    }

    if (activeTarget.type === 'BOOKING') {
      return apiFetch<{ payment?: WalletPaymentItem | null }>('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          availabilityId: activeTarget.availabilityId,
          topic: bookingTopic.trim(),
          notes: bookingNotes.trim() || undefined,
          idempotencyKey,
        }),
      });
    }

    return apiFetch<{ payment?: WalletPaymentItem | null }>(
      `/api/teaching-sessions/${activeTarget.sessionId}/enroll`,
      {
        method: 'POST',
        body: JSON.stringify({
          notes: activeTarget.notes?.trim() || undefined,
          idempotencyKey,
        }),
      }
    );
  };

  const handleDirectFreeEnrollment = async () => {
    if (!target || !preview || !preview.isFree || submitting) return;
    if (target.type === 'BOOKING' && bookingTopic.trim().length < 4) {
      setTopicError('يرجى إدخال موضوع الجلسة (4 أحرف على الأقل).');
      return;
    }
    setTopicError(null);
    setSubmitting(true);
    try {
      const res = await executeBackendPurchase(target);
      setReceipt({
        serviceTitle: preview.title,
        amount: 0,
        paymentReference: res.payment?.paymentReference || `FREE-${Date.now()}`,
        paidAt: res.payment?.createdAt || new Date().toISOString(),
        statusLabel: 'تم التسجيل المجاني بنجاح',
      });
      setStep('SUCCESS');
      showToast('success', 'تم تأكيد التسجيل المجاني بنجاح!');
      await refreshUser();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'تعذر إتمام التسجيل.';
      setFailureMessage(errMsg);
      setStep('FAILURE');
      showToast('error', errMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target || !preview || submitting) return;

    let hasClientError = false;

    if (target.type === 'BOOKING' && bookingTopic.trim().length < 4) {
      setTopicError('يرجى إدخال موضوع الجلسة (4 أحرف على الأقل).');
      hasClientError = true;
    } else {
      setTopicError(null);
    }

    const validation = validateSimulatedCardForm(cardForm);
    setCardErrors(validation.errors);
    if (!validation.valid) {
      hasClientError = true;
    }

    if (hasClientError) {
      return;
    }

    // Clear simulated card state immediately before executing wallet purchase
    clearCardMemory();
    setSubmitting(true);
    setFailureMessage(null);

    try {
      const res = await executeBackendPurchase(target);
      const payment = res.payment || null;
      setReceipt({
        serviceTitle: preview.title,
        amount: payment ? Number(payment.amount) : preview.totalAmount,
        paymentReference: payment?.paymentReference || `JSR-${Date.now()}`,
        paidAt: payment?.createdAt || new Date().toISOString(),
        statusLabel: 'محتجز في الضمان المالي لحين إتمام الخدمة',
      });
      setStep('SUCCESS');
      showToast('success', 'تمت عملية الدفع الافتراضي وتأكيد طلبك بنجاح!');
      await refreshUser();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INSUFFICIENT_WALLET_BALANCE') {
        const d = err.data || {};
        const availableBalance =
          typeof d.availableBalance === 'number'
            ? d.availableBalance
            : preview.wallet.availableBalance;
        const requiredAmount =
          typeof d.requiredAmount === 'number' ? d.requiredAmount : preview.totalAmount;
        const missingAmount =
          typeof d.missingAmount === 'number'
            ? d.missingAmount
            : Math.max(0, requiredAmount - availableBalance);
        setShortfall({
          availableBalance,
          requiredAmount,
          missingAmount,
        });
        setStep('INSUFFICIENT_BALANCE');
        showToast('error', err.message);
      } else {
        const msg = err instanceof Error ? err.message : 'تعذر إتمام عملية الدفع.';
        setFailureMessage(msg);
        setStep('FAILURE');
        showToast('error', msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = async () => {
    idempotencyKeyRef.current = createIdempotencyKey('checkout');
    clearCardMemory();
    setFailureMessage(null);
    setStep('FORM');
    await loadPreview();
  };

  const handleFillDemoCard = () => {
    setCardForm({
      cardHolder: user?.fullName || 'متعلم جسور',
      cardNumber: '4242 4242 4242 4242',
      expiry: '12/28',
      cvv: '123',
    });
    setCardErrors({});
  };

  const cardBrand = detectSimulatedCardBrand(cardForm.cardNumber);
  const cardBrandLabel =
    cardBrand === 'VISA'
      ? 'VISA DEMO'
      : cardBrand === 'MASTERCARD'
      ? 'MASTERCARD DEMO'
      : cardBrand === 'MEEZA'
      ? 'MEEZA DEMO'
      : 'VIRTUAL CARD';

  if (!target) {
    return (
      <div>
        <PageHeader
          breadcrumbs={[
            { label: 'الرئيسية', to: '/' },
            { label: 'إتمام الدفع' },
          ]}
          kicker="نظام الدفع الداخلي الآمن"
          title="بوابة الدفع بالمحفظة الافتراضية"
          subtitle="يرجى اختيار خدمة أو دورة أو جلسة صالحة للانتقال إلى صفحة إتمام الدفع."
        />
        <div className="container-xxl px-3 px-sm-4 py-5">
          <EmptyState
            icon="bi-credit-card-2-front"
            title="رابط الدفع غير مكتمل أو غير صالح"
            description="لم نتمكن من تحديد الخدمة المطلوب شراؤها. يرجى العودة واختيار الخدمة من جديد."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <Link to="/courses" className="btn-jusoor-primary px-4 py-2.5 text-[15px]">
                  تصفح الدورات التدريبية
                </Link>
                <Link to="/providers" className="btn-jusoor-outline px-4 py-2.5 text-[15px]">
                  حجز الجلسات والخبراء
                </Link>
              </div>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={[
          { label: 'الرئيسية', to: '/' },
          ...(preview
            ? [{ label: preview.title, to: preview.serviceReturnUrl }]
            : []),
          { label: 'إتمام الدفع' },
        ]}
        kicker="بوابة الدفع التجريبية · المحفظة الافتراضية"
        title="إتمام الدفع ومراجعة الطلب"
        subtitle="دفع محاكى مرتبط مباشرةً برصيد محفظتك الافتراضية ونظام الضمان المالي (Escrow) داخل جسور."
      />

      <div className="container-xxl px-3 px-sm-4 py-4 py-md-5">
        {authLoading || loadingPreview ? (
          <div className="row g-4">
            <div className="col-12 col-lg-5">
              <LoadingSkeleton variant="cards" count={1} />
            </div>
            <div className="col-12 col-lg-7">
              <LoadingSkeleton variant="detail" count={1} />
            </div>
          </div>
        ) : !user ? (
          <div className="jusoor-card p-5 text-center max-w-xl mx-auto space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-[#EAF4F8] text-[#247BA0] flex items-center justify-center mx-auto text-2xl">
              <i className="bi bi-shield-lock-fill" aria-hidden="true" />
            </div>
            <h2 className="jusoor-section-title m-0">سجّل الدخول للمتابعة إلى الدفع</h2>
            <p className="jusoor-body-text text-[#64748B] m-0">
              يلزم تسجيل الدخول بحسابك في منصة جسور للتحقق من رصيد محفظتك الافتراضية وتأكيد الطلب بأمان.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={openAuthModal}
                data-testid="checkout-login-btn"
                className="btn-jusoor-primary px-5 py-2.5 text-[15px] cursor-pointer"
              >
                تسجيل الدخول / إنشاء حساب
              </button>
              <Link to="/courses" className="btn-jusoor-outline px-4 py-2.5 text-[15px]">
                العودة للدورات
              </Link>
            </div>
          </div>
        ) : previewError || !preview ? (
          <EmptyState
            icon="bi-exclamation-circle"
            title={previewError || 'تعذر تجهيز ملخص الطلب'}
            description="قد تكون الخدمة غير متوفرة حالياً أو تم تحديث حالتها."
            action={
              <Link to="/dashboard?section=wallet" className="btn-jusoor-primary px-4 py-2.5 text-[15px]">
                الانتقال إلى المحفظة
              </Link>
            }
          />
        ) : (
          <div className="row g-4 align-items-start">
            {/* Section A: Authoritative Order Summary */}
            <div className="col-12 col-lg-5 order-1 order-lg-2">
              <aside
                aria-label="ملخص الطلب"
                data-testid="checkout-order-summary"
                className="jusoor-card p-4 p-sm-5 space-y-4 lg:sticky lg:top-24"
              >
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#EDF2F7]">
                  <h2 className="jusoor-card-title m-0 flex items-center gap-2">
                    <i className="bi bi-receipt text-[#0F766E]" aria-hidden="true" />
                    <span>ملخص الطلب</span>
                  </h2>
                  <span className="text-sm font-semibold text-[#0F766E] bg-[#E8F8F5] px-2.5 py-1 rounded-lg">
                    {CHECKOUT_SERVICE_TYPE_LABELS_AR[preview.serviceType]}
                  </span>
                </div>

                <div className="flex items-start gap-3.5">
                  {preview.imageUrl ? (
                    <SafeImage
                      src={preview.imageUrl}
                      alt={preview.title}
                      className="w-20 h-20 rounded-xl object-cover shrink-0 border border-[#DCE5F0]"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-[#EAF4F8] text-[#247BA0] flex items-center justify-center shrink-0 text-2xl border border-[#DCE5F0]">
                      <i
                        className={`bi ${
                          preview.serviceType === 'TASK_OFFER'
                            ? 'bi-briefcase-fill'
                            : preview.serviceType === 'BOOKING'
                            ? 'bi-calendar2-check-fill'
                            : preview.serviceType === 'SESSION_ENROLLMENT'
                            ? 'bi-camera-video-fill'
                            : 'bi-journal-bookmark-fill'
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                  )}
                  <div className="space-y-1 min-w-0 flex-1">
                    <h3
                      data-testid="checkout-service-title"
                      className="text-[17px] font-bold text-[#102A43] leading-snug m-0"
                    >
                      {preview.title}
                    </h3>
                    {preview.subtitle && (
                      <p className="text-sm text-[#64748B] m-0 line-clamp-2">
                        {preview.subtitle}
                      </p>
                    )}
                    <div className="text-sm text-[#475569] flex items-center gap-1.5 pt-0.5">
                      <i className="bi bi-person-badge text-[#247BA0]" aria-hidden="true" />
                      <span>مقدّم الخدمة:</span>
                      <strong className="text-[#102A43]">{preview.providerName}</strong>
                    </div>
                  </div>
                </div>

                <div className="jusoor-subcard p-3.5 space-y-2.5 text-[15px]">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[#64748B]">السعر الأصلي للخدمة</span>
                    <span
                      data-testid="checkout-original-price"
                      className="font-mono-num font-semibold text-[#102A43] whitespace-nowrap shrink-0"
                    >
                      {preview.isFree ? 'مجانية (0 ج.م)' : formatVirtualCredits(preview.originalPrice)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-[#64748B]">رسوم الدفع الإضافية على المشتري</span>
                    <span className="font-mono-num font-semibold text-[#0F766E] whitespace-nowrap shrink-0">
                      0 ج.م افتراضي
                    </span>
                  </div>
                  <div className="pt-2.5 border-t border-[#DCE5F0] flex items-center justify-between gap-3">
                    <span className="font-bold text-[#102A43]">الإجمالي المطلوب خصمه</span>
                    <span
                      data-testid="checkout-total-amount"
                      className="font-mono-num text-lg sm:text-xl font-extrabold text-[#102A43] whitespace-nowrap shrink-0"
                    >
                      {formatVirtualCredits(preview.totalAmount)}
                    </span>
                  </div>
                </div>

                <div
                  className={`p-3.5 rounded-xl border text-sm space-y-1 ${
                    preview.hasSufficientBalance
                      ? 'bg-[#E8F8F5] border-[#99E2D8] text-[#0F766E]'
                      : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 font-bold">
                    <span>رصيد محفظتك الافتراضية المتاح</span>
                    <span
                      data-testid="checkout-wallet-balance"
                      className="font-mono-num text-[15px] whitespace-nowrap shrink-0"
                    >
                      {formatVirtualCredits(preview.wallet.availableBalance)}
                    </span>
                  </div>
                  {!preview.isFree && (
                    <div className="text-sm opacity-90">
                      {preview.hasSufficientBalance
                        ? `الرصيد المتبقي المتوقع بعد الخصم: ${formatVirtualCredits(
                            Math.max(0, preview.wallet.availableBalance - preview.totalAmount)
                          )}`
                        : `ينقصك ${formatVirtualCredits(preview.missingAmount)} لإتمام هذا الطلب.`}
                    </div>
                  )}
                </div>

                <div className="jusoor-surface-soft p-3.5 text-sm text-[#475569] space-y-1.5">
                  <div className="font-bold text-[#102A43] flex items-center gap-2">
                    <i className="bi bi-shield-check text-[#0F766E]" aria-hidden="true" />
                    <span>حماية الضمان المالي (Escrow)</span>
                  </div>
                  <p className="m-0 leading-relaxed">
                    يُحجز المبلغ بأمان داخل الضمان لمدة تصل إلى {preview.escrowDays} أيام بعد التسليم،
                    ويُحتسب ضمن السعر عمولة منصة جسور الافتراضية ({preview.commissionRatePercent}٪) من صافي أرباح مقدّم الخدمة دون أي رسوم إضافية عليك.
                  </p>
                </div>
              </aside>
            </div>

            {/* Section B: Payment Action / Card Simulation / States */}
            <div className="col-12 col-lg-7 order-2 order-lg-1">
              <AnimatePresence mode="wait">
                {step === 'SUCCESS' && receipt ? (
                  <motion.section
                    key="checkout-success"
                    data-testid="checkout-success-state"
                    initial={reduced ? false : { opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduced ? undefined : { opacity: 0 }}
                    transition={JUSOOR_TRANSITION.standard}
                    className="jusoor-card p-4 p-sm-5 space-y-5"
                  >
                    <div className="text-center space-y-3 pt-2">
                      <motion.div
                        initial={reduced ? false : { scale: 0.75, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                        className="w-16 h-16 rounded-2xl bg-[#E8F8F5] border border-[#99E2D8] text-[#0F766E] flex items-center justify-center mx-auto text-3xl"
                      >
                        <i className="bi bi-check-circle-fill" aria-hidden="true" />
                      </motion.div>
                      <h2 className="jusoor-section-title m-0 text-[#0F766E]">
                        تم الدفع وتأكيد العملية بنجاح!
                      </h2>
                      <p className="jusoor-body-text text-[#475569] m-0">
                        تم خصم المبلغ من رصيدك الافتراضي بنجاح وتفعيل الخدمة المرتبطة في حسابك.
                      </p>
                    </div>

                    <dl className="jusoor-subcard p-4 row g-3 m-0 text-[15px]">
                      <div className="col-12">
                        <dt className="text-sm text-[#64748B]">الخدمة</dt>
                        <dd className="font-bold text-[#102A43] mt-0.5 mb-0">
                          {receipt.serviceTitle}
                        </dd>
                      </div>
                      <div className="col-12 col-sm-6">
                        <dt className="text-sm text-[#64748B]">المبلغ المدفوع</dt>
                        <dd
                          data-testid="checkout-receipt-amount"
                          className="font-mono-num font-bold text-[#0F766E] mt-0.5 mb-0"
                        >
                          {receipt.amount === 0
                            ? 'مجانية (0 ج.م)'
                            : formatVirtualCredits(receipt.amount)}
                        </dd>
                      </div>
                      <div className="col-12 col-sm-6">
                        <dt className="text-sm text-[#64748B]">الرقم المرجعي للمعاملة</dt>
                        <dd
                          data-testid="checkout-receipt-ref"
                          className="font-mono-num text-[14px] font-bold text-[#102A43] mt-0.5 mb-0 text-right break-all"
                          dir="ltr"
                        >
                          {receipt.paymentReference}
                        </dd>
                      </div>
                      <div className="col-12 col-sm-6">
                        <dt className="text-sm text-[#64748B]">تاريخ ووقت الدفع</dt>
                        <dd className="font-mono-num text-[#172B4D] mt-0.5 mb-0">
                          {new Date(receipt.paidAt).toLocaleString('ar-EG')}
                        </dd>
                      </div>
                      <div className="col-12 col-sm-6">
                        <dt className="text-sm text-[#64748B]">حالة الضمان المالي</dt>
                        <dd className="font-semibold text-[#102A43] mt-0.5 mb-0">
                          {receipt.statusLabel}
                        </dd>
                      </div>
                    </dl>

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <Link
                        to={preview.successPrimaryUrl}
                        data-testid="checkout-view-service-btn"
                        className="btn-jusoor-primary px-5 py-2.5 text-[15px] inline-flex items-center gap-2"
                      >
                        <i className="bi bi-arrow-left-circle-fill" aria-hidden="true" />
                        <span>{preview.successPrimaryLabel}</span>
                      </Link>
                      <Link
                        to="/dashboard?section=wallet"
                        data-testid="checkout-go-wallet-btn"
                        className="btn-jusoor-outline px-4 py-2.5 text-[15px] inline-flex items-center gap-2"
                      >
                        <i className="bi bi-wallet2" aria-hidden="true" />
                        <span>الانتقال إلى المحفظة</span>
                      </Link>
                    </div>
                  </motion.section>
                ) : step === 'FAILURE' ? (
                  <motion.section
                    key="checkout-failure"
                    data-testid="checkout-failure-state"
                    initial={reduced ? false : { opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduced ? undefined : { opacity: 0 }}
                    transition={JUSOOR_TRANSITION.standard}
                    className="jusoor-card p-4 p-sm-5 space-y-5"
                  >
                    <div className="text-center space-y-3 pt-2">
                      <div className="w-16 h-16 rounded-2xl bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] flex items-center justify-center mx-auto text-3xl">
                        <i className="bi bi-x-octagon-fill" aria-hidden="true" />
                      </div>
                      <h2 className="jusoor-section-title m-0 text-[#DC2626]">
                        لم تكتمل عملية الدفع
                      </h2>
                      <p className="jusoor-body-text text-[#475569] m-0">
                        {failureMessage || 'حدث خطأ أثناء تنفيذ الدفع ولم يتم خصم أي مبلغ من محفظتك.'}
                      </p>
                    </div>

                    <StateBanner
                      variant="error"
                      message="تم حفظ سلامة محفظتك بالكامل — لم يُخصم أي رصيد من حسابك عند فشل المعاملة."
                    />

                    <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={handleRetry}
                        data-testid="checkout-retry-btn"
                        className="btn-jusoor-primary px-5 py-2.5 text-[15px] cursor-pointer inline-flex items-center gap-2"
                      >
                        <i className="bi bi-arrow-clockwise" aria-hidden="true" />
                        <span>إعادة المحاولة</span>
                      </button>
                      <Link
                        to="/dashboard?section=wallet"
                        className="btn-jusoor-outline px-4 py-2.5 text-[15px]"
                      >
                        العودة إلى المحفظة
                      </Link>
                      <Link
                        to={preview.serviceReturnUrl}
                        className="btn-jusoor-outline px-4 py-2.5 text-[15px]"
                      >
                        العودة للخدمة
                      </Link>
                    </div>
                  </motion.section>
                ) : step === 'INSUFFICIENT_BALANCE' ||
                  (!preview.isFree && !preview.hasSufficientBalance) ? (
                  <motion.section
                    key="checkout-insufficient"
                    data-testid="checkout-insufficient-state"
                    initial={reduced ? false : { opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={JUSOOR_TRANSITION.standard}
                    className="jusoor-card p-4 p-sm-5 space-y-5"
                  >
                    <div className="flex items-start gap-3.5">
                      <div className="w-12 h-12 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] flex items-center justify-center shrink-0 text-2xl">
                        <i className="bi bi-wallet-fill" aria-hidden="true" />
                      </div>
                      <div className="space-y-1">
                        <h2 className="jusoor-section-title m-0 text-[#991B1B]">
                          الرصيد في المحفظة الافتراضية غير كافٍ
                        </h2>
                        <p className="jusoor-body-text text-[#475569] m-0">
                          لا يكفي رصيدك المتاح حالياً لتغطية تكلفة هذه الخدمة، ولن يتم تنفيذ أي خصم جزئي أو إنشاء رصيد سالب.
                        </p>
                      </div>
                    </div>

                    <div className="row g-3">
                      <div className="col-12 col-sm-4">
                        <div className="jusoor-subcard p-3.5">
                          <div className="text-sm text-[#64748B]">الرصيد المتاح حالياً</div>
                          <div
                            data-testid="insufficient-available-balance"
                            className="font-mono-num text-lg font-extrabold text-[#102A43] mt-1"
                          >
                            {formatVirtualCredits(
                              shortfall?.availableBalance ?? preview.wallet.availableBalance
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="col-12 col-sm-4">
                        <div className="jusoor-subcard p-3.5">
                          <div className="text-sm text-[#64748B]">المبلغ المطلوب</div>
                          <div
                            data-testid="insufficient-required-amount"
                            className="font-mono-num text-lg font-extrabold text-[#102A43] mt-1"
                          >
                            {formatVirtualCredits(
                              shortfall?.requiredAmount ?? preview.totalAmount
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="col-12 col-sm-4">
                        <div className="p-3.5 rounded-[14px] bg-[#FEF2F2] border border-[#FECACA]">
                          <div className="text-sm text-[#991B1B] font-semibold">المبلغ الناقص</div>
                          <div
                            data-testid="insufficient-missing-amount"
                            className="font-mono-num text-lg font-extrabold text-[#DC2626] mt-1"
                          >
                            {formatVirtualCredits(
                              shortfall?.missingAmount ?? preview.missingAmount
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    <StateBanner
                      variant="info"
                      message="تستخدم منصة جسور رصيداً افتراضياً داخلياً عبر المنحة الترحيبية وأرباح الخدمات المحررة ولا تتضمن شحناً مالياً خارجياً حالياً. يمكنك مراجعة رصيدك أو انتظار تحرير أرباحك المعلّقة."
                    />

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <Link
                        to="/dashboard?section=wallet"
                        data-testid="insufficient-wallet-link"
                        className="btn-jusoor-primary px-5 py-2.5 text-[15px] inline-flex items-center gap-2"
                      >
                        <i className="bi bi-wallet2" aria-hidden="true" />
                        <span>العودة إلى المحفظة الافتراضية</span>
                      </Link>
                      <Link
                        to={preview.serviceReturnUrl}
                        className="btn-jusoor-outline px-4 py-2.5 text-[15px]"
                      >
                        العودة إلى تفاصيل الخدمة
                      </Link>
                    </div>
                  </motion.section>
                ) : !preview.eligible ? (
                  <section
                    data-testid="checkout-ineligible-state"
                    className="jusoor-card p-4 p-sm-5 space-y-4"
                  >
                    <StateBanner
                      variant="warning"
                      message={preview.ineligibleReason || 'لا يمكن إتمام هذه العملية في الوقت الحالي.'}
                    />
                    <div className="flex flex-wrap items-center gap-3">
                      <Link
                        to={preview.serviceReturnUrl}
                        className="btn-jusoor-primary px-5 py-2.5 text-[15px]"
                      >
                        العودة إلى الخدمة
                      </Link>
                      <Link
                        to="/dashboard?section=wallet"
                        className="btn-jusoor-outline px-4 py-2.5 text-[15px]"
                      >
                        الانتقال إلى المحفظة
                      </Link>
                    </div>
                  </section>
                ) : preview.isFree ? (
                  <section className="jusoor-card p-4 p-sm-5 space-y-4">
                    <h2 className="jusoor-section-title m-0">تأكيد التسجيل المجاني</h2>
                    <p className="jusoor-body-text text-[#475569] m-0">
                      هذه الخدمة مجانية بالكامل (0 ج.م) ولا تتطلب إدخال بيانات بطاقة أو خصماً من المحفظة.
                    </p>
                    {target.type === 'BOOKING' && (
                      <div className="space-y-3">
                        <div>
                          <label
                            htmlFor="free-booking-topic"
                            className="block text-[15px] font-semibold text-[#172B4D] mb-1.5"
                          >
                            موضوع الجلسة
                          </label>
                          <input
                            id="free-booking-topic"
                            type="text"
                            value={bookingTopic}
                            onChange={(e) => {
                              setBookingTopic(e.target.value);
                              setTopicError(null);
                            }}
                            placeholder="مثال: استشارة أو شرح درس معيّن"
                            className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                          />
                          {topicError && (
                            <p className="text-sm text-[#DC2626] mt-1 mb-0">{topicError}</p>
                          )}
                        </div>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleDirectFreeEnrollment}
                        className="btn-jusoor-primary px-5 py-2.5 text-[15px] cursor-pointer"
                      >
                        {submitting ? 'جارٍ التأكيد...' : 'تأكيد التسجيل المجاني الآن'}
                      </button>
                      <Link
                        to={preview.serviceReturnUrl}
                        className="btn-jusoor-outline px-4 py-2.5 text-[15px]"
                      >
                        إلغاء والعودة
                      </Link>
                    </div>
                  </section>
                ) : (
                  <motion.section
                    key="checkout-form"
                    initial={reduced ? false : { opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={JUSOOR_TRANSITION.standard}
                    className="jusoor-card p-4 p-sm-5 space-y-5"
                  >
                    {/* Prominent Demo Simulation Notice */}
                    <div
                      data-testid="checkout-demo-notice"
                      className="p-4 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] flex items-start gap-3"
                    >
                      <i
                        className="bi bi-info-circle-fill text-xl shrink-0 mt-0.5 text-[#D97706]"
                        aria-hidden="true"
                      />
                      <div className="space-y-1 text-sm leading-relaxed">
                        <div className="font-bold text-[15px] text-[#78350F]">
                          دفع تجريبي محاكى (Simulated Payment) — محفظة جسور الافتراضية
                        </div>
                        <p className="m-0">
                          بطاقة الدفع المعروضة هنا للمحاكاة البصرية فقط؛ لا يتم إرسال أو حفظ رقم البطاقة أو رمز الأمان مطلقاً، ويتم الخصم الفعلي من{' '}
                          <strong>رصيد محفظتك الافتراضية</strong> وحفظ المبلغ في الضمان المالي.
                        </p>
                      </div>
                    </div>

                    {/* Live Simulated Bank Card Visual */}
                    <div
                      aria-hidden="true"
                      className="rounded-2xl p-5 sm:p-6 text-white shadow-md relative overflow-hidden"
                      style={{
                        background:
                          'linear-gradient(135deg, #102A43 0%, #1B4965 55%, #0F766E 100%)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-3 mb-6">
                        <div className="flex items-center gap-2.5">
                          <span className="w-10 h-7 rounded-md bg-white/20 border border-white/30 inline-flex items-center justify-center">
                            <i className="bi bi-cpu text-base text-[#99E2D8]" />
                          </span>
                          <span className="text-sm font-semibold text-white/90">
                            بطاقة تجريبية للمحاكاة
                          </span>
                        </div>
                        <span
                          dir="ltr"
                          className="font-mono-num text-sm font-bold tracking-wider px-2.5 py-1 rounded-lg bg-white/15 border border-white/20"
                        >
                          {cardBrandLabel}
                        </span>
                      </div>

                      <div
                        dir="ltr"
                        className="font-mono-num text-xl sm:text-2xl font-bold tracking-[0.16em] mb-6 text-white text-left"
                      >
                        {maskSimulatedCardPreview(cardForm.cardNumber)}
                      </div>

                      <div className="flex items-end justify-between gap-4 text-sm">
                        <div className="min-w-0">
                          <div className="text-white/70">حامل البطاقة</div>
                          <div className="font-semibold text-[15px] truncate mt-0.5">
                            {cardForm.cardHolder.trim() || 'JUSOOR DEMO MEMBER'}
                          </div>
                        </div>
                        <div className="text-left shrink-0" dir="ltr">
                          <div className="text-white/70">VALID THRU</div>
                          <div className="font-mono-num font-bold text-[15px] mt-0.5">
                            {cardForm.expiry || 'MM/YY'}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Simulated Card Input Form */}
                    <form
                      onSubmit={handlePaySubmit}
                      noValidate
                      autoComplete="off"
                      className="space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="jusoor-card-title m-0">بيانات البطاقة التجريبية</h2>
                        <button
                          type="button"
                          onClick={handleFillDemoCard}
                          data-testid="fill-demo-card-btn"
                          className="text-sm font-bold text-[#0F766E] hover:text-[#0B5D56] bg-[#E8F8F5] hover:bg-[#D5F3ED] px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
                        >
                          تعبئة بيانات بطاقة تجريبية
                        </button>
                      </div>

                      {target.type === 'BOOKING' && (
                        <div className="jusoor-subcard p-3.5 space-y-2.5">
                          <div>
                            <label
                              htmlFor="checkout-booking-topic"
                              className="block text-[15px] font-semibold text-[#172B4D] mb-1.5"
                            >
                              موضوع الجلسة الفردية
                            </label>
                            <input
                              id="checkout-booking-topic"
                              type="text"
                              value={bookingTopic}
                              onChange={(e) => {
                                setBookingTopic(e.target.value);
                                setTopicError(null);
                              }}
                              placeholder="مثال: مراجعة مشروع React أو خطة تعلّم"
                              className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                            />
                            {topicError && (
                              <p className="text-sm text-[#DC2626] mt-1 mb-0">{topicError}</p>
                            )}
                          </div>
                          <div>
                            <label
                              htmlFor="checkout-booking-notes"
                              className="block text-sm font-semibold text-[#475569] mb-1"
                            >
                              ملاحظات إضافية (اختياري)
                            </label>
                            <input
                              id="checkout-booking-notes"
                              type="text"
                              value={bookingNotes}
                              onChange={(e) => setBookingNotes(e.target.value)}
                              className="jusoor-input w-full px-3.5 py-2 text-[15px]"
                            />
                          </div>
                        </div>
                      )}

                      <div>
                        <label
                          htmlFor="sim-card-holder"
                          className="block text-[15px] font-semibold text-[#172B4D] mb-1.5"
                        >
                          الاسم على البطاقة
                        </label>
                        <input
                          id="sim-card-holder"
                          name="sim-card-holder"
                          type="text"
                          autoComplete="off"
                          data-lpignore="true"
                          value={cardForm.cardHolder}
                          onChange={(e) => {
                            setCardForm((prev) => ({ ...prev, cardHolder: e.target.value }));
                            setCardErrors((prev) => ({ ...prev, cardHolder: undefined }));
                          }}
                          placeholder="الاسم الكامل لحامل البطاقة"
                          className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                        />
                        {cardErrors.cardHolder && (
                          <p
                            data-testid="card-error-holder"
                            className="text-sm text-[#DC2626] mt-1.5 mb-0 font-medium"
                          >
                            {cardErrors.cardHolder}
                          </p>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="sim-card-number"
                          className="block text-[15px] font-semibold text-[#172B4D] mb-1.5"
                        >
                          رقم البطاقة التجريبية
                        </label>
                        <input
                          id="sim-card-number"
                          name="sim-card-number"
                          type="text"
                          inputMode="numeric"
                          dir="ltr"
                          autoComplete="off"
                          data-lpignore="true"
                          maxLength={19}
                          value={cardForm.cardNumber}
                          onChange={(e) => {
                            const formatted = formatSimulatedCardNumber(e.target.value);
                            setCardForm((prev) => ({ ...prev, cardNumber: formatted }));
                            setCardErrors((prev) => ({ ...prev, cardNumber: undefined }));
                          }}
                          placeholder="4242 4242 4242 4242"
                          className="jusoor-input w-full px-3.5 py-2.5 text-[15px] font-mono-num text-left"
                        />
                        {cardErrors.cardNumber && (
                          <p
                            data-testid="card-error-number"
                            className="text-sm text-[#DC2626] mt-1.5 mb-0 font-medium"
                          >
                            {cardErrors.cardNumber}
                          </p>
                        )}
                      </div>

                      <div className="row g-3">
                        <div className="col-12 col-sm-6">
                          <label
                            htmlFor="sim-card-expiry"
                            className="block text-[15px] font-semibold text-[#172B4D] mb-1.5"
                          >
                            تاريخ الانتهاء (MM/YY)
                          </label>
                          <input
                            id="sim-card-expiry"
                            name="sim-card-expiry"
                            type="text"
                            inputMode="numeric"
                            dir="ltr"
                            autoComplete="off"
                            data-lpignore="true"
                            maxLength={5}
                            value={cardForm.expiry}
                            onChange={(e) => {
                              const formatted = formatSimulatedExpiry(e.target.value);
                              setCardForm((prev) => ({ ...prev, expiry: formatted }));
                              setCardErrors((prev) => ({ ...prev, expiry: undefined }));
                            }}
                            placeholder="12/28"
                            className="jusoor-input w-full px-3.5 py-2.5 text-[15px] font-mono-num text-left"
                          />
                          {cardErrors.expiry && (
                            <p
                              data-testid="card-error-expiry"
                              className="text-sm text-[#DC2626] mt-1.5 mb-0 font-medium"
                            >
                              {cardErrors.expiry}
                            </p>
                          )}
                        </div>
                        <div className="col-12 col-sm-6">
                          <label
                            htmlFor="sim-card-cvv"
                            className="block text-[15px] font-semibold text-[#172B4D] mb-1.5"
                          >
                            رمز الأمان (CVV)
                          </label>
                          <input
                            id="sim-card-cvv"
                            name="sim-card-cvv"
                            type="password"
                            inputMode="numeric"
                            dir="ltr"
                            autoComplete="off"
                            data-lpignore="true"
                            maxLength={4}
                            value={cardForm.cvv}
                            onChange={(e) => {
                              const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                              setCardForm((prev) => ({ ...prev, cvv: digits }));
                              setCardErrors((prev) => ({ ...prev, cvv: undefined }));
                            }}
                            placeholder="123"
                            className="jusoor-input w-full px-3.5 py-2.5 text-[15px] font-mono-num text-left"
                          />
                          {cardErrors.cvv && (
                            <p
                              data-testid="card-error-cvv"
                              className="text-sm text-[#DC2626] mt-1.5 mb-0 font-medium"
                            >
                              {cardErrors.cvv}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="pt-2 space-y-3">
                        <button
                          type="submit"
                          disabled={submitting}
                          data-testid="checkout-pay-now-btn"
                          className="btn-jusoor-primary w-full py-3 px-5 text-[16px] font-bold inline-flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
                        >
                          {submitting ? (
                            <>
                              <span
                                className="spinner-border spinner-border-sm"
                                role="status"
                                aria-hidden="true"
                              />
                              <span>جارٍ تأكيد الدفع وتفعيل الطلب...</span>
                            </>
                          ) : (
                            <>
                              <i className="bi bi-lock-fill" aria-hidden="true" />
                              <span>
                                ادفع الآن ({formatVirtualCredits(preview.totalAmount)})
                              </span>
                            </>
                          )}
                        </button>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[#64748B]">
                          <span className="inline-flex items-center gap-1.5">
                            <i className="bi bi-shield-check text-[#0F766E]" aria-hidden="true" />
                            <span>{VIRTUAL_WALLET_SHORT_DISCLAIMER_AR}</span>
                          </span>
                          <Link
                            to={preview.serviceReturnUrl}
                            className="text-[#247BA0] font-semibold hover:underline"
                          >
                            العودة إلى تفاصيل الخدمة
                          </Link>
                        </div>
                      </div>
                    </form>
                  </motion.section>
                )}
              </AnimatePresence>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
