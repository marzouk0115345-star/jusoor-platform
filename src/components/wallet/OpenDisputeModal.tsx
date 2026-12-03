import React, { useState, useEffect } from 'react';
import {
  formatVirtualCredits,
  openPaymentDispute,
  VIRTUAL_WALLET_SHORT_DISCLAIMER_AR,
} from '../../lib/api';
import { StateBanner } from '../ui/StateBanner';
import { MotionModal } from '../ui/MotionPrimitives';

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
    <MotionModal
      open={open}
      onClose={onClose}
      labelledBy="open-dispute-modal-title"
      maxWidthClass="max-w-lg"
      testId="open-dispute-modal"
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#DCE5F0]">
          <div>
            <h3
              id="open-dispute-modal-title"
              className="jusoor-card-title text-[#102A43] m-0 flex items-center gap-2"
            >
              <i className="bi bi-shield-exclamation text-[#F59E0B]" aria-hidden="true" />
              <span>فتح نزاع ومراجعة إدارية</span>
            </h3>
            <p className="text-sm text-[#64748B] mt-1.5 mb-0 leading-relaxed">
              سيتم تجميد الرصيد المعلّق في الضمان مؤقتاً ومنع تحريره تلقائياً لحين مراجعة الإدارة.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة فتح النزاع"
            className="w-9 h-9 rounded-lg text-[#64748B] hover:bg-[#EAF4F8] hover:text-[#102A43] inline-flex items-center justify-center cursor-pointer transition-colors"
          >
            <i className="bi bi-x-lg" aria-hidden="true" />
          </button>
        </div>

        <div className="jusoor-surface-soft p-4 text-sm space-y-1.5">
          {serviceTitle && (
            <div className="font-bold text-[#102A43]">الخدمة: {serviceTitle}</div>
          )}
          {amount !== undefined && amount !== null && (
            <div className="text-[#247BA0] font-mono-num font-bold">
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

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label
              htmlFor="dispute-reason-input"
              className="block text-sm font-semibold text-[#172B4D] mb-1.5"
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
              className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
            />
          </div>

          <div>
            <label
              htmlFor="dispute-details-input"
              className="block text-sm font-semibold text-[#172B4D] mb-1.5"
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
              className="jusoor-textarea w-full px-3.5 py-2.5 text-[15px]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-jusoor-outline px-4 py-2 text-[15px] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting}
              data-testid="submit-dispute-btn"
              className="px-4 py-2 rounded-[0.625rem] bg-[#B45309] hover:bg-[#92400E] text-white text-[15px] font-bold cursor-pointer disabled:opacity-60 transition-colors"
            >
              {submitting ? 'جارٍ إرسال النزاع...' : 'تأكيد فتح النزاع وتجميد الضمان'}
            </button>
          </div>
        </form>
      </div>
    </MotionModal>
  );
}
