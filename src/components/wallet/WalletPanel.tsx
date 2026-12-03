import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  DISPUTE_STATUS_LABELS_AR,
  fetchMyWallet,
  formatVirtualCredits,
  VIRTUAL_WALLET_BADGE_AR,
  VIRTUAL_WALLET_DISCLAIMER_AR,
  WALLET_PAYMENT_STATUS_LABELS_AR,
  WALLET_SERVICE_TYPE_LABELS_AR,
  WALLET_TX_TYPE_LABELS_AR,
  type WalletOverviewResponse,
  type WalletPaymentItem,
} from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { StatCard } from '../ui/StatCard';
import { StateBanner } from '../ui/StateBanner';
import { EmptyState } from '../ui/EmptyState';
import { LoadingSkeleton } from '../ui/LoadingSkeleton';
import { OpenDisputeModal } from './OpenDisputeModal';
import {
  JUSOOR_TRANSITION,
  StaggerGrid,
  StaggerItem,
} from '../ui/MotionPrimitives';

type WalletFilterTab =
  | 'ALL'
  | 'PURCHASE'
  | 'EARNINGS'
  | 'WELCOME_REFUND'
  | 'DISPUTES';

const ACCOUNT_CODE_LABELS_AR: Record<string, string> = {
  USER_AVAILABLE: 'الرصيد المتاح بالمستخدم',
  PROVIDER_HELD: 'حساب الضمان المعلّق',
  PROVIDER_FROZEN: 'حساب الضمان المجمّد',
  PLATFORM_VIRTUAL_COMMISSION: 'عمولة المنصة الافتراضية',
  VIRTUAL_MINT_TREASURY: 'خزينة الإصدار الترحيبي الافتراضي',
};

interface WalletPanelProps {
  onWalletUpdated?: () => void | Promise<void>;
}

