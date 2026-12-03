import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  adjustAdminUserWallet,
  apiFetch,
  DISPUTE_STATUS_LABELS_AR,
  executeAdminWelcomeBackfill,
  fetchAdminDisputes,
  fetchAdminUserWallet,
  fetchAdminWalletOverview,
  fetchAdminWalletTransactions,
  formatVirtualCredits,
  previewAdminWelcomeBackfill,
  resolveAdminDispute,
  triggerAdminEscrowReleaseCheck,
  VIRTUAL_WALLET_BADGE_AR,
  VIRTUAL_WALLET_DISCLAIMER_AR,
  WALLET_SERVICE_TYPE_LABELS_AR,
  WALLET_TX_TYPE_LABELS_AR,
  type AdminWalletOverviewResponse,
  type WalletDisputeItem,
  type WalletOverviewResponse,
  type WalletTransactionItem,
  type WelcomeBackfillPreviewResponse,
} from '../../lib/api';
import { useToast } from '../../context/ToastContext';
import { StatCard } from '../ui/StatCard';
import { StateBanner } from '../ui/StateBanner';
import { EmptyState } from '../ui/EmptyState';
import {
  JUSOOR_TRANSITION,
  StaggerGrid,
  StaggerItem,
} from '../ui/MotionPrimitives';

interface AdminFinanceManagerProps {
  onChanged?: () => void | Promise<void>;
}

