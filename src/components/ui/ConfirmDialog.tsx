import { MotionModal } from './MotionPrimitives';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'primary';
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'تأكيد المتابعة',
  cancelLabel = 'إلغاء',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const confirmClasses =
    tone === 'danger'
      ? 'bg-[#DC2626] hover:bg-[#B91C1C] text-white border border-[#DC2626]'
      : tone === 'warning'
      ? 'bg-[#F59E0B] hover:bg-[#D97706] text-[#102A43] border border-[#F59E0B]'
      : 'btn-jusoor-primary';

  const iconClasses =
    tone === 'danger'
      ? 'bg-[#FEF2F2] text-[#DC2626] bi-exclamation-octagon-fill'
      : tone === 'warning'
      ? 'bg-[#FFFBEB] text-[#F59E0B] bi-exclamation-triangle-fill'
      : 'bg-[#EAF4F8] text-[#247BA0] bi-question-circle-fill';

  return (
    <MotionModal
      open={open}
      onClose={onCancel}
      labelledBy="jusoor-confirm-dialog-title"
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <span
            className={`w-10 h-10 rounded-xl inline-flex items-center justify-center shrink-0 ${iconClasses.split(' ').slice(0, 2).join(' ')}`}
            aria-hidden="true"
          >
            <i className={`bi ${iconClasses.split(' ').slice(2).join(' ')} text-lg`} />
          </span>
          <div className="space-y-1.5">
            <h3
              id="jusoor-confirm-dialog-title"
              className="jusoor-card-title m-0"
            >
              {title}
            </h3>
            <p className="text-[15px] text-[#64748B] leading-relaxed m-0">
              {description}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#DCE5F0]">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="btn-jusoor-outline px-4 py-2.5 text-[15px] cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onConfirm()}
            className={`px-4 py-2.5 rounded-[0.625rem] text-[15px] font-bold cursor-pointer disabled:opacity-60 transition-colors ${confirmClasses}`}
          >
            {busy ? 'جارٍ التنفيذ...' : confirmLabel}
          </button>
        </div>
      </div>
    </MotionModal>
  );
}
