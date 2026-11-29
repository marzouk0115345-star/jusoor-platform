import React, { useRef, useState } from 'react';
import {
  formatFileSizeAr,
  getTaskAttachmentExtension,
  getTaskAttachmentPreviewKind,
  getTaskAttachmentVisualInfo,
  isPreviewableTaskAttachment,
  MAX_TASK_ATTACHMENTS_COUNT,
  MAX_TASK_ATTACHMENTS_TOTAL_BYTES,
  TASK_ATTACHMENT_ACCEPT_ATTR,
  validateTaskAttachmentMeta,
  type TaskAttachmentItem,
  type TaskAttachmentPreviewKind,
} from '../../lib/api';
import { StateBanner } from '../ui/StateBanner';
import { TaskAttachmentPreviewModal } from './TaskAttachmentPreviewModal';

export interface StagedTaskFile {
  localId: string;
  file: File;
  fileName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
}

export interface TaskAttachmentUploadProgress {
  currentIndex: number;
  total: number;
  percent: number;
  currentFileName: string;
}

interface TaskAttachmentsFieldProps {
  stagedFiles?: StagedTaskFile[];
  existingAttachments?: TaskAttachmentItem[];
  onAddFiles: (files: File[]) => void;
  onRemoveStagedFile?: (localId: string) => void;
  onDeleteExistingAttachment?: (attachmentId: number) => void;
  onPreviewExistingAttachment?: (attachment: TaskAttachmentItem) => void;
  deletingAttachmentId?: number | null;
  uploadProgress?: TaskAttachmentUploadProgress | null;
  errorMessage?: string | null;
  successMessage?: string | null;
  onDismissMessages?: () => void;
  disabled?: boolean;
}

export function buildStagedTaskFiles(
  incoming: File[],
  currentStaged: StagedTaskFile[],
  existingAttachments: TaskAttachmentItem[] = []
): {
  accepted: StagedTaskFile[];
  errors: string[];
} {
  const accepted: StagedTaskFile[] = [];
  const errors: string[] = [];

  let runningCount = existingAttachments.length + currentStaged.length;
  let runningBytes =
    existingAttachments.reduce((acc, a) => acc + (a.sizeBytes ?? 0), 0) +
    currentStaged.reduce((acc, f) => acc + f.sizeBytes, 0);

  for (const file of incoming) {
    const check = validateTaskAttachmentMeta({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      existingCount: runningCount,
      existingTotalBytes: runningBytes,
    });
    if (!check.valid || !check.extension || !check.canonicalMime) {
      errors.push(`${file.name}: ${check.error || 'ملف غير صالح.'}`);
      continue;
    }

    const isDuplicate =
      currentStaged.some(
        (s) => s.fileName === file.name && s.sizeBytes === file.size
      ) ||
      accepted.some(
        (s) => s.fileName === file.name && s.sizeBytes === file.size
      );
    if (isDuplicate) {
      errors.push(`الملف "${file.name}" مضاف بالفعل.`);
      continue;
    }

    runningCount += 1;
    runningBytes += file.size;

    accepted.push({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      file,
      fileName: file.name,
      extension: check.extension,
      mimeType: check.canonicalMime,
      sizeBytes: file.size,
    });
  }

  return { accepted, errors };
}

