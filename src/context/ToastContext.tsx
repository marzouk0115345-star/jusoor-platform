import React, { createContext, useCallback, useContext, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { JUSOOR_TRANSITION } from '../components/ui/MotionPrimitives';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  message: string;
  title?: string;
}

interface ToastContextValue {
  showToast: (variant: ToastVariant, message: string, title?: string) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const reduced = useReducedMotion();

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (variant: ToastVariant, message: string, title?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, variant, message, title }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const variantStyles: Record<
    ToastVariant,
    { border: string; bg: string; icon: string; text: string }
  > = {
    success: {
      border: 'border-[#99E2D8]',
      bg: 'bg-[#FFFFFF]',
      icon: 'bi-check-circle-fill text-[#16A34A]',
      text: 'text-[#102A43]',
    },
    error: {
      border: 'border-[#FECACA]',
      bg: 'bg-[#FFFFFF]',
      icon: 'bi-exclamation-octagon-fill text-[#DC2626]',
      text: 'text-[#991B1B]',
    },
    warning: {
      border: 'border-[#FDE68A]',
      bg: 'bg-[#FFFFFF]',
      icon: 'bi-exclamation-triangle-fill text-[#F59E0B]',
      text: 'text-[#92400E]',
    },
    info: {
      border: 'border-[#C5D3E3]',
      bg: 'bg-[#FFFFFF]',
      icon: 'bi-info-circle-fill text-[#247BA0]',
      text: 'text-[#102A43]',
    },
  };

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="fixed bottom-4 end-4 z-[60] flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
      >
        <AnimatePresence>
          {toasts.map((toast) => {
            const st = variantStyles[toast.variant];
            return (
              <motion.div
                key={toast.id}
                role="status"
                initial={reduced ? false : { opacity: 0, y: 14, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reduced ? undefined : { opacity: 0, y: 8, scale: 0.96 }}
                transition={JUSOOR_TRANSITION.standard}
                className={`pointer-events-auto jusoor-card border ${st.border} ${st.bg} shadow-lg p-3.5 flex items-start justify-between gap-3`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <i
                    className={`bi ${st.icon} text-lg leading-none mt-0.5 shrink-0`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-1">
                    {toast.title && (
                      <div className={`text-[15px] font-bold ${st.text}`}>
                        {toast.title}
                      </div>
                    )}
                    <div className="text-sm text-[#172B4D] leading-relaxed">
                      {toast.message}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label="إغلاق الإشعار"
                  className="text-[#64748B] hover:text-[#102A43] p-1 cursor-pointer shrink-0"
                >
                  <i className="bi bi-x-lg text-sm" aria-hidden="true" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return ctx;
}
