import React, { useEffect } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { TaskAttachmentPreviewKind } from '../../lib/api';
import { JUSOOR_TRANSITION } from '../ui/MotionPrimitives';

interface TaskAttachmentPreviewModalProps {
  isOpen: boolean;
  fileName: string;
  fileExtension: string;
  previewKind: TaskAttachmentPreviewKind;
  objectUrl: string | null;
  textContent: string | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onDownload?: () => void;
}

export function TaskAttachmentPreviewModal({
  isOpen,
  fileName,
  fileExtension,
  previewKind,
  objectUrl,
  textContent,
  loading,
  error,
  onClose,
  onDownload,
}: TaskAttachmentPreviewModalProps) {
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="fixed inset-0 z-[70] bg-[#102A43]/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="task-attachment-preview-title"
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduced ? undefined : { opacity: 0 }}
          transition={JUSOOR_TRANSITION.fast}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            className="jusoor-card w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl"
            initial={reduced ? false : { opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? undefined : { opacity: 0, scale: 0.98, y: 6 }}
            transition={JUSOOR_TRANSITION.standard}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-[#DCE5F0] bg-[#F7F9FC]">
              <div className="min-w-0 flex items-center gap-2.5">
                <i className="bi bi-eye-fill text-[#247BA0] text-lg shrink-0" aria-hidden="true" />
                <h3
                  id="task-attachment-preview-title"
                  className="font-display text-base sm:text-lg font-bold text-[#102A43] truncate m-0"
                  title={fileName}
                >
                  معاينة المرفق: {fileName}
                </h3>
                {fileExtension && (
                  <span className="text-sm font-mono-num font-bold px-2.5 py-0.5 rounded-lg bg-[#EAF4F8] text-[#247BA0] border border-[#C5D3E3] uppercase shrink-0">
                    {fileExtension}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onDownload && (
                  <button
                    type="button"
                    onClick={onDownload}
                    className="btn-jusoor-primary px-3.5 py-2 text-[15px] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <i className="bi bi-download" aria-hidden="true" />
                    <span>تحميل الملف</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="إغلاق المعاينة"
                  className="w-9 h-9 rounded-lg text-[#64748B] hover:bg-[#EAF4F8] hover:text-[#102A43] inline-flex items-center justify-center cursor-pointer transition-colors"
                >
                  <i className="bi bi-x-lg" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4 bg-[#F1F5F9] min-h-[300px] flex items-center justify-center">
              {loading ? (
                <div className="text-center space-y-2.5 py-12">
                  <div className="spinner-border text-[#247BA0]" role="status" />
                  <div className="text-sm font-semibold text-[#475569]">
                    جارٍ تجهيز معاينة الملف...
                  </div>
                </div>
              ) : error ? (
                <div className="jusoor-card p-6 max-w-md text-center space-y-3">
                  <i
                    className="bi bi-exclamation-triangle-fill text-[#DC2626] text-2xl"
                    aria-hidden="true"
                  />
                  <p className="text-[15px] text-[#991B1B] m-0">{error}</p>
                  {onDownload && (
                    <button
                      type="button"
                      onClick={onDownload}
                      className="btn-jusoor-navy px-4 py-2.5 text-[15px] cursor-pointer"
                    >
                      تحميل الملف بدلاً من المعاينة
                    </button>
                  )}
                </div>
              ) : previewKind === 'image' && objectUrl ? (
                <img
                  src={objectUrl}
                  alt={fileName}
                  className="max-w-full max-h-[70vh] object-contain rounded-xl border border-[#DCE5F0] bg-white shadow-sm"
                />
              ) : previewKind === 'pdf' && objectUrl ? (
                <iframe
                  src={objectUrl}
                  title={fileName}
                  className="w-full h-[68vh] rounded-xl border border-[#DCE5F0] bg-white"
                />
              ) : previewKind === 'text' && textContent !== null ? (
                <div className="w-full h-[60vh] overflow-auto rounded-xl border border-[#DCE5F0] bg-white p-5 text-start">
                  <pre
                    dir="auto"
                    className="text-[15px] text-[#172B4D] font-sans whitespace-pre-wrap break-words m-0 leading-relaxed"
                  >
                    {textContent}
                  </pre>
                </div>
              ) : (
                <div className="text-center space-y-3 py-10">
                  <p className="text-[15px] text-[#475569] m-0">
                    المعاينة المباشرة غير متاحة لهذه الصيغة. يمكنك تحميل الملف لفتحه على جهازك.
                  </p>
                  {onDownload && (
                    <button
                      type="button"
                      onClick={onDownload}
                      className="btn-jusoor-primary px-4 py-2.5 text-[15px] cursor-pointer"
                    >
                      تحميل الملف
                    </button>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
