import React, { useState, useEffect } from 'react';
import {
  formatVirtualCredits,
  openPaymentDispute,
  VIRTUAL_WALLET_SHORT_DISCLAIMER_AR,
} from '../../lib/api';
import { StateBanner } from '../ui/StateBanner';

interface OpenDisputeModalProps {
  open: boolean;
  paymentId?: number;
  serviceType?: 'COURSE_ENROLLMENT' | 'TASK_OFFER' | 'BOOKING' | 'SESSION_ENROLLMENT';
  entityId?: number;
  serviceTitle?: string | null;
  amount?: number | string | null;
  onClose: () => void;
  onDisputeOpened: (message: string) => void | Promise<void>;
}

export function OpenDisputeModal({
  open,
  paymentId,
  serviceType,
  entityId,
  serviceTitle,
  amount,
  onClose,
  onDisputeOpened,
}: OpenDisputeModalProps) {
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setReason('');
      setDetails('');
      setError(null);
      setSubmitting(false);
    }
  }, [open, paymentId, entityId]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (reason.trim().length < 4) {
      setError('يرجى كتابة سبب واضح للنزاع (4 أحرف على الأقل).');
      return;
    }
    if (details.trim().length < 8) {
      setError('يرجى توضيح تفاصيل النزاع بشكل كافٍ لمراجعة الإدارة (8 أحرف على الأقل).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await openPaymentDispute({
        ...(paymentId ? { paymentId } : {}),
        ...(serviceType && entityId ? { serviceType, entityId } : {}),
        reason: reason.trim(),
        details: details.trim(),
      });
      await onDisputeOpened(res.message);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر فتح النزاع المالي.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#102A43]/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="open-dispute-modal-title"
      data-testid="open-dispute-modal"
    >
      <div className="jusoor-card w-full max-w-lg p-5 sm:p-6 my-auto space-y-4">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#DCE5F0]">
          <div>
            <h3
              id="open-dispute-modal-title"
              className="font-display text-lg font-bold text-[#102A43] m-0 flex items-center gap-2"
            >
              <i className="bi bi-shield-exclamation text-[#B45309]" aria-hidden="true" />
              <span>فتح نزاع ومراجعة إدارية</span>
            </h3>
            <p className="text-xs text-[#64748B] mt-1 mb-0">
              سيتم تجميد الرصيد المعلّق في الضمان مؤقتاً ومنع تحريره تلقائياً لحين مراجعة الإدارة.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة فتح النزاع"
            className="w-8 h-8 rounded-lg text-[#64748B] hover:bg-[#EEF4FA] inline-flex items-center justify-center cursor-pointer"
          >
            <i className="bi bi-x-lg" aria-hidden="true" />
          </button>
        </div>

        <div className="jusoor-subcard p-3.5 text-xs space-y-1.5">
          {serviceTitle && (
            <div className="font-bold text-[#102A43]">الخدمة: {serviceTitle}</div>
          )}
          {amount !== undefined && amount !== null && (
            <div className="text-[#0F766E] font-mono-num font-bold">
              قيمة المعاملة: {formatVirtualCredits(amount)}
            </div>
          )}
          <div className="text-[#64748B]">{VIRTUAL_WALLET_SHORT_DISCLAIMER_AR}</div>
        </div>

        {error && (
          <StateBanner
            variant="error"
            message={error}
            onDismiss={() => setError(null)}
          />
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="dispute-reason-input"
              className="block text-xs font-semibold text-[#172B4D] mb-1"
            >
              سبب النزاع
            </label>
            <input
              id="dispute-reason-input"
              type="text"
              required
              minLength={4}
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: عدم حضور الموعد المتفق عليه أو عدم تطابق المخرجات"
              className="jusoor-input w-full px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="dispute-details-input"
              className="block text-xs font-semibold text-[#172B4D] mb-1"
            >
              التفاصيل الكاملة للمراجعة
            </label>
            <textarea
              id="dispute-details-input"
              required
              minLength={8}
              maxLength={3000}
              rows={4}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="اشرح تفاصيل المشكلة وما حدث ليتمكن فريق الإدارة من اتخاذ القرار المناسب..."
              className="jusoor-textarea w-full px-3 py-2 text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-jusoor-outline px-4 py-2 text-xs sm:text-sm cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting}
              data-testid="submit-dispute-btn"
              className="px-4 py-2 rounded-[0.625rem] bg-[#B45309] hover:bg-[#92400E] text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'جارٍ إرسال النزاع...' : 'تأكيد فتح النزاع وتجميد الضمان'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
