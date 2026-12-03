import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  apiFetch,
  buildCheckoutPath,
  createIdempotencyKey,
  fetchProtectedTaskAttachmentBlob,
  formatFileSizeAr,
  formatVirtualCredits,
  getTaskAttachmentExtension,
  getTaskAttachmentPreviewKind,
  getTaskAttachmentVisualInfo,
  isPreviewableTaskAttachment,
  openTaskConversation,
  TASK_STATUS_LABELS_AR,
  triggerBlobFileDownload,
  uploadTaskAttachmentWithProgress,
  validateTaskAttachmentMeta,
  VIRTUAL_WALLET_SHORT_DISCLAIMER_AR,
  WALLET_PAYMENT_STATUS_LABELS_AR,
  type TaskAttachmentItem,
  type TaskAttachmentPreviewKind,
  type WalletDisputeItem,
  type WalletPaymentItem,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { PageHeader } from '../components/ui/PageHeader';
import { StateBanner } from '../components/ui/StateBanner';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton';
import { MotionModal } from '../components/ui/MotionPrimitives';
import { TaskAttachmentPreviewModal } from '../components/tasks/TaskAttachmentPreviewModal';
import { OpenDisputeModal } from '../components/wallet/OpenDisputeModal';
import {
  TaskAttachmentsField,
  type TaskAttachmentUploadProgress,
} from '../components/tasks/TaskAttachmentsField';

interface TaskDetailData {
  task: {
    id: number;
    studentUserId: number;
    studentName: string;
    categoryId: number;
    categoryNameAr: string;
    fieldId: number;
    fieldNameAr: string;
    title: string;
    description: string;
    requiredSkills: string;
    budget: string;
    expectedDuration: string;
    preferredMethod: string;
    deadline: string;
    status: string;
    acceptedOfferId: number | null;
  };
  offers: Array<{
    id: number;
    teacherUserId: number;
    teacherName: string;
    proposal: string;
    proposedPrice: string;
    expectedDuration: string;
    deliveryMethod: string;
    additionalNotes: string | null;
    status: string;
    providerHeadline: string | null;
    providerRating: string | null;
    providerVerified: string | null;
  }>;
  attachments: TaskAttachmentItem[];
  attachmentsCount: number;
  canAccessAttachments: boolean;
  canManageAttachments: boolean;
  conversationId?: number | null;
  deliverables: Array<{
    id: number;
    summary: string;
    deliverableUrl: string | null;
    submittedByName: string;
    createdAt: string;
  }>;
  history: Array<{
    id: number;
    fromStatus: string;
    toStatus: string;
    note: string | null;
    changedByName: string;
    createdAt: string;
  }>;
  acceptedPayment?: WalletPaymentItem | null;
  activeDispute?: WalletDisputeItem | null;
}

const LIFECYCLE_STEPS = [
  { code: 'OPEN', label: 'مفتوحة' },
  { code: 'OFFERS_RECEIVED', label: 'استلام العروض' },
  { code: 'OFFER_ACCEPTED', label: 'قبول عرض' },
  { code: 'IN_PROGRESS', label: 'قيد التنفيذ' },
  { code: 'DELIVERED', label: 'التسليم' },
  { code: 'COMPLETED', label: 'مكتملة' },
];

