import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  apiFetch,
  ApiError,
  BOOKING_STATUS_LABELS_AR,
  buildCheckoutPath,
  createIdempotencyKey,
  SERVICE_TYPE_LABELS_AR,
  formatVirtualCredits,
  openBookingConversation,
  VIRTUAL_WALLET_SHORT_DISCLAIMER_AR,
  WALLET_PAYMENT_STATUS_LABELS_AR,
  type WalletDisputeItem,
  type WalletPaymentItem,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { TeacherSessionsBookingSection } from '../components/TeacherSessionsBookingSection';
import { OpenDisputeModal } from '../components/wallet/OpenDisputeModal';
import { PageHeader } from '../components/ui/PageHeader';
import { StateBanner } from '../components/ui/StateBanner';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton';
import {
  MotionModal,
  StaggerGrid,
  StaggerItem,
} from '../components/ui/MotionPrimitives';

interface SlotItem {
  id: number;
  dayOfWeek: string;
  slotDate: string;
  startTime: string;
  endTime: string;
  serviceType: string;
  isBooked: boolean;
}

interface ProviderItem {
  userId: number;
  fullName: string;
  providerType: string;
  headline: string;
  bio: string;
  qualifications: string | null;
  yearsExperience: number;
  hourlyRate: string;
  currency?: string;
  verificationStatus: string;
  ratingAvg: string;
  reviewsCount: number;
  availableSlots: SlotItem[];
  openSessionsCount?: number;
}

interface BookingItem {
  id: number;
  studentUserId: number;
  providerUserId: number;
  studentName: string;
  providerName: string;
  serviceType: string;
  topic: string;
  scheduledStart: string;
  scheduledEnd: string;
  price: string;
  status: string;
  providerMarkedDelivered?: boolean;
  session: { meetingLink: string | null } | null;
  payment?: WalletPaymentItem | null;
  activeDispute?: WalletDisputeItem | null;
}

