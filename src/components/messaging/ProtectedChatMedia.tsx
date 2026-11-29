import { useEffect, useRef, useState, useCallback } from 'react';
import {
  fetchProtectedTaskAttachmentBlob,
  formatFileSizeAr,
  getTaskAttachmentVisualInfo,
  triggerBlobFileDownload,
  type MessageAttachmentItem,
} from '../../lib/api';

interface ProtectedChatAttachmentCardProps {
  attachment: MessageAttachmentItem;
  isMine: boolean;
  onOpenImageLightbox: (attachment: MessageAttachmentItem, objectUrl: string) => void;
}

export function ProtectedChatAttachmentCard({
  attachment,
  isMine,
  onOpenImageLightbox,
}: ProtectedChatAttachmentCardProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loadingMedia, setLoadingMedia] = useState(
    attachment.attachmentKind === 'IMAGE' || attachment.attachmentKind === 'VIDEO'
  );
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const activeUrlRef = useRef<string | null>(null);

  const loadProtectedPreview = useCallback(async () => {
    if (
      attachment.attachmentKind !== 'IMAGE' &&
      attachment.attachmentKind !== 'VIDEO'
    ) {
      return;
    }
    setLoadingMedia(true);
    setMediaError(null);
    try {
      const { blob } = await fetchProtectedTaskAttachmentBlob(
        attachment.downloadUrl,
        'preview'
      );
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
      }
      const nextUrl = URL.createObjectURL(blob);
      activeUrlRef.current = nextUrl;
      setObjectUrl(nextUrl);
    } catch (err) {
      setMediaError(
        err instanceof Error ? err.message : 'تعذر تحميل المعاينة المحمية.'
      );
    } finally {
      setLoadingMedia(false);
    }
  }, [attachment.downloadUrl, attachment.attachmentKind]);

  useEffect(() => {
    void loadProtectedPreview();
    return () => {
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
    };
  }, [loadProtectedPreview]);

  const handleDownload = async () => {
    setDownloading(true);
    setMediaError(null);
    try {
      const { blob } = await fetchProtectedTaskAttachmentBlob(
        attachment.downloadUrl,
        'download'
      );
      triggerBlobFileDownload(blob, attachment.fileName);
    } catch (err) {
      setMediaError(
        err instanceof Error ? err.message : 'تعذر تحميل المرفق.'
      );
    } finally {
      setDownloading(false);
    }
  };

  const ext = (attachment.fileExtension || '').toLowerCase();
  const visual = getTaskAttachmentVisualInfo(ext, attachment.mimeType);

  if (attachment.attachmentKind === 'IMAGE') {
    return (
      <div
        data-testid={`chat-image-attachment-${attachment.id}`}
        className={`rounded-xl overflow-hidden border ${
          isMine
            ? 'border-white/20 bg-white/10'
            : 'border-[#DCE5F0] bg-white'
        }`}
      >
        {loadingMedia ? (
          <div className="h-40 w-full flex items-center justify-center gap-2 text-xs text-[#64748B] bg-[#F8FBFF]">
            <span className="spinner-border spinner-border-sm text-[#0F766E]" />
            <span>جارٍ تحميل الصورة...</span>
          </div>
        ) : mediaError || !objectUrl ? (
          <div className="p-3 text-xs bg-[#FEF2F2] text-[#991B1B] space-y-2">
            <div>{mediaError || 'تعذر عرض الصورة.'}</div>
            <button
              type="button"
              onClick={() => void loadProtectedPreview()}
              className="btn-jusoor-outline px-2.5 py-1 text-[11px] cursor-pointer bg-white"
            >
              إعادة التحميل
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onOpenImageLightbox(attachment, objectUrl)}
            aria-label={`تكبير الصورة ${attachment.fileName}`}
            className="block w-full p-1 border-0 bg-[#F8FBFF]/80 cursor-zoom-in text-center"
          >
            <img
              src={objectUrl}
              alt={attachment.fileName}
              className="max-w-full max-h-60 w-auto mx-auto rounded-lg object-contain block"
            />
          </button>
        )}

        <div
          className={`px-2.5 py-2 flex items-center justify-between gap-2 text-[11px] ${
            isMine ? 'text-[#E2E8F0]' : 'text-[#475569]'
          }`}
        >
          <span className="truncate font-semibold" title={attachment.fileName}>
            {attachment.fileName} · {formatFileSizeAr(attachment.fileSize)}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {objectUrl && (
              <button
                type="button"
                onClick={() => onOpenImageLightbox(attachment, objectUrl)}
                aria-label={`معاينة ${attachment.fileName}`}
                className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                  isMine
                    ? 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                    : 'border-[#DCE5F0] bg-[#F8FBFF] text-[#102A43] hover:bg-[#EEF4FA]'
                }`}
              >
                <i className="bi bi-arrows-fullscreen" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownload()}
              aria-label={`تحميل ${attachment.fileName}`}
              className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                isMine
                  ? 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                  : 'border-[#DCE5F0] bg-[#F8FBFF] text-[#102A43] hover:bg-[#EEF4FA]'
              }`}
            >
              <i className="bi bi-download" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (attachment.attachmentKind === 'VIDEO') {
    return (
      <div
        data-testid={`chat-video-attachment-${attachment.id}`}
        className={`rounded-xl overflow-hidden border ${
          isMine
            ? 'border-white/20 bg-white/10'
            : 'border-[#DCE5F0] bg-white'
        }`}
      >
        {loadingMedia ? (
          <div className="h-44 w-full flex items-center justify-center gap-2 text-xs text-[#64748B] bg-[#F8FBFF]">
            <span className="spinner-border spinner-border-sm text-[#0F766E]" />
            <span>جارٍ تجهيز مشغل الفيديو...</span>
          </div>
        ) : mediaError || !objectUrl ? (
          <div className="p-3 text-xs bg-[#FEF2F2] text-[#991B1B] space-y-2">
            <div>{mediaError || 'تعذر تشغيل الفيديو داخل المتصفح.'}</div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void loadProtectedPreview()}
                className="btn-jusoor-outline px-2.5 py-1 text-[11px] cursor-pointer bg-white"
              >
                إعادة المحاولة
              </button>
              <button
                type="button"
                disabled={downloading}
                onClick={() => void handleDownload()}
                className="btn-jusoor-primary px-2.5 py-1 text-[11px] cursor-pointer"
              >
                تحميل الفيديو
              </button>
            </div>
          </div>
        ) : (
          <video
            controls
            preload="metadata"
            src={objectUrl}
            aria-label={`تشغيل الفيديو ${attachment.fileName}`}
            className="w-full max-h-64 bg-black block"
          />
        )}

        <div
          className={`px-2.5 py-2 flex items-center justify-between gap-2 text-[11px] ${
            isMine ? 'text-[#E2E8F0]' : 'text-[#475569]'
          }`}
        >
          <span className="truncate font-semibold" title={attachment.fileName}>
            <i className="bi bi-camera-video-fill me-1" aria-hidden="true" />
            {attachment.fileName} · {formatFileSizeAr(attachment.fileSize)}
          </span>
          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleDownload()}
            aria-label={`تحميل الفيديو ${attachment.fileName}`}
            className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 ${
              isMine
                ? 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                : 'border-[#DCE5F0] bg-[#F8FBFF] text-[#102A43] hover:bg-[#EEF4FA]'
            }`}
          >
            <i className="bi bi-download" aria-hidden="true" />
            <span>{downloading ? '...' : 'تحميل'}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid={`chat-file-attachment-${attachment.id}`}
      className="rounded-xl border border-[#DCE5F0] bg-white text-[#102A43] p-2.5 flex items-center justify-between gap-2.5"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className={`w-9 h-9 rounded-lg border ${visual.bgClass} ${visual.borderClass} flex items-center justify-center shrink-0`}
        >
          <i
            className={`bi ${visual.iconClass} ${visual.colorClass} text-base`}
            aria-hidden="true"
          />
        </div>
        <div className="min-w-0">
          <div
            className="text-xs font-bold text-[#102A43] truncate"
            title={attachment.fileName}
          >
            {attachment.fileName}
          </div>
          <div className="text-[11px] text-[#64748B] flex items-center gap-1.5 font-mono-num">
            <span className="uppercase font-bold text-[#172B4D]">
              {visual.badgeText}
            </span>
            <span aria-hidden="true">·</span>
            <span>{formatFileSizeAr(attachment.fileSize)}</span>
          </div>
        </div>
      </div>

      <button
        type="button"
        disabled={downloading}
        onClick={() => void handleDownload()}
        aria-label={`تحميل ${attachment.fileName}`}
        className="btn-jusoor-outline px-2.5 py-1.5 text-[11px] inline-flex items-center gap-1 shrink-0 cursor-pointer"
      >
        <i className="bi bi-download" aria-hidden="true" />
        <span>{downloading ? 'جارٍ...' : 'تحميل'}</span>
      </button>
    </div>
  );
}

interface ChatImageLightboxModalProps {
  attachment: MessageAttachmentItem;
  objectUrl: string;
  onClose: () => void;
}

export function ChatImageLightboxModal({
  attachment,
  objectUrl,
  onClose,
}: ChatImageLightboxModalProps) {
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const { blob } = await fetchProtectedTaskAttachmentBlob(
        attachment.downloadUrl,
        'download'
      );
      triggerBlobFileDownload(blob, attachment.fileName);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B192C]/80 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`معاينة الصورة ${attachment.fileName}`}
      onClick={onClose}
    >
      <div
        className="jusoor-card max-w-3xl w-full p-4 space-y-3 bg-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 pb-2 border-b border-[#DCE5F0]">
          <div className="min-w-0">
            <div className="text-sm font-bold text-[#102A43] truncate">
              {attachment.fileName}
            </div>
            <div className="text-xs text-[#64748B] font-mono-num">
              {formatFileSizeAr(attachment.fileSize)}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownload()}
              className="btn-jusoor-primary px-3 py-1.5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <i className="bi bi-download" aria-hidden="true" />
              <span>{downloading ? 'جارٍ التحميل...' : 'تنزيل الصورة'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق المعاينة"
              className="w-8 h-8 rounded-lg border border-[#DCE5F0] text-[#475569] hover:bg-[#F1F5F9] inline-flex items-center justify-center cursor-pointer"
            >
              <i className="bi bi-x-lg" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="bg-[#0F172A] rounded-xl overflow-hidden flex items-center justify-center max-h-[75vh]">
          <img
            src={objectUrl}
            alt={attachment.fileName}
            className="max-w-full max-h-[72vh] object-contain"
          />
        </div>
      </div>
    </div>
  );
}
