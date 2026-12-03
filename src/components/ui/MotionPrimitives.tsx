import React, { useEffect, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useReducedMotion,
} from 'motion/react';

export const JUSOOR_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

export const JUSOOR_TRANSITION = {
  fast: { duration: 0.16, ease: JUSOOR_EASE },
  standard: { duration: 0.24, ease: JUSOOR_EASE },
  complex: { duration: 0.34, ease: JUSOOR_EASE },
} as const;

export function AnimatedPage({
  children,
  routeKey,
}: {
  children: React.ReactNode;
  routeKey: string;
}) {
  const reduced = useReducedMotion();

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={routeKey}
        initial={reduced ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={reduced ? undefined : { opacity: 0, y: -4 }}
        transition={JUSOOR_TRANSITION.standard}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

export function RevealSection({
  children,
  className,
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}) {
  const reduced = useReducedMotion();

  if (reduced) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.1 }}
      transition={{ duration: 0.3, delay, ease: JUSOOR_EASE }}
    >
      {children}
    </motion.div>
  );
}

export function StaggerGrid({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={className}>{children}</div>;
}

export function StaggerItem({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();
  if (reduced) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={JUSOOR_TRANSITION.fast}
    >
      {children}
    </motion.div>
  );
}

export function AnimatedNumber({
  value,
  locale = 'ar',
}: {
  value: string | number;
  locale?: 'ar' | 'en';
}) {
  const reduced = useReducedMotion();
  const isPureFiniteInteger =
    typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);

  const [display, setDisplay] = useState<number>(
    isPureFiniteInteger ? value : 0
  );

  useEffect(() => {
    if (!isPureFiniteInteger) return;
    if (reduced || value === 0) {
      setDisplay(value);
      return;
    }

    const startVal = 0;
    const targetVal = value;
    const durationMs = 360;
    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(startVal + (targetVal - startVal) * eased));
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, isPureFiniteInteger, reduced]);

  if (!isPureFiniteInteger) {
    return <>{value}</>;
  }

  return (
    <>
      {new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US').format(display)}
    </>
  );
}

export function AnimatedProgressBar({
  percent,
  colorClass = 'bg-[#20B8A6]',
  heightClass = 'h-2',
}: {
  percent: number;
  colorClass?: string;
  heightClass?: string;
}) {
  const reduced = useReducedMotion();
  const clamped = Math.max(0, Math.min(100, percent));

  return (
    <div
      className={`${heightClass} bg-[#EAF4F8] rounded-full overflow-hidden`}
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <motion.div
        className={`h-full ${colorClass} rounded-full`}
        initial={reduced ? false : { width: 0 }}
        animate={{ width: `${clamped}%` }}
        transition={{ duration: 0.45, ease: JUSOOR_EASE }}
      />
    </div>
  );
}

export function MotionModal({
  open,
  onClose,
  children,
  labelledBy,
  maxWidthClass = 'max-w-lg',
  testId,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  labelledBy?: string;
  maxWidthClass?: string;
  testId?: string;
}) {
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 bg-[#102A43]/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby={labelledBy}
          data-testid={testId}
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduced ? undefined : { opacity: 0 }}
          transition={JUSOOR_TRANSITION.fast}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            className={`jusoor-card w-full ${maxWidthClass} p-5 sm:p-6 shadow-xl my-auto`}
            initial={reduced ? false : { opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? undefined : { opacity: 0, scale: 0.98, y: 6 }}
            transition={JUSOOR_TRANSITION.standard}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
