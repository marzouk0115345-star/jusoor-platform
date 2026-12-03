import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { JUSOOR_TRANSITION } from './MotionPrimitives';

interface StateBannerProps {
  variant: 'success' | 'error' | 'warning' | 'info';
  message: React.ReactNode;
  title?: string;
  onDismiss?: () => void;
}

const VARIANT_CLASSES: Record<
  StateBannerProps['variant'],
  { box: string; icon: string }
> = {
  success: {
    box: 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]',
    icon: 'bi-check-circle-fill text-[#16A34A]',
  },
  error: {
    box: 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]',
    icon: 'bi-exclamation-octagon-fill text-[#DC2626]',
  },
  warning: {
    box: 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]',
    icon: 'bi-exclamation-triangle-fill text-[#F59E0B]',
  },
  info: {
    box: 'bg-[#EAF4F8] border-[#BFDCEA] text-[#102A43]',
    icon: 'bi-info-circle-fill text-[#247BA0]',
  },
};

export function StateBanner({
  variant,
  message,
  title,
  onDismiss,
}: StateBannerProps) {
  const styles = VARIANT_CLASSES[variant];
  const reduced = useReducedMotion();

  return (
    <motion.div
      role={variant === 'error' ? 'alert' : 'status'}
      initial={reduced ? false : { opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={JUSOOR_TRANSITION.fast}
      className={`border rounded-xl p-4 text-sm sm:text-[15px] flex items-start justify-between gap-3 ${styles.box}`}
    >
      <div className="flex items-start gap-2.5">
        <i className={`bi ${styles.icon} text-lg leading-none mt-0.5 shrink-0`} aria-hidden="true" />
        <div className="space-y-0.5">
          {title && <div className="font-bold text-[15px]">{title}</div>}
          <div className="leading-relaxed">{message}</div>
        </div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="إغلاق التنبيه"
          className="text-current opacity-70 hover:opacity-100 p-1 rounded-md hover:bg-black/5 transition-colors cursor-pointer shrink-0"
        >
          <i className="bi bi-x-lg" aria-hidden="true" />
        </button>
      )}
    </motion.div>
  );
}
