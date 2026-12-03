import React, { useEffect, useRef, useState } from 'react';
import {
  classifyMessageAttachmentKind,
  formatFileSizeAr,
  getTaskAttachmentExtension,
  getTaskAttachmentVisualInfo,
  MAX_MESSAGE_ATTACHMENTS_COUNT,
  MESSAGE_FILE_ACCEPT_ATTR,
  MESSAGE_IMAGE_ACCEPT_ATTR,
  MESSAGE_VIDEO_ACCEPT_ATTR,
  validateMessageAttachmentMeta,
  type MessageAttachmentKind,
} from '../../lib/api';

export interface StagedMessageFile {
  id: string;
  file: File;
  kind: MessageAttachmentKind;
  extension: string;
  previewUrl: string | null;
  status: 'READY' | 'UPLOADING' | 'UPLOADED' | 'FAILED';
  progress: number;
  errorMessage?: string | null;
}

interface MessageComposerProps {
  disabled?: boolean;
  sending: boolean;
  body: string;
  onBodyChange: (value: string) => void;
  stagedFiles: StagedMessageFile[];
  onAddFiles: (files: File[]) => void;
  onRemoveStagedFile: (id: string) => void;
  onRetryFailed: () => void;
  onSubmit: (e: React.FormEvent) => void;
  composerError: string | null;
  onDismissError: () => void;
}