export function ProvidersAndBookingsPage() {
  const { user, openAuthModal, locale, refreshUser } = useAuth();
  const { showToast } = useToast();
  const isAr = locale === 'ar';
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [providers, setProviders] = useState<ProviderItem[]>([]);
  const [bookings, setBookings] = useState<BookingItem[]>([]);
  const [mySlots, setMySlots] = useState<SlotItem[]>([]);
  const [typeFilter, setTypeFilter] = useState('');
  const [q, setQ] = useState(() => searchParams.get('q') || '');
  const [loading, setLoading] = useState(true);
  const [selectedSlot, setSelectedSlot] = useState<{
    slot: SlotItem;
    provider: ProviderItem;
  } | null>(null);
  const [topic, setTopic] = useState('');
  const [notes, setNotes] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openingBookingConvId, setOpeningBookingConvId] = useState<number | null>(null);
  const [highlightedBookingId, setHighlightedBookingId] = useState<number | null>(null);
  const [disputeTarget, setDisputeTarget] = useState<{
    paymentId: number;
    title: string;
    amount: string;
  } | null>(null);
  const bookingsSectionRef = useRef<HTMLElement | null>(null);
  const sessionsWrapperRef = useRef<HTMLDivElement | null>(null);

  // Add availability slot state (for providers)
  const [slotDate, setSlotDate] = useState('2026-12-02');
  const [startTime, setStartTime] = useState('18:00');
  const [endTime, setEndTime] = useState('19:00');
  const [dayOfWeek, setDayOfWeek] = useState('الأربعاء');
  const [slotServiceType, setSlotServiceType] = useState('MENTORSHIP');

  const isProvider =
    user &&
    user.roles.some((r) => ['TEACHER', 'MENTOR', 'EXPERT', 'ADMIN'].includes(r));

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const pUrl = typeFilter
        ? `/api/providers?type=${typeFilter}`
        : '/api/providers';
      const pRes = await apiFetch<{ providers: ProviderItem[] }>(pUrl);
      setProviders(pRes.providers);

      if (user) {
        const bRes = await apiFetch<{ bookings: BookingItem[] }>('/api/bookings');
        setBookings(bRes.bookings);
        if (isProvider) {
          const sRes = await apiFetch<{ slots: SlotItem[] }>(
            '/api/availability/mine'
          );
          setMySlots(sRes.slots);
        }
      } else {
        setBookings([]);
        setMySlots([]);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [typeFilter, user, isProvider]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (loading) return;
    const focus = searchParams.get('focus');
    const bookingIdParam = Number(searchParams.get('bookingId'));

    if (focus === 'bookings' || (Number.isInteger(bookingIdParam) && bookingIdParam > 0)) {
      if (Number.isInteger(bookingIdParam) && bookingIdParam > 0) {
        setHighlightedBookingId(bookingIdParam);
        const rowEl = document.querySelector(`[data-booking-id="${bookingIdParam}"]`);
        if (rowEl) {
          rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else if (bookingsSectionRef.current) {
          bookingsSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      } else if (bookingsSectionRef.current) {
        bookingsSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      const timer = window.setTimeout(() => setHighlightedBookingId(null), 4500);
      return () => window.clearTimeout(timer);
    }

    if (focus === 'sessions' && sessionsWrapperRef.current) {
      sessionsWrapperRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [loading, bookings.length, searchParams]);

  const handleOpenBookingConversation = async (bookingId: number) => {
    setError(null);
    setOpeningBookingConvId(bookingId);
    try {
      const res = await openBookingConversation(bookingId);
      navigate(`/messages/${res.conversation.id}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر فتح المحادثة المرتبطة بالحجز.'
      );
    } finally {
      setOpeningBookingConvId(null);
    }
  };

  const handleQueryChange = (val: string) => {
    setQ(val);
    const next = new URLSearchParams(searchParams);
    if (val.trim()) {
      next.set('q', val.trim());
    } else {
      next.delete('q');
    }
    setSearchParams(next, { replace: true });
  };

  const filteredProviders = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) return providers;
    return providers.filter((p) =>
      [p.fullName, p.headline, p.bio, p.qualifications || '']
        .join(' ')
        .toLowerCase()
        .includes(query)
    );
  }, [providers, q]);

  const handleBookSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSlot) return;
    if (!user) {
      openAuthModal();
      return;
    }
    const priceNum = Number(selectedSlot.provider.hourlyRate || 0);
    if (priceNum > 0) {
      const targetUrl = buildCheckoutPath({
        type: 'BOOKING',
        availabilityId: selectedSlot.slot.id,
        topic,
        notes,
      });
      setSelectedSlot(null);
      setTopic('');
      setNotes('');
      navigate(targetUrl);
      return;
    }
    setError(null);
    setFeedback(null);
    try {
      await apiFetch('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          availabilityId: selectedSlot.slot.id,
          topic,
          notes,
          idempotencyKey: createIdempotencyKey(`booking-${selectedSlot.slot.id}`),
        }),
      });
      setSelectedSlot(null);
      setTopic('');
      setNotes('');
      const msg =
        'تم إرسال طلب الحجز وخصم التكلفة من محفظتك الافتراضية إلى الضمان بنجاح.';
      setFeedback(msg);
      showToast('success', msg);
      await loadData();
      await refreshUser();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'تعذر إتمام الحجز';
      setError(errMsg);
      showToast('error', errMsg);
    }
  };

  const handleAddSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch('/api/availability', {
        method: 'POST',
        body: JSON.stringify({
          dayOfWeek,
          slotDate,
          startTime,
          endTime,
          serviceType: slotServiceType,
        }),
      });
      const msg = 'تمت إضافة وقت التفرغ الجديد لجدولك.';
      setFeedback(msg);
      showToast('success', msg);
      await loadData();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'تعذر إضافة الموعد';
      setError(errMsg);
      showToast('error', errMsg);
    }
  };

  const handleBookingStatus = async (booking: BookingItem, status: string) => {
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        deliveryMarked?: boolean;
        earningsReleased?: boolean;
        refunded?: boolean;
      }>(`/api/bookings/${booking.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      let msg = 'تم تحديث حالة الحجز.';
      if (res.deliveryMarked) {
        msg =
          'تم تسجيل تقديم الجلسة. بانتظار تأكيد الطالب لتحرير الأرباح فوراً أو سيتم التحرير تلقائياً بعد 7 أيام.';
      } else if (res.earningsReleased) {
        msg = 'تم تأكيد إتمام الجلسة وتحرير الأرباح الافتراضية لمقدّم الخدمة.';
      } else if (res.refunded) {
        msg = 'تم إلغاء الحجز واسترداد المبلغ الافتراضي بالكامل إلى محفظة الطالب.';
      }
      setFeedback(msg);
      showToast('success', msg);
      await loadData();
      await refreshUser();
    } catch (err) {
      if (err instanceof ApiError && err.requiresDispute && booking.payment) {
        setError(err.message);
        setDisputeTarget({
          paymentId: booking.payment.id,
          title: booking.topic,
          amount: booking.payment.amount,
        });
        return;
      }
      const errMsg = err instanceof Error ? err.message : 'تعذر تحديث الحجز';
      setError(errMsg);
      showToast('error', errMsg);
    }
  };

  return (
    <div>
      <PageHeader
        kicker={isAr ? 'دليل المعلّمين والمرشدين' : 'Instructors & Mentors'}
        title={isAr ? 'المعلّمون والمرشدون والخبراء' : 'Teachers, Mentors & Experts'}
        subtitle={
          isAr
            ? 'احجز درساً خصوصياً، جلسة إرشاد عملي، أو استشارة متخصصة حسب الأوقات المتاحة فعلياً.'
            : 'Book 1:1 tutoring, practical mentorship, or specialist consultations based on real availability.'
        }
        actions={
          <div className="jusoor-tabs inline-flex flex-wrap items-center gap-1">
            {[
              { code: '', label: isAr ? 'الكل' : 'All' },
              { code: 'TEACHER', label: isAr ? 'معلّمون' : 'Teachers' },
              { code: 'MENTOR', label: isAr ? 'مرشدون' : 'Mentors' },
              { code: 'EXPERT', label: isAr ? 'خبراء' : 'Experts' },
            ].map((item) => (
              <button
                key={item.code}
                type="button"
                onClick={() => setTypeFilter(item.code)}
                className={`jusoor-tab-btn px-3.5 py-2 text-[15px] whitespace-nowrap cursor-pointer ${
                  typeFilter === item.code ? 'is-active' : ''
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        }
      />

      <div className="container-xxl px-3 px-sm-4 py-4 py-md-5 space-y-6">
        {feedback && (
          <StateBanner
            variant="success"
            message={feedback}
            onDismiss={() => setFeedback(null)}
          />
        )}
        {error && (
          <StateBanner
            variant="error"
            message={error}
            onDismiss={() => setError(null)}
          />
        )}

        {/* Search Filter */}
        <div className="jusoor-card p-4 p-sm-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <i
              className="bi bi-search text-[#64748B] text-[15px] absolute start-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={q}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder={
                isAr
                  ? 'ابحث بالاسم أو المادة أو التخصص...'
                  : 'Search by name, subject, or specialization...'
              }
              aria-label={isAr ? 'ابحث في المعلّمين' : 'Search providers'}
              className="jusoor-input w-full ps-10 pe-3.5 py-2.5 text-[15px]"
            />
          </div>
          <div className="text-sm font-medium text-[#64748B] font-mono-num">
            {filteredProviders.length} {isAr ? 'مقدّم خدمة' : 'providers'}
          </div>
        </div>

        {/* Providers Grid */}
        {loading ? (
          <LoadingSkeleton variant="cards" count={6} />
        ) : filteredProviders.length === 0 ? (
          <EmptyState
            icon="bi-people"
            title={isAr ? 'لا توجد نتائج مطابقة' : 'No matching providers'}
            description={
              isAr
                ? 'جرّب تغيير البحث أو عرض جميع التخصصات.'
                : 'Try adjusting your search or filter.'
            }
            action={
              (q || typeFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    handleQueryChange('');
                    setTypeFilter('');
                  }}
                  className="btn-jusoor-outline px-4 py-2.5 text-[15px] cursor-pointer"
                >
                  {isAr ? 'عرض جميع المعلّمين' : 'Show All Providers'}
                </button>
              )
            }
          />
        ) : (
          <StaggerGrid className="row g-3 g-md-4">
            {filteredProviders.map((p) => (
              <StaggerItem key={p.userId} className="col-12 col-md-6 col-lg-4">
                <div className="jusoor-card jusoor-card-interactive p-4 sm:p-5 h-full flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-sm text-[#64748B]">
                      <span className="inline-flex items-center gap-1.5">
                        <span>
                          {p.providerType === 'TEACHER'
                            ? 'معلّم'
                            : p.providerType === 'MENTOR'
                            ? 'مرشد مهني'
                            : 'خبير ومستشار'}
                        </span>
                        {p.verificationStatus === 'VERIFIED' && (
                          <span className="text-[#0F766E] font-semibold inline-flex items-center gap-1">
                            · <i className="bi bi-patch-check-fill text-[#20B8A6]" aria-hidden="true" /> موثّق
                          </span>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[#B45309] font-mono-num font-semibold">
                        <i className="bi bi-star-fill text-[#F59E0B]" aria-hidden="true" />
                        {p.ratingAvg} ({p.reviewsCount})
                      </span>
                    </div>

                    <h2 className="jusoor-card-title m-0">
                      <Link
                        to={`/instructors/${p.userId}`}
                        className="text-[#102A43] hover:text-[#247BA0]"
                      >
                        {p.fullName}
                      </Link>
                    </h2>

                    <div className="text-sm font-semibold text-[#0F766E]">
                      {p.headline}
                    </div>
                    <p className="text-[15px] text-[#64748B] leading-relaxed line-clamp-3 m-0">
                      {p.bio}
                    </p>
                    <div>
                      <Link
                        to={`/instructors/${p.userId}`}
                        className="text-sm font-semibold text-[#247BA0] hover:underline"
                      >
                        {isAr ? 'عرض الملف والدورات' : 'View Profile & Courses'}
                      </Link>
                    </div>
                  </div>

                  <div className="space-y-3 pt-3 border-t border-[#EDF2F7]">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-[#64748B] tabular-nums">
                        خبرة {p.yearsExperience} سنوات
                      </span>
                      <span className="font-mono-num font-bold text-[#102A43] text-[15px]">
                        {Number(p.hourlyRate) <= 0
                          ? isAr
                            ? 'مجانية'
                            : 'Free'
                          : `${formatVirtualCredits(p.hourlyRate, isAr ? 'ar' : 'en')} / ${
                              isAr ? 'ساعة' : 'hr'
                            }`}
                      </span>
                    </div>

                    {p.availableSlots.length > 0 ? (
                      <div className="space-y-2">
                        <div className="text-sm font-semibold text-[#172B4D]">
                          المواعيد المتاحة للحجز:
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {p.availableSlots.slice(0, 3).map((slot) => (
                            <button
                              key={slot.id}
                              type="button"
                              onClick={() => {
                                if (!user) {
                                  openAuthModal();
                                  return;
                                }
                                setSelectedSlot({ slot, provider: p });
                              }}
                              className="btn-jusoor-outline px-3 py-1.5 text-sm font-mono-num cursor-pointer"
                            >
                              {slot.slotDate} · {slot.startTime}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (p.openSessionsCount ?? 0) > 0 ? (
                      <div className="text-sm flex items-center justify-between gap-2 bg-[#E8F8F5] border border-[#99E2D8] rounded-xl px-3.5 py-2.5">
                        <span className="font-semibold text-[#0B4F4A] tabular-nums">
                          متاح {p.openSessionsCount} جلسة للحجز
                        </span>
                        <Link
                          to={`/instructors/${p.userId}`}
                          className="font-bold text-[#0F766E] hover:underline whitespace-nowrap"
                        >
                          عرض الجلسات
                        </Link>
                      </div>
                    ) : (
                      <div className="text-sm text-[#64748B]">
                        لا توجد مواعيد شاغرة حالياً
                      </div>
                    )}
                  </div>
                </div>
              </StaggerItem>
            ))}
          </StaggerGrid>
        )}

        {/* Individual & Group Lesson Sessions Marketplace */}
        <div ref={sessionsWrapperRef}>
          <TeacherSessionsBookingSection onBookingUpdated={loadData} />
        </div>

        {/* Provider Availability Manager */}
        {isProvider && (
          <section className="jusoor-card p-4 p-sm-5 space-y-4">
            <h2 className="jusoor-section-title flex items-center gap-2 m-0">
              <i className="bi bi-clock text-[#247BA0]" aria-hidden="true" />
              <span>إدارة أوقات التفرغ الخاصة بك</span>
            </h2>
            <form onSubmit={handleAddSlot} className="row g-3 align-items-end">
              <div className="col-6 col-sm-4 col-lg-2">
                <label className="block text-sm font-semibold text-[#172B4D] mb-1.5">
                  اليوم
                </label>
                <input
                  type="text"
                  required
                  value={dayOfWeek}
                  onChange={(e) => setDayOfWeek(e.target.value)}
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <div className="col-6 col-sm-4 col-lg-2">
                <label className="block text-sm font-semibold text-[#172B4D] mb-1.5">
                  التاريخ
                </label>
                <input
                  type="date"
                  required
                  value={slotDate}
                  onChange={(e) => setSlotDate(e.target.value)}
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px] font-mono-num"
                />
              </div>
              <div className="col-6 col-sm-4 col-lg-2">
                <label className="block text-sm font-semibold text-[#172B4D] mb-1.5">
                  من
                </label>
                <input
                  type="time"
                  required
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px] font-mono-num"
                />
              </div>
              <div className="col-6 col-sm-4 col-lg-2">
                <label className="block text-sm font-semibold text-[#172B4D] mb-1.5">
                  إلى
                </label>
                <input
                  type="time"
                  required
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px] font-mono-num"
                />
              </div>
              <div className="col-6 col-sm-4 col-lg-2">
                <label className="block text-sm font-semibold text-[#172B4D] mb-1.5">
                  نوع الجلسة
                </label>
                <select
                  value={slotServiceType}
                  onChange={(e) => setSlotServiceType(e.target.value)}
                  className="jusoor-select w-full px-3.5 py-2.5 text-[15px]"
                >
                  <option value="PRIVATE_LESSON">درس خصوصي</option>
                  <option value="MENTORSHIP">إرشاد مهني</option>
                  <option value="CONSULTATION">استشارة</option>
                </select>
              </div>
              <div className="col-6 col-sm-4 col-lg-2">
                <button
                  type="submit"
                  className="btn-jusoor-navy w-full py-2.5 px-3.5 text-[15px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <i className="bi bi-plus-lg" aria-hidden="true" />
                  <span>إضافة موعد</span>
                </button>
              </div>
            </form>

            {mySlots.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-2">
                {mySlots.map((s) => (
                  <div
                    key={s.id}
                    className={`px-3.5 py-2 rounded-lg border text-sm font-mono-num ${
                      s.isBooked
                        ? 'bg-[#EEF4FA] border-[#DCE5F0] text-[#64748B]'
                        : 'bg-[#E8F8F5] border-[#99E2D8] text-[#0B4F4A]'
                    }`}
                  >
                    {s.slotDate} {s.startTime} ({s.isBooked ? 'محجوز' : 'متاح'})
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* User's Bookings */}
        {user && (
          <section
            ref={bookingsSectionRef}
            className="jusoor-card p-4 p-sm-5 space-y-4"
          >
            <h2 className="jusoor-section-title flex items-center gap-2 m-0">
              <i className="bi bi-calendar-check text-[#247BA0]" aria-hidden="true" />
              <span>حجوزاتي وجلساتي ({bookings.length})</span>
            </h2>
            {bookings.length === 0 ? (
              <p className="text-[15px] text-[#64748B] m-0">لا توجد حجوزات حالياً.</p>
            ) : (
              <div className="divide-y divide-[#EDF2F7]">
                {bookings.map((b) => {
                  const isBookingProvider = b.providerUserId === user.id;
                  const isHighlighted = highlightedBookingId === b.id;
                  return (
                    <div
                      key={b.id}
                      data-booking-id={b.id}
                      className={`py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl transition-all ${
                        isHighlighted
                          ? 'bg-[#F0FDFA] ring-2 ring-[#20B8A6] px-3.5'
                          : ''
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-sm text-[#64748B]">
                          <span>
                            {SERVICE_TYPE_LABELS_AR[b.serviceType] || b.serviceType}
                          </span>
                          <span>·</span>
                          <span className="font-bold text-[#0F766E]">
                            {BOOKING_STATUS_LABELS_AR[b.status] || b.status}
                          </span>
                          {b.payment && (
                            <>
                              <span>·</span>
                              <span
                                className={`px-2.5 py-0.5 rounded font-bold text-sm ${
                                  b.payment.status === 'RELEASED'
                                    ? 'bg-[#E8F8F5] text-[#0F766E]'
                                    : b.payment.status === 'FROZEN'
                                    ? 'bg-[#FEF2F2] text-[#991B1B]'
                                    : b.payment.status === 'REFUNDED'
                                    ? 'bg-[#EEF4FA] text-[#247BA0]'
                                    : 'bg-[#FFFBEB] text-[#B45309]'
                                }`}
                              >
                                {WALLET_PAYMENT_STATUS_LABELS_AR[b.payment.status] ||
                                  b.payment.status}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="font-bold text-base text-[#102A43]">
                          {b.topic}
                        </div>
                        <div className="text-sm text-[#64748B]">
                          الطالب: {b.studentName} · مقدّم الخدمة: {b.providerName} ·{' '}
                          <span className="font-mono-num">{b.scheduledStart}</span> ·{' '}
                          <span className="font-mono-num font-bold text-[#102A43]">
                            {formatVirtualCredits(b.price)}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={openingBookingConvId === b.id}
                          onClick={() => void handleOpenBookingConversation(b.id)}
                          data-testid={`booking-chat-btn-${b.id}`}
                          className="btn-jusoor-outline px-3.5 py-2 text-[15px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <i className="bi bi-chat-dots-fill text-[#0F766E]" aria-hidden="true" />
                          <span>
                            {openingBookingConvId === b.id
                              ? 'جارٍ الفتح...'
                              : 'فتح المحادثة'}
                          </span>
                        </button>
                        {isBookingProvider && b.status === 'PENDING' && (
                          <button
                            type="button"
                            onClick={() => handleBookingStatus(b, 'CONFIRMED')}
                            className="btn-jusoor-primary px-3.5 py-2 text-[15px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <i className="bi bi-check-lg" aria-hidden="true" />
                            <span>تأكيد</span>
                          </button>
                        )}
                        {isBookingProvider &&
                          b.status === 'CONFIRMED' &&
                          !b.providerMarkedDelivered && (
                            <button
                              type="button"
                              onClick={() => handleBookingStatus(b, 'COMPLETED')}
                              className="btn-jusoor-navy px-3.5 py-2 text-[15px] cursor-pointer"
                            >
                              تأكيد تقديم الجلسة
                            </button>
                          )}
                        {!isBookingProvider &&
                          b.payment?.status === 'HELD' &&
                          (b.status === 'CONFIRMED' || b.status === 'COMPLETED') && (
                            <button
                              type="button"
                              onClick={() => handleBookingStatus(b, 'COMPLETED')}
                              data-testid={`booking-confirm-completion-${b.id}`}
                              className="btn-jusoor-navy px-3.5 py-2 text-[15px] cursor-pointer"
                            >
                              تأكيد إتمام الجلسة وتحرير الأرباح
                            </button>
                          )}
                        {b.payment?.status === 'HELD' && !b.activeDispute && (
                          <button
                            type="button"
                            onClick={() =>
                              setDisputeTarget({
                                paymentId: b.payment!.id,
                                title: b.topic,
                                amount: b.payment!.amount,
                              })
                            }
                            data-testid={`booking-open-dispute-${b.id}`}
                            className="px-3.5 py-2 border border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7] text-[15px] font-semibold rounded-[0.625rem] cursor-pointer"
                          >
                            فتح نزاع
                          </button>
                        )}
                        {(b.status === 'PENDING' || b.status === 'CONFIRMED') && (
                          <button
                            type="button"
                            onClick={() => handleBookingStatus(b, 'CANCELLED')}
                            className="btn-jusoor-outline px-3.5 py-2 text-[15px] cursor-pointer"
                          >
                            إلغاء واسترداد
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Booking Modal */}
      <MotionModal
        open={Boolean(selectedSlot)}
        onClose={() => setSelectedSlot(null)}
        labelledBy="booking-modal-title"
        maxWidthClass="max-w-md"
      >
        {selectedSlot && (
          <div className="space-y-4">
            <h3
              id="booking-modal-title"
              className="jusoor-card-title m-0"
            >
              تأكيد حجز جلسة مع {selectedSlot.provider.fullName}
            </h3>
            <div className="jusoor-surface-soft p-3.5 text-sm text-[#64748B] space-y-1.5">
              <div>
                النوع:{' '}
                {SERVICE_TYPE_LABELS_AR[selectedSlot.slot.serviceType] ||
                  selectedSlot.slot.serviceType}
              </div>
              <div className="font-mono-num">
                الموعد: {selectedSlot.slot.dayOfWeek} {selectedSlot.slot.slotDate}{' '}
                ({selectedSlot.slot.startTime} - {selectedSlot.slot.endTime})
              </div>
              <div className="font-mono-num font-bold text-[#102A43] text-[15px]">
                التكلفة:{' '}
                {formatVirtualCredits(
                  selectedSlot.provider.hourlyRate,
                  isAr ? 'ar' : 'en'
                )}
              </div>
              {user?.wallet && (
                <div className="text-[#0F766E] font-semibold">
                  رصيدك المتاح: {formatVirtualCredits(user.wallet.availableBalance)}
                </div>
              )}
              <div className="text-[#B45309]">{VIRTUAL_WALLET_SHORT_DISCLAIMER_AR}</div>
            </div>

            <form onSubmit={handleBookSlot} className="space-y-3.5">
              <div>
                <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                  موضوع الجلسة
                </label>
                <input
                  type="text"
                  required
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="مثال: مراجعة مشروع React أو خطة تعلّم"
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <div>
                <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                  ملاحظات إضافية
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="jusoor-textarea w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="submit"
                  className="btn-jusoor-primary flex-1 py-2.5 text-[15px] cursor-pointer"
                >
                  {Number(selectedSlot.provider.hourlyRate || 0) > 0
                    ? 'الانتقال للدفع وتأكيد الحجز'
                    : 'تأكيد الحجز المجاني'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedSlot(null)}
                  className="btn-jusoor-outline px-4 py-2.5 text-[15px] cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        )}
      </MotionModal>

      <OpenDisputeModal
        open={Boolean(disputeTarget)}
        paymentId={disputeTarget?.paymentId}
        serviceTitle={disputeTarget?.title}
        amount={disputeTarget?.amount}
        onClose={() => setDisputeTarget(null)}
        onDisputeOpened={async (msg) => {
          setFeedback(msg);
          await loadData();
          await refreshUser();
        }}
      />
    </div>
  );
}
