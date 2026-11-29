import React from 'react';
import type { TaskAttachmentPreviewKind } from '../../lib/api';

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
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-[#102A43]/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-attachment-preview-title"
    >
      <div className="jusoor-card w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#DCE5F0] bg-[#F8FAFC]">
          <div className="min-w-0 flex items-center gap-2">
            <i className="bi bi-eye-fill text-[#0F766E] text-base shrink-0" aria-hidden="true" />
            <h3
              id="task-attachment-preview-title"
              className="font-display text-sm sm:text-base font-bold text-[#102A43] truncate m-0"
              title={fileName}
            >
              معاينة المرفق: {fileName}
            </h3>
            {fileExtension && (
              <span className="text-[11px] font-mono-num font-bold px-2 py-0.5 rounded bg-[#EEF4FA] text-[#247BA0] border border-[#C5D3E3] uppercase shrink-0">
                {fileExtension}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onDownload && (
              <button
                type="button"
                onClick={onDownload}
                className="btn-jusoor-primary px-3 py-1.5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <i className="bi bi-download" aria-hidden="true" />
                <span>تحميل الملف</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق المعاينة"
              className="w-8 h-8 rounded-lg text-[#64748B] hover:bg-[#E2E8F0] inline-flex items-center justify-center cursor-pointer"
            >
              <i className="bi bi-x-lg" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-4 bg-[#F1F5F9] min-h-[300px] flex items-center justify-center">
          {loading ? (
            <div className="text-center space-y-2 py-12">
              <div className="spinner-border text-[#0F766E]" role="status" />
              <div className="text-xs font-semibold text-[#475569]">
                جارٍ تجهيز معاينة الملف...
              </div>
            </div>
          ) : error ? (
            <div className="jusoor-card p-6 max-w-md text-center space-y-3">
              <i
                className="bi bi-exclamation-triangle-fill text-[#DC2626] text-2xl"
                aria-hidden="true"
              />
              <p className="text-sm text-[#991B1B] m-0">{error}</p>
              {onDownload && (
                <button
                  type="button"
                  onClick={onDownload}
                  className="btn-jusoor-navy px-4 py-2 text-xs cursor-pointer"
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
            <div className="w-full h-[60vh] overflow-auto rounded-xl border border-[#DCE5F0] bg-white p-4 text-start">
              <pre
                dir="auto"
                className="text-xs sm:text-sm text-[#172B4D] font-sans whitespace-pre-wrap break-words m-0 leading-relaxed"
              >
                {textContent}
              </pre>
            </div>
          ) : (
            <div className="text-center space-y-3 py-10">
              <p className="text-sm text-[#475569] m-0">
                المعاينة المباشرة غير متاحة لهذه الصيغة. يمكنك تحميل الملف لفتحه على جهازك.
              </p>
              {onDownload && (
                <button
                  type="button"
                  onClick={onDownload}
                  className="btn-jusoor-primary px-4 py-2 text-xs cursor-pointer"
                >
                  تحميل الملف
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