export function MessageComposer({
  disabled = false,
  sending,
  body,
  onBodyChange,
  stagedFiles,
  onAddFiles,
  onRemoveStagedFile,
  onRetryFailed,
  onSubmit,
  composerError,
  onDismissError,
}: MessageComposerProps) {
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    return () => {
      // Preview URLs are cleaned up by the parent when removing or resetting,
      // so nothing extra needed here.
    };
  }, []);

  const handleFileList = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    onAddFiles(Array.from(list));
    setAttachMenuOpen(false);
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    if (!disabled && !sending) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (disabled || sending) return;
    handleFileList(e.dataTransfer?.files || null);
  };

  const hasFailedUploads = stagedFiles.some((f) => f.status === 'FAILED');
  const canSend =
    !disabled &&
    !sending &&
    (body.trim().length > 0 || stagedFiles.length > 0);

  return (
    <form
      onSubmit={onSubmit}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      data-testid="message-composer-form"
      className={`pt-3 mt-3 border-t border-[#DCE5F0] space-y-2.5 rounded-xl transition-colors ${
        isDragging ? 'bg-[#E8F8F5]/70 ring-2 ring-[#20B8A6] p-2.5' : ''
      }`}
    >
      {composerError && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-sm flex items-center justify-between gap-2"
        >
          <span>{composerError}</span>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="إغلاق التنبيه"
            className="text-[#991B1B] hover:opacity-75 cursor-pointer"
          >
            <i className="bi bi-x-lg" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Staged Files Preview Bar */}
      {stagedFiles.length > 0 && (
        <div
          data-testid="staged-attachments-list"
          className="p-3 rounded-xl bg-[#F8FBFF] border border-[#DCE5F0] space-y-2"
        >
          <div className="flex items-center justify-between text-sm text-[#64748B]">
            <span className="font-bold text-[#102A43]">
              مرفقات جاهزة للإرسال ({stagedFiles.length}/{MAX_MESSAGE_ATTACHMENTS_COUNT})
            </span>
            {hasFailedUploads && !sending && (
              <button
                type="button"
                onClick={onRetryFailed}
                className="text-[#B45309] font-bold hover:underline cursor-pointer inline-flex items-center gap-1"
              >
                <i className="bi bi-arrow-clockwise" aria-hidden="true" />
                <span>إعادة محاولة المرفقات المتعثرة</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {stagedFiles.map((item) => {
              const visual = getTaskAttachmentVisualInfo(
                item.extension,
                item.file.type
              );
              return (
                <div
                  key={item.id}
                  data-testid={`staged-attachment-${item.id}`}
                  className={`rounded-lg border p-2 flex items-center gap-2 max-w-full sm:max-w-[260px] bg-white ${
                    item.status === 'FAILED'
                      ? 'border-[#FCA5A5] bg-[#FEF2F2]'
                      : 'border-[#DCE5F0]'
                  }`}
                >
                  {item.kind === 'IMAGE' && item.previewUrl ? (
                    <img
                      src={item.previewUrl}
                      alt={item.file.name}
                      className="w-10 h-10 rounded object-cover border border-[#DCE5F0] shrink-0"
                    />
                  ) : (
                    <div
                      className={`w-10 h-10 rounded border ${visual.bgClass} ${visual.borderClass} flex items-center justify-center shrink-0`}
                    >
                      <i
                        className={`bi ${
                          item.kind === 'VIDEO'
                            ? 'bi-camera-video-fill text-[#247BA0]'
                            : `${visual.iconClass} ${visual.colorClass}`
                        } text-base`}
                        aria-hidden="true"
                      />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div
                      className="text-sm font-bold text-[#102A43] truncate"
                      title={item.file.name}
                    >
                      {item.file.name}
                    </div>
                    <div className="text-sm text-[#64748B] font-mono-num">
                      {formatFileSizeAr(item.file.size)}
                      {item.status === 'UPLOADING' && ` · ${item.progress}%`}
                      {item.status === 'UPLOADED' && ' · تم الرفع'}
                    </div>
                    {item.status === 'UPLOADING' && (
                      <div className="h-1 bg-[#E2E8F0] rounded-full overflow-hidden mt-1">
                        <div
                          className="h-full bg-[#20B8A6] transition-all"
                          style={{ width: `${item.progress}%` }}
                        />
                      </div>
                    )}
                    {item.status === 'FAILED' && item.errorMessage && (
                      <div className="text-sm text-[#991B1B] mt-0.5 truncate" title={item.errorMessage}>
                        {item.errorMessage}
                      </div>
                    )}
                  </div>

                  {!sending && (
                    <button
                      type="button"
                      onClick={() => onRemoveStagedFile(item.id)}
                      aria-label={`إزالة ${item.file.name}`}
                      className="w-7 h-7 rounded-md text-[#64748B] hover:bg-[#FEE2E2] hover:text-[#991B1B] inline-flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <i className="bi bi-x" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Explicit Attachment Picker Actions */}
      {attachMenuOpen && (
        <div
          role="region"
          aria-label="خيارات الإرفاق"
          className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-[#F8FBFF] border border-[#DCE5F0]"
        >
          <button
            type="button"
            disabled={disabled || sending}
            onClick={() => fileInputRef.current?.click()}
            className="btn-jusoor-outline px-3 py-1.5 text-sm inline-flex items-center gap-1.5 cursor-pointer bg-white"
          >
            <i className="bi bi-file-earmark-arrow-up text-[#247BA0]" aria-hidden="true" />
            <span>إرفاق ملف (PDF / مستند)</span>
          </button>
          <button
            type="button"
            disabled={disabled || sending}
            onClick={() => imageInputRef.current?.click()}
            className="btn-jusoor-outline px-3 py-1.5 text-sm inline-flex items-center gap-1.5 cursor-pointer bg-white"
          >
            <i className="bi bi-image text-[#0F766E]" aria-hidden="true" />
            <span>إرفاق صورة</span>
          </button>
          <button
            type="button"
            disabled={disabled || sending}
            onClick={() => videoInputRef.current?.click()}
            className="btn-jusoor-outline px-3 py-1.5 text-sm inline-flex items-center gap-1.5 cursor-pointer bg-white"
          >
            <i className="bi bi-camera-video text-[#7C3AED]" aria-hidden="true" />
            <span>إرفاق فيديو (MP4 / WebM)</span>
          </button>
          <span className="text-sm text-[#64748B] ms-auto">
            أو اسحب الملفات وأفلتها هنا
          </span>
        </div>
      )}

      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={MESSAGE_FILE_ACCEPT_ATTR}
        aria-label="اختيار ملفات للإرفاق"
        className="hidden"
        onChange={(e) => {
          handleFileList(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        multiple
        accept={MESSAGE_IMAGE_ACCEPT_ATTR}
        aria-label="اختيار صور للإرفاق"
        className="hidden"
        onChange={(e) => {
          handleFileList(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={videoInputRef}
        type="file"
        multiple
        accept={MESSAGE_VIDEO_ACCEPT_ATTR}
        aria-label="اختيار فيديو للإرفاق"
        className="hidden"
        onChange={(e) => {
          handleFileList(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Input Row */}
      <div className="flex items-end gap-2">
        <button
          type="button"
          disabled={disabled || sending}
          onClick={() => setAttachMenuOpen((prev) => !prev)}
          aria-expanded={attachMenuOpen}
          aria-label="إرفاق ملف أو صورة أو فيديو"
          title="إرفاق ملف أو صورة أو فيديو"
          className={`w-10 h-10 rounded-xl border inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
            attachMenuOpen
              ? 'bg-[#E8F8F5] border-[#20B8A6] text-[#0F766E]'
              : 'bg-white border-[#DCE5F0] text-[#475569] hover:bg-[#F8FBFF]'
          }`}
        >
          <i className="bi bi-paperclip text-lg" aria-hidden="true" />
        </button>

        <textarea
          rows={2}
          disabled={disabled || sending}
          value={body}
          onChange={(e) => onBodyChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (canSend) {
                e.currentTarget.form?.requestSubmit();
              }
            }
          }}
          placeholder={
            stagedFiles.length > 0
              ? 'أضف تعليقاً أو رابطاً (اختياري)...'
              : 'اكتب رسالتك أو الصق رابطاً (https://)...'
          }
          aria-label="نص الرسالة"
          className="jusoor-textarea flex-1 px-3.5 py-2.5 text-[15px] resize-none"
        />

        <button
          type="submit"
          disabled={!canSend}
          aria-label="إرسال الرسالة"
          className="btn-jusoor-primary px-4 h-11 text-[15px] inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
        >
          <i className="bi bi-send" aria-hidden="true" />
          <span>{sending ? 'جارٍ الإرسال...' : 'إرسال'}</span>
        </button>
      </div>
    </form>
  );
}

export function createStagedMessageFiles(
  incomingFiles: File[],
  existing: StagedMessageFile[]
): { accepted: StagedMessageFile[]; errors: string[] } {
  const accepted: StagedMessageFile[] = [];
  const errors: string[] = [];

  let count = existing.length;
  let totalBytes = existing.reduce((sum, s) => sum + s.file.size, 0);

  for (const file of incomingFiles) {
    const check = validateMessageAttachmentMeta({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      existingCount: count,
      existingTotalBytes: totalBytes,
    });

    if (!check.valid || !check.extension) {
      errors.push(`${file.name}: ${check.error || 'ملف غير صالح.'}`);
      continue;
    }

    const ext = check.extension || getTaskAttachmentExtension(file.name);
    const kind =
      check.attachmentKind || classifyMessageAttachmentKind(ext, file.type);
    const previewUrl = kind === 'IMAGE' ? URL.createObjectURL(file) : null;

    accepted.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      kind,
      extension: ext,
      previewUrl,
      status: 'READY',
      progress: 0,
      errorMessage: null,
    });

    count += 1;
    totalBytes += file.size;
  }

  return { accepted, errors };
}