export function TaskDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, taxonomy, openAuthModal, locale, refreshUser } = useAuth();
  const { showToast } = useToast();
  const isAr = locale === 'ar';
  const [data, setData] = useState<TaskDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [disputeModalOpen, setDisputeModalOpen] = useState(false);
  const [openingConvKey, setOpeningConvKey] = useState<string | null>(null);
  const [highlightedSection, setHighlightedSection] = useState<string | null>(null);
  const [highlightedOfferId, setHighlightedOfferId] = useState<number | null>(null);

  const lifecycleSectionRef = useRef<HTMLElement | null>(null);
  const offersSectionRef = useRef<HTMLElement | null>(null);
  const deliverablesSectionRef = useRef<HTMLDivElement | null>(null);

  // Offer submission form
  const [proposal, setProposal] = useState('');
  const [proposedPrice, setProposedPrice] = useState('40');
  const [offerDuration, setOfferDuration] = useState('جلستان');
  const [additionalNotes, setAdditionalNotes] = useState('');

  // Deliverable & review
  const [deliverableSummary, setDeliverableSummary] = useState('');
  const [deliverableUrl, setDeliverableUrl] = useState('');
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');

  // Attachments download & preview state
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const [previewState, setPreviewState] = useState<{
    attachment: TaskAttachmentItem;
    previewKind: TaskAttachmentPreviewKind;
    objectUrl: string | null;
    textContent: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  // Edit task & manage attachments modal state
  const [showEditModal, setShowEditModal] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editCategoryId, setEditCategoryId] = useState('');
  const [editFieldId, setEditFieldId] = useState('');
  const [editRequiredSkills, setEditRequiredSkills] = useState('');
  const [editBudget, setEditBudget] = useState('');
  const [editExpectedDuration, setEditExpectedDuration] = useState('');
  const [editPreferredMethod, setEditPreferredMethod] = useState('ONLINE');
  const [editDeadline, setEditDeadline] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editModalError, setEditModalError] = useState<string | null>(null);
  const [editAttachmentError, setEditAttachmentError] = useState<string | null>(null);
  const [editAttachmentSuccess, setEditAttachmentSuccess] = useState<string | null>(null);
  const [editUploadProgress, setEditUploadProgress] =
    useState<TaskAttachmentUploadProgress | null>(null);
  const [deletingAttachmentId, setDeletingAttachmentId] = useState<number | null>(null);

  const loadTask = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<TaskDetailData>(`/api/tasks/${id}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل المهمة');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadTask();
  }, [loadTask, user?.id]);

  useEffect(() => {
    if (loading || !data) return;
    const focus = searchParams.get('focus');
    const offerIdParam = Number(searchParams.get('offerId'));
    if (!focus && (!Number.isInteger(offerIdParam) || offerIdParam <= 0)) return;

    let targetEl: HTMLElement | null = null;
    if (focus === 'offers' || (Number.isInteger(offerIdParam) && offerIdParam > 0)) {
      setHighlightedSection('offers');
      if (Number.isInteger(offerIdParam) && offerIdParam > 0) {
        setHighlightedOfferId(offerIdParam);
        targetEl = document.querySelector(`[data-offer-id="${offerIdParam}"]`);
      }
      if (!targetEl) targetEl = offersSectionRef.current;
    } else if (focus === 'deliverables') {
      setHighlightedSection('deliverables');
      targetEl = deliverablesSectionRef.current || lifecycleSectionRef.current;
    } else if (focus === 'status') {
      setHighlightedSection('status');
      targetEl = lifecycleSectionRef.current;
    }

    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    const timer = window.setTimeout(() => {
      setHighlightedSection(null);
      setHighlightedOfferId(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [loading, data, searchParams]);

  const handleOpenTaskConversation = async (
    teacherUserId?: number,
    key = 'main'
  ) => {
    if (!data) return;
    if (!user) {
      openAuthModal();
      return;
    }
    setError(null);
    setOpeningConvKey(key);
    try {
      const res = await openTaskConversation(data.task.id, teacherUserId);
      navigate(`/messages/${res.conversation.id}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر فتح المحادثة المرتبطة بالمهمة.'
      );
    } finally {
      setOpeningConvKey(null);
    }
  };

  useEffect(() => {
    return () => {
      if (previewObjectUrlRef.current) {
        URL.revokeObjectURL(previewObjectUrlRef.current);
        previewObjectUrlRef.current = null;
      }
    };
  }, []);

  const closePreviewModal = () => {
    if (previewObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }
    setPreviewState(null);
  };

  const handleDownloadAttachment = async (att: TaskAttachmentItem) => {
    setError(null);
    setDownloadingId(att.id);
    try {
      const { blob } = await fetchProtectedTaskAttachmentBlob(
        att.downloadUrl,
        'download'
      );
      triggerBlobFileDownload(blob, att.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الملف المرفق.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handlePreviewAttachment = async (att: TaskAttachmentItem) => {
    const ext = (
      att.fileExtension ||
      getTaskAttachmentExtension(att.fileName) ||
      ''
    ).toLowerCase();
    const kind = getTaskAttachmentPreviewKind(ext, att.mimeType);
    if (!kind) return;

    if (previewObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }

    setPreviewState({
      attachment: att,
      previewKind: kind,
      objectUrl: null,
      textContent: null,
      loading: true,
      error: null,
    });

    try {
      const { blob } = await fetchProtectedTaskAttachmentBlob(
        att.downloadUrl,
        'preview'
      );
      if (kind === 'text') {
        const text = await blob.text();
        setPreviewState((prev) =>
          prev ? { ...prev, textContent: text, loading: false } : null
        );
      } else {
        const objUrl = URL.createObjectURL(blob);
        previewObjectUrlRef.current = objUrl;
        setPreviewState((prev) =>
          prev ? { ...prev, objectUrl: objUrl, loading: false } : null
        );
      }
    } catch (err) {
      setPreviewState((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              error:
                err instanceof Error
                  ? err.message
                  : 'تعذر تحميل معاينة الملف المرفق.',
            }
          : null
      );
    }
  };

  const openEditTaskModal = () => {
    if (!data) return;
    setEditTitle(data.task.title);
    setEditDescription(data.task.description);
    setEditCategoryId(String(data.task.categoryId));
    setEditFieldId(String(data.task.fieldId));
    setEditRequiredSkills(data.task.requiredSkills || '');
    setEditBudget(String(data.task.budget));
    setEditExpectedDuration(data.task.expectedDuration);
    setEditPreferredMethod(data.task.preferredMethod || 'ONLINE');
    setEditDeadline(data.task.deadline);
    setEditModalError(null);
    setEditAttachmentError(null);
    setEditAttachmentSuccess(null);
    setShowEditModal(true);
  };

  const handleSaveTaskEdits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setEditModalError(null);
    setSavingEdit(true);
    try {
      await apiFetch(`/api/tasks/${data.task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editTitle,
          description: editDescription,
          categoryId: Number(editCategoryId),
          fieldId: Number(editFieldId),
          requiredSkills: editRequiredSkills,
          budget: Number(editBudget),
          expectedDuration: editExpectedDuration,
          preferredMethod: editPreferredMethod,
          deadline: editDeadline,
        }),
      });
      setFeedback('تم تحديث بيانات المهمة بنجاح.');
      setShowEditModal(false);
      await loadTask();
    } catch (err) {
      setEditModalError(
        err instanceof Error ? err.message : 'تعذر حفظ تعديلات المهمة.'
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleUploadMoreAttachments = async (incomingFiles: File[]) => {
    if (!data) return;
    setEditAttachmentError(null);
    setEditAttachmentSuccess(null);

    const existingList = data.attachments || [];
    let runningCount = existingList.length;
    let runningBytes = existingList.reduce(
      (acc, a) => acc + (a.sizeBytes ?? 0),
      0
    );

    const validFiles: File[] = [];
    const validationErrors: string[] = [];

    for (const file of incomingFiles) {
      const check = validateTaskAttachmentMeta({
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        existingCount: runningCount,
        existingTotalBytes: runningBytes,
      });
      if (!check.valid) {
        validationErrors.push(`${file.name}: ${check.error || 'ملف غير صالح'}`);
        continue;
      }
      runningCount += 1;
      runningBytes += file.size;
      validFiles.push(file);
    }

    if (validFiles.length === 0) {
      if (validationErrors.length > 0) {
        setEditAttachmentError(validationErrors.join(' — '));
      }
      return;
    }

    let uploadedCount = 0;
    const uploadErrors = [...validationErrors];

    for (let i = 0; i < validFiles.length; i++) {
      const file = validFiles[i];
      setEditUploadProgress({
        currentIndex: i + 1,
        total: validFiles.length,
        percent: 0,
        currentFileName: file.name,
      });
      try {
        await uploadTaskAttachmentWithProgress(data.task.id, file, (pct) => {
          setEditUploadProgress({
            currentIndex: i + 1,
            total: validFiles.length,
            percent: pct,
            currentFileName: file.name,
          });
        });
        uploadedCount += 1;
      } catch (err) {
        uploadErrors.push(
          err instanceof Error
            ? `${file.name}: ${err.message}`
            : `${file.name}: تعذر رفع الملف`
        );
      }
    }

    setEditUploadProgress(null);
    if (uploadedCount > 0) {
      setEditAttachmentSuccess(`تم إرفاق ${uploadedCount} ملفات جديدة بنجاح.`);
      await loadTask();
    }
    if (uploadErrors.length > 0) {
      setEditAttachmentError(uploadErrors.join(' — '));
    }
  };

  const handleDeleteExistingAttachment = async (attachmentId: number) => {
    if (!data) return;
    setEditAttachmentError(null);
    setEditAttachmentSuccess(null);
    setDeletingAttachmentId(attachmentId);
    try {
      await apiFetch(`/api/tasks/${data.task.id}/attachments/${attachmentId}`, {
        method: 'DELETE',
      });
      setEditAttachmentSuccess('تم حذف المرفق من المهمة بنجاح.');
      await loadTask();
    } catch (err) {
      setEditAttachmentError(
        err instanceof Error ? err.message : 'تعذر حذف المرفق.'
      );
    } finally {
      setDeletingAttachmentId(null);
    }
  };

  const handleSubmitOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/tasks/${id}/offers`, {
        method: 'POST',
        body: JSON.stringify({
          proposal,
          proposedPrice: Number(proposedPrice),
          expectedDuration: offerDuration,
          deliveryMethod: 'ONLINE',
          additionalNotes,
        }),
      });
      setProposal('');
      setAdditionalNotes('');
      const msg = 'تم إرسال عرضك بنجاح إلى الطالب.';
      setFeedback(msg);
      showToast('success', msg);
      await loadTask();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'تعذر إرسال العرض';
      setError(errMsg);
      showToast('error', errMsg);
    }
  };

  const handleAcceptOffer = async (offerId: number, proposedPrice: string | number) => {
    if (!user) {
      openAuthModal();
      return;
    }
    if (data && Number(proposedPrice || 0) > 0) {
      navigate(
        buildCheckoutPath({
          type: 'TASK_OFFER',
          taskId: data.task.id,
          offerId,
        })
      );
      return;
    }
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/tasks/${id}/accept-offer/${offerId}`, {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey: createIdempotencyKey(`task-${id}-offer-${offerId}`),
        }),
      });
      const msg =
        'تم قبول العرض وفتح محادثة مباشرة مع المعلّم.';
      setFeedback(msg);
      showToast('success', msg);
      await loadTask();
      await refreshUser();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'تعذر قبول العرض';
      setError(errMsg);
      showToast('error', errMsg);
    }
  };

  const handleStatusChange = async (
    toStatus: string,
    extra?: { deliverableSummary?: string; deliverableUrl?: string }
  ) => {
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/tasks/${id}/status`, {
        method: 'POST',
        body: JSON.stringify({ toStatus, ...extra }),
      });
      const msg =
        toStatus === 'CANCELLED'
          ? 'تم إلغاء المهمة واسترداد الرصيد الافتراضي بالكامل إلى محفظتك.'
          : toStatus === 'COMPLETED'
          ? 'تم تأكيد استلام المخرجات وإتمام المهمة وتحرير المستحقات الافتراضية للمعلّم.'
          : `تم تحديث حالة المهمة إلى: ${TASK_STATUS_LABELS_AR[toStatus] || toStatus}`;
      setFeedback(msg);
      showToast('success', msg);
      setDeliverableSummary('');
      setDeliverableUrl('');
      await loadTask();
      await refreshUser();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'تعذر تحديث الحالة';
      setError(errMsg);
      showToast('error', errMsg);
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/api/tasks/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ rating: reviewRating, comment: reviewComment }),
      });
      setReviewComment('');
      const msg = 'تم حفظ تقييمك للمعلّم بنجاح.';
      setFeedback(msg);
      showToast('success', msg);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'تعذر حفظ التقييم';
      setError(errMsg);
      showToast('error', errMsg);
    }
  };

  if (loading) {
    return (
      <div className="container-xxl px-3 px-sm-4 py-5">
        <LoadingSkeleton variant="detail" count={1} />
      </div>
    );
  }

  if (!data) {
    return (
      <div>
        <PageHeader
          title={isAr ? 'المهمة غير موجودة' : 'Task Not Found'}
          breadcrumbs={[
            { label: isAr ? 'الرئيسية' : 'Home', to: '/' },
            { label: isAr ? 'سوق المهام' : 'Tasks', to: '/tasks' },
          ]}
        />
        <div className="container-xxl px-3 px-sm-4 py-5">
          <EmptyState
            icon="bi-briefcase"
            title={error || (isAr ? 'المهمة غير موجودة' : 'Task not found')}
            action={
              <Link to="/tasks" className="btn-jusoor-primary px-4 py-2.5 text-[15px]">
                {isAr ? 'العودة إلى سوق المهام' : 'Back to Tasks'}
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  const {
    task,
    offers,
    attachments = [],
    attachmentsCount = 0,
    canAccessAttachments = false,
    canManageAttachments = false,
    deliverables,
    history,
  } = data;
  const isOwner = user?.id === task.studentUserId;
  const acceptedOffer = offers.find((o) => o.id === task.acceptedOfferId);
  const isAcceptedTeacher = user?.id === acceptedOffer?.teacherUserId;
  const isProvider =
    user &&
    user.roles.some((r) => ['TEACHER', 'MENTOR', 'EXPERT', 'ADMIN'].includes(r));
  const alreadyOffered = offers.some((o) => o.teacherUserId === user?.id);
  const canOffer =
    isProvider &&
    !isOwner &&
    !alreadyOffered &&
    (task.status === 'OPEN' || task.status === 'OFFERS_RECEIVED');

  const currentStepIdx = LIFECYCLE_STEPS.findIndex((s) => s.code === task.status);
  const canOpenConversation = Boolean(
    user &&
      (data.conversationId ||
        isAcceptedTeacher ||
        (isOwner && (acceptedOffer || offers.length > 0)) ||
        (isProvider &&
          !isOwner &&
          (task.status === 'OPEN' ||
            task.status === 'OFFERS_RECEIVED' ||
            alreadyOffered)))
  );
  const primaryConversationLabel = isOwner
    ? acceptedOffer
      ? `فتح المحادثة مع المعلّم المعيّن (${acceptedOffer.teacherName})`
      : 'فتح المحادثة مع مقدّم العرض'
    : 'محادثة صاحب المهمة — فتح المحادثة';

  return (
    <div>
      <PageHeader
        kicker={`${task.categoryNameAr} · ${task.fieldNameAr}`}
        title={task.title}
        subtitle={`${isAr ? 'صاحب المهمة:' : 'Student:'} ${task.studentName} · ${isAr ? 'المدة:' : 'Duration:'} ${task.expectedDuration} · ${isAr ? 'الموعد النهائي:' : 'Deadline:'} ${task.deadline}`}
        breadcrumbs={[
          { label: isAr ? 'الرئيسية' : 'Home', to: '/' },
          { label: isAr ? 'سوق المهام' : 'Tasks', to: '/tasks' },
          { label: task.title },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            {canManageAttachments && (
              <button
                type="button"
                onClick={openEditTaskModal}
                className="btn-jusoor-outline px-4 py-2.5 text-[15px] inline-flex items-center gap-2 cursor-pointer"
              >
                <i className="bi bi-pencil-square" aria-hidden="true" />
                <span>تعديل المهمة والمرفقات</span>
              </button>
            )}
            <div className="jusoor-subcard px-4 py-2.5 text-end">
              <div className="text-sm text-[#64748B]">
                {isAr ? 'الميزانية التقديرية' : 'Budget'}
              </div>
              <div className="font-mono-num text-xl font-extrabold text-[#102A43]">
                {formatVirtualCredits(task.budget, locale)}
              </div>
            </div>
          </div>
        }
      />

      <div className="container-xxl px-3 px-sm-4 py-4 py-md-5 space-y-5">
        {feedback && (
          <StateBanner
            variant="success"
            message={feedback}
            onDismiss={() => setFeedback(null)}
          />
        )}
        {error && (
          <StateBanner
            variant="error"
            message={error}
            onDismiss={() => setError(null)}
          />
        )}

        {/* Task Overview & 6-Step Lifecycle Stepper */}
        <section className="jusoor-card p-4 p-sm-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-[#0F766E]">
              {TASK_STATUS_LABELS_AR[task.status] || task.status}
            </span>
            {task.requiredSkills && (
              <div className="text-sm text-[#64748B]">
                <span className="font-bold text-[#102A43]">المهارات المطلوبة: </span>
                {task.requiredSkills}
              </div>
            )}
          </div>

          <p className="text-[15px] sm:text-base text-[#172B4D] leading-relaxed whitespace-pre-line m-0">
            {task.description}
          </p>

          {canOpenConversation && (
            <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#F0FDFA] border border-[#99E2D8] rounded-xl p-4">
              <div className="space-y-1">
                <div className="text-[15px] font-bold text-[#0B4F4A]">
                  التواصل المباشر حول المهمة
                </div>
                <p className="text-sm text-[#475569] m-0 leading-relaxed">
                  تواصل مباشرةً لمناقشة التفاصيل وإرسال الملفات والصور والروابط في محادثة المهمة المخصصة.
                </p>
              </div>
              <button
                type="button"
                disabled={openingConvKey === 'main'}
                onClick={() =>
                  void handleOpenTaskConversation(
                    isOwner ? acceptedOffer?.teacherUserId : undefined,
                    'main'
                  )
                }
                data-testid="open-task-conversation-btn"
                className="px-5 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#0B5D56] text-white text-[15px] font-bold shadow-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 shrink-0 min-w-[200px]"
              >
                <i className="bi bi-chat-dots-fill text-base" aria-hidden="true" />
                <span>
                  {openingConvKey === 'main'
                    ? 'جارٍ فتح المحادثة...'
                    : primaryConversationLabel}
                </span>
              </button>
            </div>
          )}

          <div className="pt-4 border-t border-[#DCE5F0]">
            <div className="row g-2.5">
              {LIFECYCLE_STEPS.map((step, idx) => {
                const passed = currentStepIdx >= idx;
                return (
                  <div key={step.code} className="col-6 col-sm-4 col-lg-2">
                    <div
                      className={`p-3 rounded-xl border text-sm font-semibold flex items-center gap-2 ${
                        passed
                          ? 'bg-[#E8F8F5] border-[#99E2D8] text-[#0B4F4A]'
                          : 'bg-[#F5F8FC] border-[#DCE5F0] text-[#64748B]'
                      }`}
                    >
                      <i
                        className={`bi ${
                          passed
                            ? 'bi-check-circle-fill text-[#0F766E]'
                            : 'bi-clock text-[#64748B]'
                        } shrink-0`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{step.label}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Dedicated Task Attachments Section */}
        <section
          aria-labelledby="task-attachments-section-title"
          className="jusoor-card p-4 p-sm-5 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2
                id="task-attachments-section-title"
                className="jusoor-card-title text-[#102A43] m-0 flex items-center gap-2"
              >
                <i className="bi bi-paperclip text-[#0F766E]" aria-hidden="true" />
                <span>الملفات المرفقة بالمهمة</span>
                {attachmentsCount > 0 && (
                  <span className="text-sm font-mono-num font-bold text-[#0F766E] bg-[#E8F8F5] border border-[#99E2D8] px-2.5 py-0.5 rounded-lg">
                    {attachmentsCount}
                  </span>
                )}
              </h2>
              <p className="text-[15px] text-[#64748B] m-0 leading-relaxed">
                أرفق صاحب المهمة هذه الملفات لمساعدتك على فهم المطلوب وتحديد المواد التي يمكن الاعتماد عليها في الشرح.
              </p>
            </div>

            {canManageAttachments && (
              <button
                type="button"
                onClick={openEditTaskModal}
                className="btn-jusoor-outline px-3.5 py-2 text-[15px] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <i className="bi bi-plus-circle" aria-hidden="true" />
                <span>إضافة أو تعديل المرفقات</span>
              </button>
            )}
          </div>

          {!canAccessAttachments ? (
            <div className="jusoor-subcard p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-[15px] text-[#475569]">
                <i
                  className="bi bi-shield-lock text-[#247BA0] text-lg mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  {!user && attachmentsCount > 0
                    ? `تحتوي هذه المهمة على ${attachmentsCount} ملفات مرفقة. سجّل الدخول بحساب معلّم أو خبير لمعاينة وتحميل المرفقات.`
                    : 'مرفقات هذه المهمة متاحة فقط لصاحب المهمة والمعلّمين أو الخبراء المصرح لهم.'}
                </span>
              </div>
              {!user && (
                <button
                  type="button"
                  onClick={openAuthModal}
                  className="btn-jusoor-navy px-4 py-2 text-[15px] cursor-pointer shrink-0"
                >
                  تسجيل الدخول
                </button>
              )}
            </div>
          ) : attachments.length === 0 ? (
            <div className="jusoor-subcard p-4 text-center text-[15px] text-[#64748B]">
              لا توجد ملفات مرفقة بهذه المهمة.
            </div>
          ) : (
            <div className="row g-3">
              {attachments.map((att) => {
                const ext = (
                  att.fileExtension ||
                  getTaskAttachmentExtension(att.fileName) ||
                  ''
                ).toLowerCase();
                const visual = getTaskAttachmentVisualInfo(ext, att.mimeType);
                const canPreview =
                  att.isPreviewable ??
                  isPreviewableTaskAttachment(ext, att.mimeType);

                return (
                  <div key={att.id} className="col-12 col-md-6">
                    <div className="jusoor-subcard p-4 h-100 flex flex-col justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-11 h-11 rounded-xl border ${visual.bgClass} ${visual.borderClass} flex items-center justify-center shrink-0`}
                        >
                          <i
                            className={`bi ${visual.iconClass} ${visual.colorClass} text-xl`}
                            aria-hidden="true"
                          />
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div
                            className="text-[15px] font-bold text-[#102A43] truncate"
                            title={att.fileName}
                          >
                            {att.fileName}
                          </div>
                          <div className="text-sm text-[#64748B] flex flex-wrap items-center gap-2">
                            <span className="font-mono-num font-bold uppercase text-[#172B4D]">
                              {visual.badgeText}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{visual.labelAr}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num">
                              {formatFileSizeAr(att.sizeBytes)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-[#E2E8F0]">
                        <button
                          type="button"
                          disabled={downloadingId === att.id}
                          onClick={() => handleDownloadAttachment(att)}
                          className="btn-jusoor-primary px-3.5 py-2 text-[15px] inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <i className="bi bi-download" aria-hidden="true" />
                          <span>
                            {downloadingId === att.id
                              ? 'جارٍ التحميل...'
                              : 'تحميل الملف'}
                          </span>
                        </button>
                        {canPreview && (
                          <button
                            type="button"
                            onClick={() => handlePreviewAttachment(att)}
                            className="btn-jusoor-outline px-3.5 py-2 text-[15px] inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <i className="bi bi-eye" aria-hidden="true" />
                            <span>معاينة</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Lifecycle Controls for Accepted Offer Participants */}
        {(isOwner || isAcceptedTeacher) &&
          ['OFFER_ACCEPTED', 'IN_PROGRESS', 'DELIVERED', 'COMPLETED'].includes(
            task.status
          ) && (
            <section
              ref={lifecycleSectionRef}
              className={`jusoor-card p-4 p-sm-5 space-y-4 transition-all ${
                highlightedSection === 'status'
                  ? 'ring-2 ring-[#20B8A6] bg-[#F0FDFA]/50'
                  : ''
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="jusoor-card-title text-[#102A43] m-0">
                  متابعة تنفيذ المهمة
                </h2>
                <button
                  type="button"
                  disabled={openingConvKey === 'lifecycle'}
                  onClick={() =>
                    void handleOpenTaskConversation(
                      isOwner ? acceptedOffer?.teacherUserId : undefined,
                      'lifecycle'
                    )
                  }
                  data-testid="lifecycle-open-conversation-btn"
                  className="px-5 py-2.5 rounded-xl bg-[#102A43] hover:bg-[#0B1F33] text-white text-[15px] font-bold shadow-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <i className="bi bi-chat-dots-fill text-[#20B8A6]" aria-hidden="true" />
                  <span>
                    {openingConvKey === 'lifecycle'
                      ? 'جارٍ فتح المحادثة...'
                      : isOwner
                      ? 'فتح المحادثة — محادثة المعلّم المعيّن'
                      : 'فتح المحادثة — محادثة صاحب المهمة'}
                  </span>
                </button>
              </div>

              {data.acceptedPayment && (
                <div className="jusoor-subcard p-4 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[#102A43]">
                      حالة الضمان المالي للمهمة:
                    </span>
                    <span
                      data-testid="task-payment-status-badge"
                      className={`px-3 py-1 rounded-lg font-bold ${
                        data.acceptedPayment.status === 'RELEASED'
                          ? 'bg-[#E8F8F5] text-[#0F766E]'
                          : data.acceptedPayment.status === 'FROZEN'
                          ? 'bg-[#FEF2F2] text-[#991B1B]'
                          : data.acceptedPayment.status === 'REFUNDED'
                          ? 'bg-[#EEF4FA] text-[#247BA0]'
                          : 'bg-[#FFFBEB] text-[#B45309]'
                      }`}
                    >
                      {WALLET_PAYMENT_STATUS_LABELS_AR[data.acceptedPayment.status] ||
                        data.acceptedPayment.status}
                    </span>
                    <span className="font-mono-num text-[#64748B]">
                      ({formatVirtualCredits(data.acceptedPayment.amount)} · صافي المعلّم:{' '}
                      {formatVirtualCredits(data.acceptedPayment.netAmount)})
                    </span>
                  </div>
                  {data.acceptedPayment.status === 'HELD' && !data.activeDispute && (
                    <button
                      type="button"
                      onClick={() => setDisputeModalOpen(true)}
                      data-testid="task-open-dispute-btn"
                      className="px-3.5 py-1.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7] text-sm font-bold cursor-pointer"
                    >
                      فتح نزاع
                    </button>
                  )}
                </div>
              )}

              {isOwner && task.status === 'OFFER_ACCEPTED' && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleStatusChange('CANCELLED')}
                    data-testid="task-cancel-refund-btn"
                    className="px-4 py-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] hover:bg-[#FEE2E2] text-[15px] font-bold cursor-pointer"
                  >
                    إلغاء المهمة واسترداد الرصيد (قبل بدء التنفيذ)
                  </button>
                </div>
              )}

              {isAcceptedTeacher && task.status === 'OFFER_ACCEPTED' && (
                <button
                  type="button"
                  onClick={() => handleStatusChange('IN_PROGRESS')}
                  className="btn-jusoor-primary px-4 py-2.5 text-[15px] cursor-pointer"
                >
                  بدء تنفيذ المهمة (قيد التنفيذ)
                </button>
              )}

              {isAcceptedTeacher && task.status === 'IN_PROGRESS' && (
                <div className="space-y-3">
                  <textarea
                    rows={3}
                    value={deliverableSummary}
                    onChange={(e) => setDeliverableSummary(e.target.value)}
                    placeholder="ملخص المخرجات، الملاحظات، أو رابط الجلسة والملفات..."
                    className="jusoor-textarea w-full px-3 py-2 text-sm"
                  />
                  <input
                    type="url"
                    value={deliverableUrl}
                    onChange={(e) => setDeliverableUrl(e.target.value)}
                    placeholder="رابط المخرجات (اختياري)"
                    className="jusoor-input w-full px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      handleStatusChange('DELIVERED', {
                        deliverableSummary:
                          deliverableSummary || 'تم إتمام الشرح وتسليم المخرجات.',
                        deliverableUrl,
                      })
                    }
                    className="btn-jusoor-primary px-4 py-2.5 text-sm cursor-pointer"
                  >
                    تسليم المهمة للطالب
                  </button>
                </div>
              )}

              {isOwner && task.status === 'DELIVERED' && (
                <button
                  type="button"
                  onClick={() => handleStatusChange('COMPLETED')}
                  className="btn-jusoor-primary px-4 py-2.5 text-sm cursor-pointer"
                >
                  تأكيد استلام المخرجات وإتمام المهمة وتحرير المستحقات
                </button>
              )}

              {isOwner && task.status === 'COMPLETED' && (
                <form
                  onSubmit={handleReviewSubmit}
                  className="pt-3 border-t border-[#DCE5F0] flex flex-col sm:flex-row gap-2.5"
                >
                  <select
                    value={reviewRating}
                    onChange={(e) => setReviewRating(Number(e.target.value))}
                    aria-label="تقييم المعلّم"
                    className="jusoor-select px-3 py-2 text-sm"
                  >
                    <option value={5}>5 نجوم</option>
                    <option value={4}>4 نجوم</option>
                    <option value={3}>3 نجوم</option>
                    <option value={2}>نجمتان</option>
                    <option value={1}>نجمة واحدة</option>
                  </select>
                  <input
                    type="text"
                    required
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="قيّم أداء المعلّم..."
                    className="jusoor-input flex-1 px-3 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    className="btn-jusoor-navy px-4 py-2 text-sm cursor-pointer"
                  >
                    إرسال التقييم
                  </button>
                </form>
              )}

              {deliverables.length > 0 && (
                <div
                  ref={deliverablesSectionRef}
                  className={`pt-3 border-t border-[#EDF2F7] space-y-2 rounded-xl transition-all ${
                    highlightedSection === 'deliverables'
                      ? 'ring-2 ring-[#20B8A6] p-3 bg-[#F0FDFA]'
                      : ''
                  }`}
                >
                  <div className="text-sm font-bold text-[#102A43]">
                    المخرجات المسلّمة:
                  </div>
                  {deliverables.map((d) => (
                    <div
                      key={d.id}
                      className="jusoor-subcard p-3.5 text-sm text-[#172B4D] space-y-1.5"
                    >
                      <div className="font-bold text-[#102A43]">{d.submittedByName}</div>
                      <p className="m-0 text-[15px] leading-relaxed">{d.summary}</p>
                      {d.deliverableUrl && (
                        <a
                          href={d.deliverableUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[#0F766E] font-semibold hover:underline"
                        >
                          فتح رابط المرفق
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

        {/* Teacher Offer Submission Form */}
        {canOffer && (
          <section className="jusoor-card p-4 p-sm-5 space-y-4">
            <h2 className="jusoor-card-title text-[#102A43] m-0">
              تقديم عرض تعليمي على هذه المهمة
            </h2>
            <form onSubmit={handleSubmitOffer} className="space-y-3.5">
              <div>
                <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                  خطة الشرح وتفاصيل العرض
                </label>
                <textarea
                  required
                  rows={3}
                  value={proposal}
                  onChange={(e) => setProposal(e.target.value)}
                  placeholder="اشرح كيف ستساعد الطالب وما الذي سيحصل عليه..."
                  className="jusoor-textarea w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <div className="row g-3">
                <div className="col-12 col-sm-4">
                  <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                    السعر المقترح (ج.م افتراضي)
                  </label>
                  <input
                    type="number"
                    required
                    min="5"
                    value={proposedPrice}
                    onChange={(e) => setProposedPrice(e.target.value)}
                    className="jusoor-input w-full px-3.5 py-2.5 text-[15px] font-mono-num"
                  />
                </div>
                <div className="col-12 col-sm-4">
                  <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                    المدة المتوقعة
                  </label>
                  <input
                    type="text"
                    required
                    value={offerDuration}
                    onChange={(e) => setOfferDuration(e.target.value)}
                    className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                  />
                </div>
                <div className="col-12 col-sm-4">
                  <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                    ملاحظات إضافية
                  </label>
                  <input
                    type="text"
                    value={additionalNotes}
                    onChange={(e) => setAdditionalNotes(e.target.value)}
                    className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="btn-jusoor-primary px-5 py-2.5 text-[15px] cursor-pointer"
              >
                إرسال العرض
              </button>
            </form>
          </section>
        )}

        {!user && (task.status === 'OPEN' || task.status === 'OFFERS_RECEIVED') && (
          <div className="jusoor-card p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <span className="text-[15px] text-[#172B4D]">
              هل أنت معلّم أو مرشد وترغب في تقديم عرض على هذه المهمة؟
            </span>
            <button
              type="button"
              onClick={openAuthModal}
              className="btn-jusoor-navy px-4 py-2.5 text-[15px] cursor-pointer whitespace-nowrap"
            >
              سجّل الدخول لتقديم عرض
            </button>
          </div>
        )}

        {/* Offers Comparison List */}
        <section
          ref={offersSectionRef}
          className={`jusoor-card p-4 p-sm-5 space-y-4 transition-all ${
            highlightedSection === 'offers' && !highlightedOfferId
              ? 'ring-2 ring-[#20B8A6]'
              : ''
          }`}
        >
          <h2 className="jusoor-card-title text-[#102A43] m-0">
            العروض المقدّمة ({offers.length})
          </h2>

          {offers.length === 0 ? (
            <p className="text-[15px] text-[#64748B] m-0">
              لم تُقدّم عروض بعد على هذه المهمة.
            </p>
          ) : (
            <div className="divide-y divide-[#DCE5F0]">
              {offers.map((offer) => (
                <div
                  key={offer.id}
                  data-offer-id={offer.id}
                  className={`py-4 first:pt-0 last:pb-0 flex flex-col md:flex-row md:items-start justify-between gap-4 rounded-xl transition-all ${
                    highlightedOfferId === offer.id
                      ? 'bg-[#F0FDFA] ring-2 ring-[#20B8A6] px-3'
                      : ''
                  }`}
                >
                  <div className="space-y-2 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[15px]">
                      <Link
                        to={`/instructors/${offer.teacherUserId}`}
                        className="font-bold text-[#102A43] hover:text-[#247BA0]"
                      >
                        {offer.teacherName}
                      </Link>
                      {offer.providerVerified === 'VERIFIED' && (
                        <span className="text-sm text-[#0F766E] font-semibold inline-flex items-center gap-1">
                          <i className="bi bi-patch-check-fill text-[#20B8A6]" aria-hidden="true" />
                          موثّق
                        </span>
                      )}
                      {offer.providerRating && (
                        <span className="text-sm text-[#B45309] inline-flex items-center gap-1 font-mono-num">
                          <i className="bi bi-star-fill text-[#F59E0B]" aria-hidden="true" />
                          {offer.providerRating}
                        </span>
                      )}
                      <span className="text-sm text-[#64748B]">
                        ·{' '}
                        {offer.status === 'ACCEPTED'
                          ? 'مقبول'
                          : offer.status === 'REJECTED'
                          ? 'مرفوض'
                          : 'قيد الانتظار'}
                      </span>
                    </div>
                    {offer.providerHeadline && (
                      <div className="text-sm text-[#64748B]">
                        {offer.providerHeadline}
                      </div>
                    )}
                    <p className="text-[15px] text-[#172B4D] leading-relaxed pt-1 m-0">
                      {offer.proposal}
                    </p>
                    <div className="text-sm text-[#64748B]">
                      المدة المقترحة: {offer.expectedDuration}
                      {offer.additionalNotes && ` · ${offer.additionalNotes}`}
                    </div>
                  </div>

                  <div className="flex md:flex-col items-center md:items-end justify-between gap-2.5 shrink-0">
                    <div className="font-mono-num text-xl font-extrabold text-[#102A43]">
                      {formatVirtualCredits(offer.proposedPrice, locale)}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isOwner && (
                        <button
                          type="button"
                          disabled={openingConvKey === `offer-${offer.id}`}
                          onClick={() =>
                            void handleOpenTaskConversation(
                              offer.teacherUserId,
                              `offer-${offer.id}`
                            )
                          }
                          data-testid={`offer-chat-btn-${offer.id}`}
                          className="btn-jusoor-outline px-3.5 py-2 text-[15px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <i className="bi bi-chat-dots-fill text-[#0F766E]" aria-hidden="true" />
                          <span>
                            {openingConvKey === `offer-${offer.id}`
                              ? 'جارٍ الفتح...'
                              : 'محادثة مقدّم العرض'}
                          </span>
                        </button>
                      )}
                      {isOwner &&
                        offer.status === 'PENDING' &&
                        (task.status === 'OPEN' ||
                          task.status === 'OFFERS_RECEIVED') && (
                          <button
                            type="button"
                            onClick={() => handleAcceptOffer(offer.id, offer.proposedPrice)}
                            title={VIRTUAL_WALLET_SHORT_DISCLAIMER_AR}
                            data-testid={`accept-offer-btn-${offer.id}`}
                            className="btn-jusoor-primary px-4 py-2 text-[15px] cursor-pointer whitespace-nowrap"
                          >
                            {Number(offer.proposedPrice || 0) > 0
                              ? `قبول والانتقال للدفع (${formatVirtualCredits(offer.proposedPrice, locale)})`
                              : 'قبول العرض مجاناً'}
                          </button>
                        )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Status History */}
        <section className="jusoor-card p-4 p-sm-5 space-y-3">
          <h3 className="jusoor-card-title text-[#102A43] m-0">
            سجل تغيّرات المهمة
          </h3>
          <div className="divide-y divide-[#EDF2F7] text-sm">
            {history.map((h) => (
              <div
                key={h.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
              >
                <div className="text-[#172B4D]">
                  <span className="font-bold text-[#102A43]">{h.changedByName}</span>:{' '}
                  <span>
                    {h.note ||
                      `${TASK_STATUS_LABELS_AR[h.fromStatus] || h.fromStatus} ← ${
                        TASK_STATUS_LABELS_AR[h.toStatus] || h.toStatus
                      }`}
                  </span>
                </div>
                <span className="font-mono-num text-[#64748B]">
                  {new Date(h.createdAt).toLocaleString('ar-EG')}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Attachment Preview Modal */}
      {previewState && (
        <TaskAttachmentPreviewModal
          isOpen={Boolean(previewState)}
          fileName={previewState.attachment.fileName}
          fileExtension={previewState.attachment.fileExtension}
          previewKind={previewState.previewKind}
          objectUrl={previewState.objectUrl}
          textContent={previewState.textContent}
          loading={previewState.loading}
          error={previewState.error}
          onClose={closePreviewModal}
          onDownload={() => handleDownloadAttachment(previewState.attachment)}
        />
      )}

      {/* Owner Edit Task & Manage Attachments Modal */}
      <MotionModal
        open={showEditModal}
        onClose={() => setShowEditModal(false)}
        labelledBy="edit-task-modal-title"
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between pb-3.5 border-b border-[#DCE5F0]">
            <h2
              id="edit-task-modal-title"
              className="jusoor-card-title text-[#102A43] m-0"
            >
              تعديل المهمة وإدارة المرفقات
            </h2>
            <button
              type="button"
              onClick={() => setShowEditModal(false)}
              aria-label="إغلاق"
              className="w-9 h-9 text-[#64748B] hover:bg-[#EAF4F8] hover:text-[#102A43] rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors"
            >
              <i className="bi bi-x-lg" aria-hidden="true" />
            </button>
          </div>

            {editModalError && (
              <StateBanner
                variant="error"
                message={editModalError}
                onDismiss={() => setEditModalError(null)}
              />
            )}

            <form onSubmit={handleSaveTaskEdits} className="space-y-3.5">
              <div>
                <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                  عنوان المهمة التعليمية
                </label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>

              <div>
                <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                  وصف المهمة
                </label>
                <textarea
                  required
                  rows={3}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="jusoor-textarea w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>

              <div className="row g-3">
                <div className="col-12 col-sm-6">
                  <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                    التصنيف
                  </label>
                  <select
                    value={editCategoryId}
                    onChange={(e) => setEditCategoryId(e.target.value)}
                    className="jusoor-select w-full px-3.5 py-2.5 text-[15px]"
                  >
                    {taxonomy?.taskCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nameAr}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-12 col-sm-6">
                  <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                    المجال
                  </label>
                  <select
                    value={editFieldId}
                    onChange={(e) => setEditFieldId(e.target.value)}
                    className="jusoor-select w-full px-3.5 py-2.5 text-[15px]"
                  >
                    {taxonomy?.fields.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.nameAr}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="row g-3">
                <div className="col-6 col-sm-4">
                  <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                    الميزانية (ج.م افتراضي)
                  </label>
                  <input
                    type="number"
                    required
                    min="5"
                    value={editBudget}
                    onChange={(e) => setEditBudget(e.target.value)}
                    className="jusoor-input w-full px-3.5 py-2.5 text-[15px] font-mono-num"
                  />
                </div>
                <div className="col-6 col-sm-4">
                  <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                    المدة المتوقعة
                  </label>
                  <input
                    type="text"
                    required
                    value={editExpectedDuration}
                    onChange={(e) => setEditExpectedDuration(e.target.value)}
                    className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                  />
                </div>
                <div className="col-12 col-sm-4">
                  <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                    الموعد النهائي
                  </label>
                  <input
                    type="date"
                    required
                    value={editDeadline}
                    onChange={(e) => setEditDeadline(e.target.value)}
                    className="jusoor-input w-full px-3.5 py-2.5 text-[15px] font-mono-num"
                  />
                </div>
              </div>

              <div className="row g-3">
                <div className="col-12 col-sm-6">
                  <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                    طريقة التدريس المفضلة
                  </label>
                  <select
                    value={editPreferredMethod}
                    onChange={(e) => setEditPreferredMethod(e.target.value)}
                    className="jusoor-select w-full px-3.5 py-2.5 text-[15px]"
                  >
                    <option value="ONLINE">عن بُعد (أونلاين)</option>
                    <option value="HYBRID">مدمج</option>
                    <option value="IN_PERSON">حضوري</option>
                  </select>
                </div>
                <div className="col-12 col-sm-6">
                  <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                    المهارات المطلوبة
                  </label>
                  <input
                    type="text"
                    value={editRequiredSkills}
                    onChange={(e) => setEditRequiredSkills(e.target.value)}
                    className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                  />
                </div>
              </div>

              <TaskAttachmentsField
                existingAttachments={attachments}
                onAddFiles={handleUploadMoreAttachments}
                onDeleteExistingAttachment={handleDeleteExistingAttachment}
                onPreviewExistingAttachment={handlePreviewAttachment}
                deletingAttachmentId={deletingAttachmentId}
                uploadProgress={editUploadProgress}
                errorMessage={editAttachmentError}
                successMessage={editAttachmentSuccess}
                onDismissMessages={() => {
                  setEditAttachmentError(null);
                  setEditAttachmentSuccess(null);
                }}
                disabled={savingEdit || Boolean(editUploadProgress)}
              />

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="btn-jusoor-outline px-4 py-2.5 text-[15px] cursor-pointer"
                >
                  إغلاق
                </button>
                <button
                  type="submit"
                  disabled={savingEdit || Boolean(editUploadProgress)}
                  className="btn-jusoor-primary px-5 py-2.5 text-[15px] cursor-pointer"
                >
                  {savingEdit ? 'جارٍ الحفظ...' : 'حفظ تعديلات المهمة'}
                </button>
              </div>
            </form>
        </div>
      </MotionModal>

      {data.acceptedPayment && (
        <OpenDisputeModal
          open={disputeModalOpen}
          paymentId={data.acceptedPayment.id}
          serviceTitle={task.title}
          amount={data.acceptedPayment.amount}
          onClose={() => setDisputeModalOpen(false)}
          onDisputeOpened={async (msg) => {
            setFeedback(msg);
            await loadTask();
            await refreshUser();
          }}
        />
      )}
    </div>
  );
}