export function AdminFinanceManager({ onChanged }: AdminFinanceManagerProps) {
  const { showToast } = useToast();
  const reducedMotion = useReducedMotion();
  const [overview, setOverview] = useState<AdminWalletOverviewResponse | null>(null);
  const [disputes, setDisputes] = useState<Array<WalletDisputeItem & { recordOrigin?: string }>>([]);
  const [transactions, setTransactions] = useState<
    Array<WalletTransactionItem & { recordOrigin?: string }>
  >([]);
  const [backfillPreview, setBackfillPreview] =
    useState<WelcomeBackfillPreviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Settings form state
  const [commissionRateInput, setCommissionRateInput] = useState('20');
  const [welcomeBonusInput, setWelcomeBonusInput] = useState('10000');
  const [welcomeEnabledInput, setWelcomeEnabledInput] = useState(true);
  const [escrowDaysInput, setEscrowDaysInput] = useState('7');
  const [savingSettings, setSavingSettings] = useState(false);
  const [runningEscrowCheck, setRunningEscrowCheck] = useState(false);

  // Backfill state
  const [includeDemoBackfill, setIncludeDemoBackfill] = useState(false);
  const [runningBackfill, setRunningBackfill] = useState(false);

  // Disputes state
  const [disputeStatusFilter, setDisputeStatusFilter] = useState('');
  const [resolvingDisputeId, setResolvingDisputeId] = useState<number | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState<Record<number, string>>({});

  // Transactions filter
  const [txTypeFilter, setTxTypeFilter] = useState('');
  const [txSearch, setTxSearch] = useState('');

  // User wallet inspector & manual adjustment
  const [inspectUserId, setInspectUserId] = useState('');
  const [inspectedWallet, setInspectedWallet] = useState<
    | (WalletOverviewResponse & {
        user: {
          id: number;
          fullName: string;
          email: string;
          accountStatus: string;
        };
      })
    | null
  >(null);
  const [adjustDirection, setAdjustDirection] = useState<'CREDIT' | 'DEBIT'>('CREDIT');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [submittingAdjust, setSubmittingAdjust] = useState(false);

  const loadFinanceData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, dispRes, txRes] = await Promise.all([
        fetchAdminWalletOverview(),
        fetchAdminDisputes(disputeStatusFilter || undefined),
        fetchAdminWalletTransactions({
          type: txTypeFilter || undefined,
          q: txSearch.trim() || undefined,
        }),
      ]);
      setOverview(ov);
      setCommissionRateInput(String(ov.config.commissionRatePercent));
      setWelcomeBonusInput(String(ov.config.welcomeBonusAmount));
      setWelcomeEnabledInput(ov.config.welcomeBonusEnabled);
      setEscrowDaysInput(String(ov.config.escrowReleaseDays));
      setDisputes(dispRes.disputes);
      setTransactions(txRes.transactions);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر تحميل وحدة الإدارة المالية للمحافظ.'
      );
    } finally {
      setLoading(false);
    }
  }, [disputeStatusFilter, txTypeFilter, txSearch]);

  useEffect(() => {
    void loadFinanceData();
  }, [loadFinanceData]);

  const handleSaveFinanceSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setError(null);
    setFeedback(null);
    try {
      await Promise.all([
        apiFetch('/api/admin/settings', {
          method: 'PUT',
          body: JSON.stringify({
            key: 'commission_rate_percent',
            value: commissionRateInput,
          }),
        }),
        apiFetch('/api/admin/settings', {
          method: 'PUT',
          body: JSON.stringify({
            key: 'welcome_bonus_amount',
            value: welcomeBonusInput,
          }),
        }),
        apiFetch('/api/admin/settings', {
          method: 'PUT',
          body: JSON.stringify({
            key: 'welcome_bonus_enabled',
            value: welcomeEnabledInput ? 'true' : 'false',
          }),
        }),
        apiFetch('/api/admin/settings', {
          method: 'PUT',
          body: JSON.stringify({
            key: 'escrow_release_days',
            value: escrowDaysInput,
          }),
        }),
      ]);
      const msg = 'تم حفظ إعدادات المحفظة الافتراضية ونسبة العمولة بنجاح.';
      setFeedback(msg);
      showToast('success', msg);
      await loadFinanceData();
      await onChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر حفظ الإعدادات المالية.';
      setError(msg);
      showToast('error', msg);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRunEscrowReleases = async () => {
    setRunningEscrowCheck(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await triggerAdminEscrowReleaseCheck();
      const msg = `تم فحص ${res.checkedCount} معاملة ضمان وتحرير ${res.releasedCount} معاملة مكتملة المهلة.`;
      setFeedback(msg);
      showToast('success', msg);
      await loadFinanceData();
      await onChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تشغيل فحص التحرير التلقائي.';
      setError(msg);
      showToast('error', msg);
    } finally {
      setRunningEscrowCheck(false);
    }
  };

  const handlePreviewBackfill = async () => {
    setError(null);
    setFeedback(null);
    try {
      const preview = await previewAdminWelcomeBackfill();
      setBackfillPreview(preview);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر معاينة الحسابات المؤهلة.';
      setError(msg);
      showToast('error', msg);
    }
  };

  const handleExecuteBackfill = async () => {
    setRunningBackfill(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await executeAdminWelcomeBackfill({
        includeDemo: includeDemoBackfill,
        includeQa: false,
      });
      const msg = `تم تنفيذ المنح الترحيبي لعدد ${res.grantedCount} حساباً بإجمالي ${formatVirtualCredits(
        res.totalCreditedAmount
      )} (تخطي ${res.skippedCount}).`;
      setFeedback(msg);
      showToast('success', msg);
      const preview = await previewAdminWelcomeBackfill();
      setBackfillPreview(preview);
      await loadFinanceData();
      await onChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تنفيذ المنح الترحيبي للحسابات.';
      setError(msg);
      showToast('error', msg);
    } finally {
      setRunningBackfill(false);
    }
  };

  const handleResolveDispute = async (
    disputeId: number,
    decision: 'RELEASE_TO_PROVIDER' | 'REFUND_BUYER'
  ) => {
    const note = (resolutionNotes[disputeId] || '').trim();
    if (note.length < 5) {
      const msg = 'يجب إدخال ملاحظة وتبرير إداري واضح (5 أحرف على الأقل) لحسم النزاع.';
      setError(msg);
      showToast('warning', msg);
      return;
    }
    setResolvingDisputeId(disputeId);
    setError(null);
    setFeedback(null);
    try {
      const res = await resolveAdminDispute(disputeId, {
        decision,
        resolutionNote: note,
      });
      setFeedback(res.message);
      showToast('success', res.message);
      await loadFinanceData();
      await onChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر حسم النزاع المالي.';
      setError(msg);
      showToast('error', msg);
    } finally {
      setResolvingDisputeId(null);
    }
  };

  const handleInspectUserWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = Number(inspectUserId);
    if (!Number.isInteger(uid) || uid <= 0) {
      setError('أدخل رقم معرّف مستخدم صحيح (User ID).');
      return;
    }
    setError(null);
    try {
      const res = await fetchAdminUserWallet(uid);
      setInspectedWallet(res);
    } catch (err) {
      setInspectedWallet(null);
      const msg = err instanceof Error ? err.message : 'تعذر جلب محفظة المستخدم.';
      setError(msg);
      showToast('error', msg);
    }
  };

  const handleManualAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectedWallet) return;
    const amt = Number(adjustAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('أدخل مبلغ تسوية موجباً أكبر من صفر.');
      return;
    }
    if (adjustReason.trim().length < 4) {
      setError('يجب كتابة سبب واضح للتسوية الإدارية (4 أحرف على الأقل).');
      return;
    }
    setSubmittingAdjust(true);
    setError(null);
    setFeedback(null);
    try {
      await adjustAdminUserWallet({
        targetUserId: inspectedWallet.user.id,
        direction: adjustDirection,
        amount: amt,
        reason: adjustReason.trim(),
      });
      setAdjustAmount('');
      setAdjustReason('');
      const msg = `تم تنفيذ ${adjustDirection === 'CREDIT' ? 'إضافة' : 'خصم'} ${formatVirtualCredits(
        amt
      )} على محفظة ${inspectedWallet.user.fullName}.`;
      setFeedback(msg);
      showToast('success', msg);
      const updated = await fetchAdminUserWallet(inspectedWallet.user.id);
      setInspectedWallet(updated);
      await loadFinanceData();
      await onChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تنفيذ التسوية المالية.';
      setError(msg);
      showToast('error', msg);
    } finally {
      setSubmittingAdjust(false);
    }
  };

  return (
    <section className="space-y-5" data-testid="admin-finance-manager">
      {/* Simulation Banner */}
      <div className="jusoor-card p-4 sm:p-5 bg-gradient-to-l from-[#FFFBEB] via-[#FEF9E7] to-white border border-[#FCD34D] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1.5">
          <span className="px-2.5 py-0.5 rounded bg-[#FDE68A] text-[#92400E] text-sm font-bold">
            {VIRTUAL_WALLET_BADGE_AR} — وحدة الإدارة المالية الافتراضية
          </span>
          <p className="text-[15px] font-semibold text-[#78350F] m-0 leading-relaxed">
            {overview?.disclaimer || VIRTUAL_WALLET_DISCLAIMER_AR}
          </p>
        </div>
        <button
          type="button"
          disabled={runningEscrowCheck}
          onClick={() => void handleRunEscrowReleases()}
          data-testid="admin-run-escrow-release-btn"
          className="btn-jusoor-navy px-4 py-2 text-[15px] inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60"
        >
          <i className="bi bi-clock-history" aria-hidden="true" />
          <span>
            {runningEscrowCheck
              ? 'جارٍ المعالجة...'
              : 'تشغيل فحص تحرير الضمان التلقائي'}
          </span>
        </button>
      </div>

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

      {/* Virtual Economy KPIs */}
      {overview && (
        <StaggerGrid className="row g-3">
          <StaggerItem className="col-6 col-md-4 col-xl-3">
            <StatCard
              label="تداول المحافظ الافتراضي"
              value={formatVirtualCredits(overview.summary.totalVirtualPurchaseVolume)}
              icon="bi-graph-up"
              accent="navy"
            />
          </StaggerItem>
          <StaggerItem className="col-6 col-md-4 col-xl-3">
            <StatCard
              label="عمولة المنصة الافتراضية"
              value={formatVirtualCredits(overview.summary.totalVirtualCommission)}
              icon="bi-percent"
              accent="teal"
            />
          </StaggerItem>
          <StaggerItem className="col-6 col-md-4 col-xl-3">
            <StatCard
              label="الأرصدة المتاحة بالمنصة"
              value={formatVirtualCredits(overview.summary.totalAvailableBalances)}
              icon="bi-wallet2"
              accent="blue"
            />
          </StaggerItem>
          <StaggerItem className="col-6 col-md-4 col-xl-3">
            <StatCard
              label="المعلّق بالضمان / المجمّد"
              value={`${formatVirtualCredits(overview.summary.totalHeldEarnings)} | ${formatVirtualCredits(overview.summary.totalFrozenEarnings)}`}
              icon="bi-shield-lock"
              accent="amber"
            />
          </StaggerItem>
          <StaggerItem className="col-6 col-md-4 col-xl-3">
            <StatCard
              label="الأرباح المحرّرة"
              value={formatVirtualCredits(overview.summary.totalReleasedEarnings)}
              icon="bi-check2-all"
              accent="teal"
            />
          </StaggerItem>
          <StaggerItem className="col-6 col-md-4 col-xl-3">
            <StatCard
              label="إجمالي المستردات"
              value={formatVirtualCredits(overview.summary.totalRefundedVolume)}
              icon="bi-arrow-return-left"
              accent="blue"
            />
          </StaggerItem>
          <StaggerItem className="col-6 col-md-4 col-xl-3">
            <StatCard
              label={`منح الترحيب (${overview.summary.welcomeGrantsCount})`}
              value={formatVirtualCredits(overview.summary.totalWelcomeCreditsGranted)}
              icon="bi-gift"
              accent="navy"
            />
          </StaggerItem>
          <StaggerItem className="col-6 col-md-4 col-xl-3">
            <StatCard
              label="النزاعات المفتوحة"
              value={overview.summary.openDisputesCount}
              icon="bi-exclamation-triangle"
              accent="amber"
            />
          </StaggerItem>
        </StaggerGrid>
      )}

      {/* Settings & Historical Welcome Backfill */}
      <div className="row g-4">
        <div className="col-12 col-lg-6">
          <form
            onSubmit={handleSaveFinanceSettings}
            className="jusoor-card p-4 p-sm-5 space-y-3.5 h-full"
            data-testid="admin-wallet-settings-form"
          >
            <h3 className="jusoor-card-title text-[#102A43] m-0">
              إعدادات العمولة والرصيد الترحيبي والضمان
            </h3>
            <div className="row g-3 text-sm">
              <div className="col-6">
                <label className="block font-semibold text-[#172B4D] mb-1.5">
                  نسبة عمولة المنصة (%)
                </label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={commissionRateInput}
                  onChange={(e) => setCommissionRateInput(e.target.value)}
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px] font-mono-num"
                />
              </div>
              <div className="col-6">
                <label className="block font-semibold text-[#172B4D] mb-1.5">
                  الرصيد الترحيبي (ج.م افتراضي)
                </label>
                <input
                  type="number"
                  min="0"
                  max="1000000"
                  value={welcomeBonusInput}
                  onChange={(e) => setWelcomeBonusInput(e.target.value)}
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px] font-mono-num"
                />
              </div>
              <div className="col-6">
                <label className="block font-semibold text-[#172B4D] mb-1.5">
                  مهلة التحرير التلقائي (أيام)
                </label>
                <input
                  type="number"
                  min="1"
                  max="90"
                  value={escrowDaysInput}
                  onChange={(e) => setEscrowDaysInput(e.target.value)}
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px] font-mono-num"
                />
              </div>
              <div className="col-6 flex items-end pb-2">
                <label className="inline-flex items-center gap-2 font-semibold text-[#172B4D] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={welcomeEnabledInput}
                    onChange={(e) => setWelcomeEnabledInput(e.target.checked)}
                  />
                  <span>تفعيل الرصيد الترحيبي للجدد</span>
                </label>
              </div>
            </div>
            <p className="text-sm text-[#64748B] m-0 leading-relaxed">
              أي تعديل على نسبة العمولة يسري على المعاملات الجديدة فقط، مع الحفاظ التام على عمولات السجلات السابقة.
            </p>
            <button
              type="submit"
              disabled={savingSettings}
              className="btn-jusoor-primary px-4 py-2 text-[15px] cursor-pointer"
            >
              {savingSettings ? 'جارٍ الحفظ...' : 'حفظ الإعدادات المالية'}
            </button>
          </form>
        </div>

        <div className="col-12 col-lg-6">
          <div
            className="jusoor-card p-4 p-sm-5 space-y-3.5 h-full"
            data-testid="admin-welcome-backfill-card"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="jusoor-card-title text-[#102A43] m-0">
                منح الرصيد الترحيبي للحسابات القديمة
              </h3>
              <button
                type="button"
                onClick={() => void handlePreviewBackfill()}
                data-testid="admin-preview-backfill-btn"
                className="btn-jusoor-outline px-3.5 py-2 text-[15px] cursor-pointer"
              >
                معاينة الحسابات المؤهلة
              </button>
            </div>
            <p className="text-sm text-[#64748B] m-0 leading-relaxed">
              لا يتم منح الحسابات التاريخية القديمة رصيداً ترحيبياً تلقائياً؛ يمكن معاينة الحسابات غير الحاصلة على المنحة ثم اعتماد المنح بشكل موثّق ولمرة واحدة فقط.
            </p>

            {backfillPreview ? (
              <div className="jusoor-subcard p-4 space-y-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    إجمالي المستخدمين:{' '}
                    <strong className="font-mono-num">
                      {backfillPreview.totalExistingUsers}
                    </strong>
                  </span>
                  <span>
                    حصلوا مسبقاً:{' '}
                    <strong className="font-mono-num text-[#0F766E]">
                      {backfillPreview.alreadyGrantedCount}
                    </strong>
                  </span>
                  <span>
                    مؤهلون للمنح:{' '}
                    <strong className="font-mono-num text-[#B45309]">
                      {backfillPreview.eligibleCount}
                    </strong>{' '}
                    (حقيقي: {backfillPreview.eligibleRealCount} · تجريبي:{' '}
                    {backfillPreview.eligibleDemoCount})
                  </span>
                </div>

                <label className="inline-flex items-center gap-2 text-[#172B4D] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeDemoBackfill}
                    onChange={(e) => setIncludeDemoBackfill(e.target.checked)}
                  />
                  <span>تضمين الحسابات التجريبية (Demo) ضمن الدفعة</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      runningBackfill ||
                      !backfillPreview.welcomeBonusEnabled ||
                      backfillPreview.eligibleCount === 0
                    }
                    onClick={() => void handleExecuteBackfill()}
                    data-testid="admin-execute-backfill-btn"
                    className="btn-jusoor-primary px-4 py-2 text-[15px] cursor-pointer disabled:opacity-50"
                  >
                    {runningBackfill
                      ? 'جارٍ التنفيذ...'
                      : `اعتماد منح ${formatVirtualCredits(
                          backfillPreview.welcomeBonusAmount
                        )} للمؤهلين`}
                  </button>
                </div>
              </div>
            ) : (
              <div className="text-sm text-[#64748B] pt-2">
                اضغط "معاينة الحسابات المؤهلة" لعرض عدد الحسابات القديمة التي لم تستلم منحة الترحيب بعد.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Disputes Queue */}
      <div className="jusoor-card p-4 p-sm-5 space-y-4" data-testid="admin-disputes-queue">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="jusoor-card-title text-[#102A43] m-0">
            إدارة النزاعات والضمان المجمّد ({disputes.length})
          </h3>
          <div className="jusoor-tabs flex flex-wrap items-center gap-1 text-sm">
            {[
              { code: '', label: 'الكل' },
              { code: 'OPEN', label: 'مفتوح' },
              { code: 'UNDER_REVIEW', label: 'قيد المراجعة' },
              { code: 'RESOLVED_RELEASE_PROVIDER', label: 'محسوم للمقدّم' },
              { code: 'RESOLVED_REFUND_BUYER', label: 'محسوم للمشتري' },
            ].map((t) => (
              <button
                key={t.code || 'ALL'}
                type="button"
                onClick={() => setDisputeStatusFilter(t.code)}
                className={`jusoor-tab-btn px-3 py-1.5 text-sm cursor-pointer ${
                  disputeStatusFilter === t.code ? 'is-active' : ''
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={disputeStatusFilter || 'ALL'}
            initial={reducedMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: -3 }}
            transition={JUSOOR_TRANSITION.fast}
          >
        {disputes.length === 0 ? (
          <EmptyState
            icon="bi-shield-check"
            title="لا توجد نزاعات في هذا التصنيف"
            description="تظهر هنا جميع النزاعات التي يفتحها المشترون أو مقدمو الخدمات على معاملات الضمان."
          />
        ) : (
          <div className="space-y-3">
            {disputes.map((d) => {
              const isOpen = d.status === 'OPEN' || d.status === 'UNDER_REVIEW';
              return (
                <div
                  key={d.id}
                  data-testid={`admin-dispute-item-${d.id}`}
                  className="jusoor-subcard p-4 space-y-2.5 bg-white text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-base text-[#102A43]">
                        {d.reason}
                      </span>
                      <span className="font-mono-num text-[#64748B]">
                        {d.disputeReference}
                      </span>
                      {d.payment?.amount && (
                        <span className="px-2.5 py-0.5 rounded bg-[#EEF4FA] font-mono-num font-bold text-[#102A43]">
                          {formatVirtualCredits(d.payment.amount)}
                        </span>
                      )}
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded font-bold text-sm ${
                        isOpen
                          ? 'bg-[#FEF2F2] text-[#991B1B]'
                          : 'bg-[#E8F8F5] text-[#0F766E]'
                      }`}
                    >
                      {DISPUTE_STATUS_LABELS_AR[d.status] || d.status}
                    </span>
                  </div>

                  <p className="text-[15px] text-[#172B4D] m-0 leading-relaxed">{d.details}</p>

                  <div className="text-[#64748B] flex flex-wrap gap-3">
                    <span>فاتح النزاع: {d.openedByName || `#${d.openedByUserId}`}</span>
                    <span>الطرف الآخر: {d.againstName || `#${d.againstUserId}`}</span>
                    <span>
                      الخدمة:{' '}
                      {d.payment?.serviceTitle ||
                        WALLET_SERVICE_TYPE_LABELS_AR[d.serviceType] ||
                        d.serviceType}
                    </span>
                  </div>

                  {isOpen ? (
                    <div className="pt-2 border-t border-[#EDF2F7] space-y-2.5">
                      <input
                        type="text"
                        value={resolutionNotes[d.id] || ''}
                        onChange={(e) =>
                          setResolutionNotes((prev) => ({
                            ...prev,
                            [d.id]: e.target.value,
                          }))
                        }
                        placeholder="أدخل مبرر القرار الإداري (إلزامي لحسم النزاع)..."
                        className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={resolvingDisputeId === d.id}
                          onClick={() =>
                            void handleResolveDispute(d.id, 'RELEASE_TO_PROVIDER')
                          }
                          data-testid={`resolve-release-btn-${d.id}`}
                          className="btn-jusoor-primary px-3.5 py-2 text-[15px] cursor-pointer disabled:opacity-60"
                        >
                          تحرير الأرباح لمقدّم الخدمة
                        </button>
                        <button
                          type="button"
                          disabled={resolvingDisputeId === d.id}
                          onClick={() =>
                            void handleResolveDispute(d.id, 'REFUND_BUYER')
                          }
                          data-testid={`resolve-refund-btn-${d.id}`}
                          className="px-3.5 py-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] hover:bg-[#FEE2E2] text-[15px] font-bold cursor-pointer disabled:opacity-60"
                        >
                          إعادة الرصيد بالكامل للمشتري
                        </button>
                      </div>
                    </div>
                  ) : (
                    d.resolutionNote && (
                      <div className="p-3 rounded bg-[#F8FBFF] border border-[#DCE5F0] text-[15px]">
                        <strong>قرار الإدارة ({d.resolvedByName || 'مسؤول'}):</strong>{' '}
                        {d.resolutionNote}
                      </div>
                    )
                  )}
                </div>
              );
            })}
          </div>
        )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* User Wallet Inspector & Manual Adjustment */}
      <div className="jusoor-card p-4 p-sm-5 space-y-4">
        <h3 className="jusoor-card-title text-[#102A43] m-0">
          فحص محفظة مستخدم وتسوية إدارية موثقة
        </h3>
        <form onSubmit={handleInspectUserWallet} className="flex flex-wrap items-center gap-2.5">
          <input
            type="number"
            min="1"
            value={inspectUserId}
            onChange={(e) => setInspectUserId(e.target.value)}
            placeholder="أدخل رقم المستخدم (مثال: 15)"
            aria-label="رقم معرّف المستخدم"
            className="jusoor-input w-72 max-w-full px-3.5 py-2.5 text-[15px] font-mono-num"
          />
          <button
            type="submit"
            className="btn-jusoor-outline px-4 py-2 text-[15px] cursor-pointer"
          >
            عرض المحفظة
          </button>
        </form>

        {inspectedWallet && (
          <div className="jusoor-subcard p-4 space-y-3 text-sm bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong className="text-base text-[#102A43]">
                  {inspectedWallet.user.fullName}
                </strong>{' '}
                <span className="font-mono-num text-[#64748B]">
                  ({inspectedWallet.user.email})
                </span>
              </div>
              <div className="flex flex-wrap gap-3 font-mono-num font-bold">
                <span className="text-[#0F766E]">
                  متاح: {formatVirtualCredits(inspectedWallet.wallet.availableBalance)}
                </span>
                <span className="text-[#B45309]">
                  معلّق: {formatVirtualCredits(inspectedWallet.wallet.heldEarningsBalance)}
                </span>
                <span className="text-[#991B1B]">
                  مجمّد: {formatVirtualCredits(inspectedWallet.wallet.frozenEarningsBalance)}
                </span>
              </div>
            </div>

            <form
              onSubmit={handleManualAdjustment}
              className="row g-2.5 align-items-end pt-2 border-t border-[#EDF2F7]"
            >
              <div className="col-6 col-sm-2">
                <label className="block font-semibold mb-1.5">النوع</label>
                <select
                  value={adjustDirection}
                  onChange={(e) =>
                    setAdjustDirection(e.target.value as 'CREDIT' | 'DEBIT')
                  }
                  className="jusoor-select w-full px-3 py-2.5 text-[15px]"
                >
                  <option value="CREDIT">إضافة رصيد (+)</option>
                  <option value="DEBIT">خصم رصيد (-)</option>
                </select>
              </div>
              <div className="col-6 col-sm-2">
                <label className="block font-semibold mb-1.5">المبلغ (ج.م)</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  value={adjustAmount}
                  onChange={(e) => setAdjustAmount(e.target.value)}
                  className="jusoor-input w-full px-3 py-2.5 text-[15px] font-mono-num"
                />
              </div>
              <div className="col-12 col-sm-6">
                <label className="block font-semibold mb-1.5">السبب الإلزامي للتدقيق</label>
                <input
                  type="text"
                  required
                  minLength={4}
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="سبب التسوية الإدارية (يسجّل في سجل التدقيق)..."
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <div className="col-12 col-sm-2">
                <button
                  type="submit"
                  disabled={submittingAdjust}
                  className="btn-jusoor-navy w-full py-2.5 text-[15px] cursor-pointer"
                >
                  {submittingAdjust ? 'جارٍ التنفيذ...' : 'تنفيذ التسوية'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Admin Ledger Transactions */}
      <div className="jusoor-card p-4 p-sm-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <h3 className="jusoor-card-title text-[#102A43] m-0">
            دفتر المعاملات الافتراضية ({transactions.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={txTypeFilter}
              onChange={(e) => setTxTypeFilter(e.target.value)}
              aria-label="تصفية نوع المعاملة"
              className="jusoor-select px-3.5 py-2.5 text-[15px]"
            >
              <option value="">كل أنواع القيود</option>
              <option value="WELCOME_CREDIT">رصيد ترحيبي</option>
              <option value="PURCHASE">شراء خدمة</option>
              <option value="EARNING_RELEASE">تحرير أرباح</option>
              <option value="REFUND">استرداد</option>
              <option value="DISPUTE_FREEZE">تجميد نزاع</option>
              <option value="ADMIN_ADJUSTMENT">تسوية إدارية</option>
            </select>
            <input
              type="search"
              value={txSearch}
              onChange={(e) => setTxSearch(e.target.value)}
              placeholder="بحث بالمرجع أو الاسم..."
              className="jusoor-input px-3.5 py-2.5 text-[15px] w-56"
            />
          </div>
        </div>

        {loading && transactions.length === 0 ? (
          <p className="text-[15px] text-[#64748B] m-0">جارٍ تحميل السجل المالي...</p>
        ) : transactions.length === 0 ? (
          <p className="text-[15px] text-[#64748B] m-0">
            لا توجد معاملات محفظة افتراضية مسجلة مطابقة للبحث حالياً.
          </p>
        ) : (
          <div className="table-responsive">
            <table className="table table-hover table-jusoor text-sm">
              <thead>
                <tr>
                  <th>المرجع</th>
                  <th>النوع</th>
                  <th>المستخدم / المقابل</th>
                  <th>الإجمالي</th>
                  <th>العمولة</th>
                  <th>الصافي</th>
                  <th>البيان</th>
                </tr>
              </thead>
              <tbody>
                {transactions.slice(0, 40).map((tx) => (
                  <tr key={tx.id}>
                    <td className="font-mono-num max-w-[170px] truncate" title={tx.reference}>
                      {tx.reference}
                    </td>
                    <td className="whitespace-nowrap">
                      {WALLET_TX_TYPE_LABELS_AR[tx.transactionType] ||
                        tx.transactionType}
                    </td>
                    <td>
                      {tx.userName || `#${tx.userId ?? '-'}`}
                      {tx.counterpartyName ? ` ← ${tx.counterpartyName}` : ''}
                    </td>
                    <td className="font-mono-num font-bold whitespace-nowrap">
                      {formatVirtualCredits(tx.grossAmount)}
                    </td>
                    <td className="font-mono-num text-[#64748B] whitespace-nowrap">
                      {formatVirtualCredits(tx.commissionAmount)}
                    </td>
                    <td className="font-mono-num text-[#0F766E] whitespace-nowrap">
                      {formatVirtualCredits(tx.netAmount)}
                    </td>
                    <td className="min-w-[190px] leading-relaxed">
                      {tx.reason}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Audit Logs */}
      {overview && overview.auditLogs.length > 0 && (
        <div className="jusoor-card p-4 p-sm-5 space-y-3">
          <h3 className="jusoor-card-title text-[#102A43] m-0">
            سجل التدقيق المالي الإداري
          </h3>
          <div className="divide-y divide-[#EDF2F7] text-sm">
            {overview.auditLogs.slice(0, 15).map((log) => (
              <div
                key={log.id}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
              >
                <div>
                  <strong className="text-[#102A43]">
                    {log.actorName || 'النظام'}
                  </strong>
                  : <span className="text-[#172B4D]">{log.summary}</span>
                </div>
                <span className="font-mono-num text-[#64748B] shrink-0">
                  {new Date(log.createdAt).toLocaleString('ar-EG')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