export function WalletPanel({ onWalletUpdated }: WalletPanelProps) {
  const { user, refreshUser } = useAuth();
  const { showToast } = useToast();
  const reducedMotion = useReducedMotion();
  const [data, setData] = useState<WalletOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<WalletFilterTab>('ALL');
  const [expandedTxIds, setExpandedTxIds] = useState<Record<number, boolean>>({});
  const [disputeTargetPayment, setDisputeTargetPayment] =
    useState<WalletPaymentItem | null>(null);

  const loadWallet = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchMyWallet();
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر تحميل بيانات المحفظة الافتراضية.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWallet();
  }, [loadWallet]);

  const toggleTxExpand = (txId: number) => {
    setExpandedTxIds((prev) => ({ ...prev, [txId]: !prev[txId] }));
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton variant="kpis" count={4} />
        <LoadingSkeleton variant="detail" count={1} />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-3">
        <StateBanner variant="error" message={error} />
        <button
          type="button"
          onClick={() => void loadWallet()}
          className="btn-jusoor-outline px-4 py-2 text-[15px] cursor-pointer"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!data) return null;

  const { wallet, welcomeGrant, transactions, payments, disputes } = data;
  const uid = user?.id;

  const filteredTransactions = transactions.filter((tx) => {
    if (filterTab === 'PURCHASE') {
      return tx.transactionType === 'PURCHASE';
    }
    if (filterTab === 'EARNINGS') {
      return (
        tx.transactionType === 'EARNING_HOLD' ||
        tx.transactionType === 'EARNING_RELEASE' ||
        (tx.counterpartyUserId === uid && tx.transactionType === 'PURCHASE')
      );
    }
    if (filterTab === 'WELCOME_REFUND') {
      return (
        tx.transactionType === 'WELCOME_CREDIT' ||
        tx.transactionType === 'REFUND' ||
        tx.transactionType === 'ADMIN_ADJUSTMENT'
      );
    }
    return true;
  });

  const openDisputePaymentIds = new Set(
    disputes
      .filter((d) => d.status === 'OPEN' || d.status === 'UNDER_REVIEW')
      .map((d) => d.paymentId)
  );

  return (
    <div className="space-y-5" data-testid="virtual-wallet-panel">
      {/* Prominent Virtual Simulation Disclaimer */}
      <div
        className="jusoor-card p-4 sm:p-5 bg-gradient-to-l from-[#FFFBEB] via-[#FEF9E7] to-white border border-[#FCD34D]"
        data-testid="wallet-disclaimer-banner"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FEF3C7] text-[#B45309] flex items-center justify-center shrink-0">
              <i className="bi bi-info-circle-fill text-lg" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-md bg-[#FDE68A] text-[#92400E] text-sm font-bold">
                  {data.virtualBadge || VIRTUAL_WALLET_BADGE_AR}
                </span>
                {welcomeGrant && (
                  <span
                    className="px-2.5 py-0.5 rounded-md bg-[#E8F8F5] text-[#0F766E] text-sm font-semibold"
                    data-testid="wallet-welcome-grant-badge"
                  >
                    منحة الترحيب ({formatVirtualCredits(welcomeGrant.amount)})
                  </span>
                )}
              </div>
              <p className="text-[15px] font-semibold text-[#78350F] m-0 leading-relaxed">
                {data.disclaimer || VIRTUAL_WALLET_DISCLAIMER_AR}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadWallet()}
            className="btn-jusoor-outline px-3.5 py-2 text-[15px] inline-flex items-center gap-1.5 cursor-pointer shrink-0 bg-white"
          >
            <i className="bi bi-arrow-clockwise" aria-hidden="true" />
            <span>تحديث الرصيد</span>
          </button>
        </div>
      </div>

      {wallet.isFrozen && (
        <StateBanner
          variant="warning"
          message={`المحفظة مجمّدة مؤقتاً: ${wallet.frozenReason || 'يرجى التواصل مع إدارة المنصة.'}`}
        />
      )}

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

      {/* 4 Wallet KPI Cards */}
      <StaggerGrid className="row g-3">
        <StaggerItem className="col-12 col-sm-6">
          <StatCard
            label="الرصيد المتاح للشراء"
            value={formatVirtualCredits(wallet.availableBalance)}
            icon="bi-wallet2"
            accent="teal"
          />
        </StaggerItem>
        <StaggerItem className="col-12 col-sm-6">
          <StatCard
            label="أرباح معلّقة بالضمان"
            value={formatVirtualCredits(wallet.heldEarningsBalance)}
            icon="bi-hourglass-split"
            accent="amber"
          />
        </StaggerItem>
        <StaggerItem className="col-12 col-sm-6">
          <StatCard
            label="أرباح مجمّدة للنزاعات"
            value={formatVirtualCredits(wallet.frozenEarningsBalance)}
            icon="bi-shield-lock"
            accent="navy"
          />
        </StaggerItem>
        <StaggerItem className="col-12 col-sm-6">
          <StatCard
            label="إجمالي الأرباح المحرّرة"
            value={formatVirtualCredits(wallet.releasedEarningsTotal)}
            icon="bi-check2-circle"
            accent="blue"
          />
        </StaggerItem>
      </StaggerGrid>

      {/* Totals Strip */}
      <div className="jusoor-subcard p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-[#475569]">
        <div>
          إجمالي الرصيد الترحيبي المستلم:{' '}
          <strong className="font-mono-num text-[#0F766E]">
            {formatVirtualCredits(wallet.totalWelcomeCredits)}
          </strong>
        </div>
        <div>
          إجمالي المشتريات الافتراضية:{' '}
          <strong className="font-mono-num text-[#102A43]">
            {formatVirtualCredits(wallet.totalSpent)}
          </strong>
        </div>
        <div>
          إجمالي المبالغ المستردة:{' '}
          <strong className="font-mono-num text-[#247BA0]">
            {formatVirtualCredits(wallet.totalRefunded)}
          </strong>
        </div>
      </div>

      {/* Active Payments & Escrow Countdown Section */}
      {payments.length > 0 && (
        <section className="jusoor-card p-4 p-sm-5 space-y-3.5">
          <h3 className="jusoor-card-title text-[#102A43] m-0 flex items-center gap-2">
            <i className="bi bi-shield-check text-[#0F766E]" aria-hidden="true" />
            <span>حالة الضمان والمدفوعات المرتبطة ({payments.length})</span>
          </h3>
          <div className="divide-y divide-[#EDF2F7]">
            {payments.slice(0, 12).map((pay) => {
              const isBuyer = pay.payerUserId === uid;
              const isHeld = pay.status === 'HELD';
              const hasOpenDispute = openDisputePaymentIds.has(pay.id);
              return (
                <div
                  key={pay.id}
                  data-testid={`wallet-payment-row-${pay.id}`}
                  className="py-3.5 first:pt-0 last:pb-0 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1.5 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-bold text-[#102A43]">
                        {pay.serviceTitle ||
                          WALLET_SERVICE_TYPE_LABELS_AR[pay.entityType] ||
                          pay.entityType}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-bold ${
                          pay.status === 'RELEASED'
                            ? 'bg-[#E8F8F5] text-[#0F766E]'
                            : pay.status === 'FROZEN'
                            ? 'bg-[#FEF2F2] text-[#991B1B]'
                            : pay.status === 'REFUNDED'
                            ? 'bg-[#EEF4FA] text-[#247BA0]'
                            : 'bg-[#FFFBEB] text-[#B45309]'
                        }`}
                      >
                        {WALLET_PAYMENT_STATUS_LABELS_AR[pay.status] || pay.status}
                      </span>
                      <span className="text-[#64748B] font-mono-num">
                        {pay.paymentReference}
                      </span>
                    </div>
                    <div className="text-[#64748B] flex flex-wrap items-center gap-2">
                      <span>{isBuyer ? 'دورك: مشتري' : 'دورك: مقدّم خدمة'}</span>
                      <span>·</span>
                      <span>
                        الإجمالي:{' '}
                        <strong className="font-mono-num text-[#102A43]">
                          {formatVirtualCredits(pay.amount)}
                        </strong>
                      </span>
                      <span>·</span>
                      <span>
                        العمولة ({Number(pay.commissionRate)}%):{' '}
                        <strong className="font-mono-num">
                          {formatVirtualCredits(pay.commissionAmount)}
                        </strong>
                      </span>
                      <span>·</span>
                      <span>
                        صافي المقدّم:{' '}
                        <strong className="font-mono-num text-[#0F766E]">
                          {formatVirtualCredits(pay.netAmount)}
                        </strong>
                      </span>
                    </div>
                    {isHeld && pay.releaseEligibleAt && (
                      <div className="text-sm text-[#B45309] font-medium">
                        موعد التحرير التلقائي في حال عدم النزاع:{' '}
                        <span className="font-mono-num">
                          {new Date(pay.releaseEligibleAt).toLocaleString('ar-EG')}
                        </span>
                      </div>
                    )}
                  </div>

                  {isHeld && !hasOpenDispute && (
                    <div className="shrink-0">
                      <button
                        type="button"
                        onClick={() => setDisputeTargetPayment(pay)}
                        data-testid={`wallet-open-dispute-${pay.id}`}
                        className="px-3.5 py-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7] text-[15px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <i className="bi bi-flag" aria-hidden="true" />
                        <span>فتح نزاع</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Filter Tabs + Ledger / Disputes View */}
      <section className="jusoor-card p-4 p-sm-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="jusoor-card-title text-[#102A43] m-0">
            سجل المعاملات والقيود المزدوجة
          </h3>
          <div
            className="jusoor-tabs flex flex-wrap items-center gap-1"
            role="tablist"
            aria-label="تصفية معاملات المحفظة"
          >
            {[
              { code: 'ALL' as const, label: `الكل (${transactions.length})` },
              { code: 'PURCHASE' as const, label: 'مشترياتي' },
              { code: 'EARNINGS' as const, label: 'أرباحي' },
              { code: 'WELCOME_REFUND' as const, label: 'الترحيب والاسترداد' },
              { code: 'DISPUTES' as const, label: `النزاعات (${disputes.length})` },
            ].map((tab) => (
              <button
                key={tab.code}
                type="button"
                role="tab"
                aria-selected={filterTab === tab.code}
                onClick={() => setFilterTab(tab.code)}
                className={`jusoor-tab-btn px-3.5 py-1.5 text-sm cursor-pointer whitespace-nowrap ${
                  filterTab === tab.code ? 'is-active' : ''
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={filterTab}
            initial={reducedMotion ? false : { opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: -4 }}
            transition={JUSOOR_TRANSITION.fast}
          >
        {filterTab === 'DISPUTES' ? (
          disputes.length === 0 ? (
            <EmptyState
              icon="bi-shield-check"
              title="لا توجد نزاعات مالية"
              description="سجل النزاعات الخاص بحسابك فارغ حالياً."
            />
          ) : (
            <div className="divide-y divide-[#EDF2F7] space-y-2">
              {disputes.map((d) => (
                <div
                  key={d.id}
                  data-testid={`wallet-dispute-row-${d.id}`}
                  className="py-3.5 first:pt-0 last:pb-0 space-y-2 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-bold text-[#102A43]">{d.reason}</span>
                      <span className="font-mono-num text-[#64748B]">
                        {d.disputeReference}
                      </span>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded font-bold text-sm ${
                        d.status === 'OPEN' || d.status === 'UNDER_REVIEW'
                          ? 'bg-[#FEF2F2] text-[#991B1B]'
                          : 'bg-[#E8F8F5] text-[#0F766E]'
                      }`}
                    >
                      {DISPUTE_STATUS_LABELS_AR[d.status] || d.status}
                    </span>
                  </div>
                  <p className="text-[15px] text-[#475569] m-0 leading-relaxed">{d.details}</p>
                  <div className="text-[#64748B] flex flex-wrap gap-2">
                    <span>الخدمة: {d.payment?.serviceTitle || d.serviceType}</span>
                    {d.payment?.amount && (
                      <span className="font-mono-num font-semibold text-[#102A43]">
                        · المبلغ: {formatVirtualCredits(d.payment.amount)}
                      </span>
                    )}
                    <span className="font-mono-num">
                      · {new Date(d.createdAt).toLocaleString('ar-EG')}
                    </span>
                  </div>
                  {d.resolutionNote && (
                    <div className="p-3 rounded-lg bg-[#F8FBFF] border border-[#DCE5F0] text-[15px] text-[#102A43]">
                      <strong>قرار الإدارة:</strong> {d.resolutionNote}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        ) : filteredTransactions.length === 0 ? (
          <EmptyState
            icon="bi-receipt"
            title="لا توجد معاملات في هذا التصنيف"
            description="ستظهر هنا كل قيود المحفظة الافتراضية فور تنفيذ أي عملية شراء أو مكافأة أو تحرير أرباح."
          />
        ) : (
          <div className="space-y-3">
            {filteredTransactions.map((tx) => {
              const isExpanded = Boolean(expandedTxIds[tx.id]);
              const entries = tx.entries || [];
              return (
                <div
                  key={tx.id}
                  data-testid={`wallet-tx-card-${tx.id}`}
                  className="jusoor-subcard p-4 space-y-2.5 bg-white"
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="px-2.5 py-0.5 rounded bg-[#EEF4FA] text-[#102A43] font-bold">
                          {WALLET_TX_TYPE_LABELS_AR[tx.transactionType] ||
                            tx.transactionType}
                        </span>
                        <span className="text-[#0F766E] font-semibold">
                          {WALLET_SERVICE_TYPE_LABELS_AR[tx.serviceType] ||
                            tx.serviceType}
                        </span>
                        <span className="font-mono-num text-[#64748B]">
                          {tx.reference}
                        </span>
                      </div>
                      <div className="text-[15px] font-semibold text-[#102A43]">
                        {tx.reason}
                      </div>
                      <div className="text-sm text-[#64748B] flex flex-wrap items-center gap-2">
                        <span className="font-mono-num">
                          {new Date(tx.createdAt).toLocaleString('ar-EG')}
                        </span>
                        {tx.counterpartyName && (
                          <span>· الطرف المقابل: {tx.counterpartyName}</span>
                        )}
                        {Number(tx.commissionAmount) > 0 && (
                          <span className="font-mono-num">
                            · العمولة الافتراضية ({Number(tx.commissionRate)}%):{' '}
                            {formatVirtualCredits(tx.commissionAmount)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between md:justify-end gap-3 shrink-0">
                      <div className="text-end">
                        <div className="font-mono-num text-base font-extrabold text-[#102A43]">
                          {formatVirtualCredits(tx.grossAmount)}
                        </div>
                        {Number(tx.netAmount) !== Number(tx.grossAmount) && (
                          <div className="text-sm font-mono-num text-[#0F766E]">
                            صافي: {formatVirtualCredits(tx.netAmount)}
                          </div>
                        )}
                      </div>
                      {entries.length > 0 && (
                        <button
                          type="button"
                          onClick={() => toggleTxExpand(tx.id)}
                          aria-expanded={isExpanded}
                          className="btn-jusoor-outline px-3 py-1.5 text-sm cursor-pointer whitespace-nowrap"
                        >
                          {isExpanded
                            ? 'إخفاء القيود'
                            : `القيود (${entries.length})`}
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && entries.length > 0 && (
                    <div className="table-responsive pt-2 border-t border-[#EDF2F7]">
                      <table className="table table-jusoor text-sm mb-0">
                        <thead>
                          <tr className="text-[#64748B]">
                            <th>الحساب</th>
                            <th>الجانب</th>
                            <th>المبلغ</th>
                            <th>قبل ← بعد</th>
                            <th>البيان</th>
                          </tr>
                        </thead>
                        <tbody>
                          {entries.map((entry) => (
                            <tr key={entry.id}>
                              <td className="font-semibold text-[#102A43]">
                                {ACCOUNT_CODE_LABELS_AR[entry.accountCode] ||
                                  entry.accountCode}
                              </td>
                              <td>
                                <span
                                  className={`font-bold ${
                                    entry.entrySide === 'CREDIT'
                                      ? 'text-[#0F766E]'
                                      : 'text-[#B45309]'
                                  }`}
                                >
                                  {entry.entrySide === 'CREDIT' ? 'دائن (+)' : 'مدين (-)'}
                                </span>
                              </td>
                              <td className="font-mono-num font-bold">
                                {formatVirtualCredits(entry.amount)}
                              </td>
                              <td className="font-mono-num text-[#64748B]">
                                {entry.balanceBefore} ← {entry.balanceAfter}
                              </td>
                              <td className="text-[#475569]">{entry.description}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
          </motion.div>
        </AnimatePresence>
      </section>

      <OpenDisputeModal
        open={Boolean(disputeTargetPayment)}
        paymentId={disputeTargetPayment?.id}
        serviceTitle={disputeTargetPayment?.serviceTitle}
        amount={disputeTargetPayment?.amount}
        onClose={() => setDisputeTargetPayment(null)}
        onDisputeOpened={async (msg) => {
          setFeedback(msg);
          showToast('success', msg);
          await loadWallet();
          await refreshUser();
          await onWalletUpdated?.();
        }}
      />
    </div>
  );
}