export function TaskAttachmentsField({
  stagedFiles = [],
  existingAttachments = [],
  onAddFiles,
  onRemoveStagedFile,
  onDeleteExistingAttachment,
  onPreviewExistingAttachment,
  deletingAttachmentId = null,
  uploadProgress = null,
  errorMessage = null,
  successMessage = null,
  onDismissMessages,
  disabled = false,
}: TaskAttachmentsFieldProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Local preview modal state for staged files before publishing
  const [localPreview, setLocalPreview] = useState<{
    fileName: string;
    fileExtension: string;
    previewKind: TaskAttachmentPreviewKind;
    objectUrl: string | null;
    textContent: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  const totalCount = existingAttachments.length + stagedFiles.length;
  const totalBytes =
    existingAttachments.reduce((acc, a) => acc + (a.sizeBytes ?? 0), 0) +
    stagedFiles.reduce((acc, f) => acc + f.sizeBytes, 0);

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || disabled) return;
    onAddFiles(Array.from(fileList));
    if (inputRef.current) {
      inputRef.current.value = '';
    }
  };

  const openStagedPreview = async (item: StagedTaskFile) => {
    const kind = getTaskAttachmentPreviewKind(item.extension, item.mimeType);
    if (!kind) return;

    if (kind === 'text') {
      setLocalPreview({
        fileName: item.fileName,
        fileExtension: item.extension,
        previewKind: 'text',
        objectUrl: null,
        textContent: null,
        loading: true,
        error: null,
      });
      try {
        const text = await item.file.text();
        setLocalPreview((prev) =>
          prev ? { ...prev, textContent: text, loading: false } : null
        );
      } catch {
        setLocalPreview((prev) =>
          prev
            ? {
                ...prev,
                loading: false,
                error: 'تعذر قراءة محتوى الملف النصي.',
              }
            : null
        );
      }
      return;
    }

    const url = URL.createObjectURL(item.file);
    setLocalPreview({
      fileName: item.fileName,
      fileExtension: item.extension,
      previewKind: kind,
      objectUrl: url,
      textContent: null,
      loading: false,
      error: null,
    });
  };

  const closeStagedPreview = () => {
    if (localPreview?.objectUrl) {
      URL.revokeObjectURL(localPreview.objectUrl);
    }
    setLocalPreview(null);
  };

  return (
    <div className="space-y-3 pt-2 border-t border-[#E2E8F0]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold text-[#102A43] m-0 flex items-center gap-1.5">
            <i className="bi bi-paperclip text-[#0F766E]" aria-hidden="true" />
            <span>الملفات المرفقة بالمهمة</span>
          </h3>
          <p className="text-xs text-[#64748B] mt-1 mb-0 leading-relaxed">
            يمكنك إرفاق ملفات تساعد المعلم أو الخبير على فهم المهمة ومعرفة المحتوى أو المواد التي تريد منه الشرح منها.
          </p>
        </div>
        <div className="text-[11px] font-mono-num text-[#64748B] shrink-0">
          {totalCount} / {MAX_TASK_ATTACHMENTS_COUNT} ملفات · {formatFileSizeAr(totalBytes)} /{' '}
          {formatFileSizeAr(MAX_TASK_ATTACHMENTS_TOTAL_BYTES)}
        </div>
      </div>

      {errorMessage && (
        <StateBanner
          variant="error"
          message={errorMessage}
          onDismiss={onDismissMessages}
        />
      )}

      {successMessage && (
        <StateBanner
          variant="success"
          message={successMessage}
          onDismiss={onDismissMessages}
        />
      )}

      {/* Drag & Drop + File Picker */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (!disabled) {
            handleFilesSelected(e.dataTransfer.files);
          }
        }}
        className={`rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
          isDragging
            ? 'border-[#0F766E] bg-[#E8F8F5]/70'
            : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#247BA0]'
        } ${disabled ? 'opacity-60 pointer-events-none' : ''}`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={TASK_ATTACHMENT_ACCEPT_ATTR}
          disabled={disabled}
          onChange={(e) => handleFilesSelected(e.target.files)}
          className="sr-only"
          aria-label="الملفات المرفقة بالمهمة"
          data-testid="task-attachments-input"
        />

        <div className="space-y-2">
          <div className="w-10 h-10 rounded-full bg-white border border-[#DCE5F0] text-[#0F766E] mx-auto flex items-center justify-center">
            <i className="bi bi-cloud-arrow-up text-lg" aria-hidden="true" />
          </div>
          <div className="text-xs sm:text-sm font-semibold text-[#102A43]">
            اسحب الملفات وأفلتها هنا أو اخترها من جهازك
          </div>
          <div className="text-[11px] text-[#64748B]">
            الصيغ المدعومة: PDF، DOC، DOCX، PPT، PPTX، XLS، XLSX، TXT، JPG، PNG، ZIP (بحد أقصى 10 ميجابايت للملف)
          </div>
          <div className="pt-1">
            <button
              type="button"
              disabled={disabled || totalCount >= MAX_TASK_ATTACHMENTS_COUNT}
              onClick={() => inputRef.current?.click()}
              className="btn-jusoor-outline px-3.5 py-1.5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <i className="bi bi-plus-circle" aria-hidden="true" />
              <span>
                {totalCount > 0 ? 'إضافة المزيد من الملفات' : 'اختيار ملفات للإرفاق'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Upload Progress Indicator */}
      {uploadProgress && (
        <div
          className="rounded-xl border border-[#99E2D8] bg-[#E8F8F5] p-3 space-y-1.5"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-[#0B4F4A]">
            <span className="truncate">
              جارٍ رفع الملف ({uploadProgress.currentIndex} من {uploadProgress.total}):{' '}
              {uploadProgress.currentFileName}
            </span>
            <span className="font-mono-num shrink-0">{uploadProgress.percent}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-white overflow-hidden border border-[#99E2D8]">
            <div
              className="h-full bg-[#0F766E] transition-all duration-150"
              style={{ width: `${uploadProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* Existing Saved Attachments (Edit Mode) */}
      {existingAttachments.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-bold text-[#102A43]">
            المرفقات المحفوظة حالياً ({existingAttachments.length})
          </div>
          <div className="space-y-2">
            {existingAttachments.map((att) => {
              const ext = (
                att.fileExtension ||
                getTaskAttachmentExtension(att.fileName) ||
                ''
              ).toLowerCase();
              const visual = getTaskAttachmentVisualInfo(ext, att.mimeType);
              const canPreview =
                att.isPreviewable ?? isPreviewableTaskAttachment(ext, att.mimeType);

              return (
                <div
                  key={att.id}
                  className="jusoor-subcard p-2.5 sm:p-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div
                      className={`w-9 h-9 rounded-lg border ${visual.bgClass} ${visual.borderClass} flex items-center justify-center shrink-0`}
                    >
                      <i
                        className={`bi ${visual.iconClass} ${visual.colorClass} text-base`}
                        aria-hidden="true"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div
                        className="text-xs sm:text-sm font-semibold text-[#102A43] truncate"
                        title={att.fileName}
                      >
                        {att.fileName}
                      </div>
                      <div className="text-[11px] text-[#64748B] flex flex-wrap items-center gap-2">
                        <span className="font-mono-num font-bold uppercase">
                          {visual.badgeText}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">
                          {formatFileSizeAr(att.sizeBytes)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {canPreview && onPreviewExistingAttachment && (
                      <button
                        type="button"
                        onClick={() => onPreviewExistingAttachment(att)}
                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-[#DCE5F0] bg-white text-[#247BA0] hover:bg-[#EEF4FA] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <i className="bi bi-eye" aria-hidden="true" />
                        <span>معاينة</span>
                      </button>
                    )}
                    {onDeleteExistingAttachment && (
                      <button
                        type="button"
                        disabled={disabled || deletingAttachmentId === att.id}
                        onClick={() => onDeleteExistingAttachment(att.id)}
                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <i className="bi bi-trash3" aria-hidden="true" />
                        <span>
                          {deletingAttachmentId === att.id ? 'جارٍ الحذف...' : 'حذف'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Staged Selected Files (Create Mode) */}
      {stagedFiles.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-bold text-[#102A43]">
            الملفات المختارة للإرفاق ({stagedFiles.length})
          </div>
          <div className="space-y-2">
            {stagedFiles.map((item) => {
              const visual = getTaskAttachmentVisualInfo(
                item.extension,
                item.mimeType
              );
              const canPreview = isPreviewableTaskAttachment(
                item.extension,
                item.mimeType
              );

              return (
                <div
                  key={item.localId}
                  className="jusoor-subcard p-2.5 sm:p-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div
                      className={`w-9 h-9 rounded-lg border ${visual.bgClass} ${visual.borderClass} flex items-center justify-center shrink-0`}
                    >
                      <i
                        className={`bi ${visual.iconClass} ${visual.colorClass} text-base`}
                        aria-hidden="true"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div
                        className="text-xs sm:text-sm font-semibold text-[#102A43] truncate"
                        title={item.fileName}
                      >
                        {item.fileName}
                      </div>
                      <div className="text-[11px] text-[#64748B] flex flex-wrap items-center gap-2">
                        <span className="font-mono-num font-bold uppercase">
                          {visual.badgeText}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">
                          {formatFileSizeAr(item.sizeBytes)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {canPreview && (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => openStagedPreview(item)}
                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-[#DCE5F0] bg-white text-[#247BA0] hover:bg-[#EEF4FA] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <i className="bi bi-eye" aria-hidden="true" />
                        <span>معاينة</span>
                      </button>
                    )}
                    {onRemoveStagedFile && (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => onRemoveStagedFile(item.localId)}
                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <i className="bi bi-x-circle" aria-hidden="true" />
                        <span>إزالة</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {localPreview && (
        <TaskAttachmentPreviewModal
          isOpen={Boolean(localPreview)}
          fileName={localPreview.fileName}
          fileExtension={localPreview.fileExtension}
          previewKind={localPreview.previewKind}
          objectUrl={localPreview.objectUrl}
          textContent={localPreview.textContent}
          loading={localPreview.loading}
          error={localPreview.error}
          onClose={closeStagedPreview}
        />
      )}
    </div>
  );
}
