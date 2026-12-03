import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { JUSOOR_TRANSITION } from './MotionPrimitives';

interface EmptyStateProps {
  icon?: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function EmptyState({
  icon = 'bi-inbox',
  title,
  description,
  action,
}: EmptyStateProps) {
  const reduced = useReducedMotion();

  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={JUSOOR_TRANSITION.standard}
      className="jusoor-card p-8 sm:p-12 text-center space-y-3"
    >
      <div className="w-14 h-14 rounded-2xl bg-[#EAF4F8] text-[#247BA0] flex items-center justify-center mx-auto">
        <i className={`bi ${icon} text-2xl`} aria-hidden="true" />
      </div>
      <div className="jusoor-card-title text-lg sm:text-xl">
        {title}
      </div>
      {description && (
        <p className="text-[15px] sm:text-base text-[#64748B] max-w-lg mx-auto leading-relaxed m-0">
          {description}
        </p>
      )}
      {action && <div className="pt-2">{action}</div>}
    </motion.div>
  );
}
