import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  apiFetch,
  formatVirtualCredits,
  TASK_STATUS_LABELS_AR,
  uploadTaskAttachmentWithProgress,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { PageHeader } from '../components/ui/PageHeader';
import { StateBanner } from '../components/ui/StateBanner';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingSkeleton } from '../components/ui/LoadingSkeleton';
import {
  MotionModal,
  StaggerGrid,
  StaggerItem,
} from '../components/ui/MotionPrimitives';
import {
  buildStagedTaskFiles,
  TaskAttachmentsField,
  type StagedTaskFile,
  type TaskAttachmentUploadProgress,
} from '../components/tasks/TaskAttachmentsField';

function defaultFutureDeadline(daysAhead = 14): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

interface TaskListItem {
  id: number;
  studentUserId: number;
  studentName: string;
  categoryNameAr: string;
  fieldNameAr: string;
  title: string;
  description: string;
  requiredSkills: string;
  budget: string;
  expectedDuration: string;
  preferredMethod: string;
  deadline: string;
  status: string;
  offersCount: number;
  attachmentsCount?: number;
}

export function TasksPage() {
  const { user, taxonomy, openAuthModal, locale } = useAuth();
  const { showToast } = useToast();
  const isAr = locale === 'ar';
  const [tasks, setTasks] = useState<TaskListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [fieldId, setFieldId] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  // Form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [taskFieldId, setTaskFieldId] = useState('');
  const [requiredSkills, setRequiredSkills] = useState('');
  const [budget, setBudget] = useState('45');
  const [expectedDuration, setExpectedDuration] = useState('ساعتان');
  const [preferredMethod, setPreferredMethod] = useState('ONLINE');
  const [deadline, setDeadline] = useState(() => defaultFutureDeadline(14));
  const [stagedFiles, setStagedFiles] = useState<StagedTaskFile[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] =
    useState<TaskAttachmentUploadProgress | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdFeedback, setCreatedFeedback] = useState<{
    taskId: number;
    message: string;
  } | null>(null);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (fieldId) params.set('fieldId', fieldId);
      const res = await apiFetch<{ tasks: TaskListItem[] }>(
        `/api/tasks?${params.toString()}`
      );
      setTasks(res.tasks);
    } catch {
      setTasks([]);
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter, fieldId]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const handleAddStagedFiles = (incoming: File[]) => {
    const { accepted, errors } = buildStagedTaskFiles(incoming, stagedFiles);
    if (accepted.length > 0) {
      setStagedFiles((prev) => [...prev, ...accepted]);
    }
    if (errors.length > 0) {
      setAttachmentError(errors.join(' — '));
    } else {
      setAttachmentError(null);
    }
  };

  const handleRemoveStagedFile = (localId: string) => {
    setStagedFiles((prev) => prev.filter((item) => item.localId !== localId));
    setAttachmentError(null);
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setAttachmentError(null);
    setSubmitting(true);
    try {
      const created = await apiFetch<{ task: { id: number; title: string } }>(
        '/api/tasks',
        {
          method: 'POST',
          body: JSON.stringify({
            title,
            description,
            categoryId: Number(
              categoryId || taxonomy?.taskCategories[0]?.id || 1
            ),
            fieldId: Number(taskFieldId || taxonomy?.fields[0]?.id || 1),
            requiredSkills,
            budget: Number(budget),
            expectedDuration,
            preferredMethod,
            deadline,
          }),
        }
      );

      let uploadedCount = 0;
      const failedUploads: string[] = [];

      if (stagedFiles.length > 0) {
        for (let i = 0; i < stagedFiles.length; i++) {
          const item = stagedFiles[i];
          setUploadProgress({
            currentIndex: i + 1,
            total: stagedFiles.length,
            percent: 0,
            currentFileName: item.fileName,
          });
          try {
            await uploadTaskAttachmentWithProgress(
              created.task.id,
              item.file,
              (percent) => {
                setUploadProgress({
                  currentIndex: i + 1,
                  total: stagedFiles.length,
                  percent,
                  currentFileName: item.fileName,
                });
              }
            );
            uploadedCount += 1;
          } catch (uploadErr) {
            failedUploads.push(
              uploadErr instanceof Error
                ? `${item.fileName}: ${uploadErr.message}`
                : `${item.fileName}: تعذر رفع الملف`
            );
          }
        }
      }

      setUploadProgress(null);
      setShowCreate(false);
      setTitle('');
      setDescription('');
      setRequiredSkills('');
      setStagedFiles([]);
      setDeadline(defaultFutureDeadline(14));

      if (failedUploads.length > 0) {
        const msg = `تم نشر المهمة بنجاح (تم إرفاق ${uploadedCount} ملفات)، لكن تعذر رفع: ${failedUploads.join('، ')}`;
        setCreatedFeedback({
          taskId: created.task.id,
          message: msg,
        });
        showToast('warning', msg);
      } else {
        const msg =
          uploadedCount > 0
            ? `تم نشر المهمة وإرفاق ${uploadedCount} ملفات بنجاح.`
            : 'تم نشر المهمة التعليمية بنجاح.';
        setCreatedFeedback({
          taskId: created.task.id,
          message: msg,
        });
        showToast('success', msg);
      }

      await loadTasks();
    } catch (err) {
      setUploadProgress(null);
      const errMsg = err instanceof Error ? err.message : 'تعذر نشر المهمة';
      setError(errMsg);
      showToast('error', errMsg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <PageHeader
        kicker={isAr ? 'مهام وإرشاد تطبيقي' : 'Learning Tasks Marketplace'}
        title={isAr ? 'سوق المهام التعليمية' : 'Educational Tasks Marketplace'}
        subtitle={
          isAr
            ? 'انشر ما تحتاج تعلّمه أو فهمه، وقارن عروض المعلّمين والمرشدين، واختر العرض الأنسب لك.'
            : 'Post what you need help learning, compare offers from verified teachers and mentors, and track delivery.'
        }
        actions={
          <button
            type="button"
            onClick={() => (user ? setShowCreate(true) : openAuthModal())}
            className="btn-jusoor-primary px-4 py-2.5 text-[15px] inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <i className="bi bi-plus-lg" aria-hidden="true" />
            <span>{isAr ? 'نشر مهمة تعليمية جديدة' : 'Post New Task'}</span>
          </button>
        }
      />

      <div className="container-xxl px-3 px-sm-4 py-4 py-md-5 space-y-5">
        {createdFeedback && (
          <StateBanner
            variant="success"
            message={
              <div className="flex flex-wrap items-center gap-3">
                <span>{createdFeedback.message}</span>
                <Link
                  to={`/tasks/${createdFeedback.taskId}`}
                  className="font-bold text-[#0F766E] underline"
                >
                  عرض تفاصيل المهمة والمرفقات
                </Link>
              </div>
            }
            onDismiss={() => setCreatedFeedback(null)}
          />
        )}

        {/* Filters */}
        <div className="jusoor-card p-4 p-sm-5">
          <div className="row g-3">
            <div className="col-12 col-md-4">
              <div className="relative">
                <i
                  className="bi bi-search text-[#64748B] text-[15px] absolute start-3.5 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={isAr ? 'ابحث في المهام التعليمية...' : 'Search tasks...'}
                  aria-label={isAr ? 'ابحث في المهام' : 'Search tasks'}
                  className="jusoor-input w-full ps-10 pe-3.5 py-2.5 text-[15px]"
                />
              </div>
            </div>
            <div className="col-12 col-sm-6 col-md-4">
              <select
                value={fieldId}
                onChange={(e) => setFieldId(e.target.value)}
                aria-label={isAr ? 'تصفية حسب المجال' : 'Filter by field'}
                className="jusoor-select w-full px-3.5 py-2.5 text-[15px]"
              >
                <option value="">{isAr ? 'كل المجالات' : 'All Fields'}</option>
                {taxonomy?.fields.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nameAr}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-12 col-sm-6 col-md-4">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label={isAr ? 'تصفية حسب الحالة' : 'Filter by status'}
                className="jusoor-select w-full px-3.5 py-2.5 text-[15px]"
              >
                <option value="">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
                {Object.entries(TASK_STATUS_LABELS_AR).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {(q || fieldId || statusFilter) && (
            <div className="mt-3.5 pt-3.5 border-t border-[#EDF2F7] flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-[#64748B]">
                {isAr
                  ? `عرض ${tasks.length} مهمة مطابقة للفلاتر الحالية`
                  : `Showing ${tasks.length} matching tasks`}
              </span>
              <button
                type="button"
                onClick={() => {
                  setQ('');
                  setFieldId('');
                  setStatusFilter('');
                }}
                className="text-[#247BA0] hover:text-[#102A43] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <i className="bi bi-arrow-counterclockwise" aria-hidden="true" />
                <span>{isAr ? 'مسح جميع الفلاتر' : 'Reset all filters'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Task List */}
        {loading ? (
          <LoadingSkeleton variant="list" count={4} />
        ) : tasks.length === 0 ? (
          <EmptyState
            icon="bi-briefcase"
            title={isAr ? 'لا توجد مهام مطابقة للبحث' : 'No matching tasks found'}
            description={
              isAr
                ? 'يمكنك نشر مهمة جديدة الآن ليستقبلها المعلّمون المختصون.'
                : 'You can post a new learning task now to receive proposals.'
            }
            action={
              (q || fieldId || statusFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setQ('');
                    setFieldId('');
                    setStatusFilter('');
                  }}
                  className="btn-jusoor-outline px-4 py-2.5 text-[15px] cursor-pointer"
                >
                  {isAr ? 'إعادة ضبط الفلاتر' : 'Reset Filters'}
                </button>
              )
            }
          />
        ) : (
          <StaggerGrid className="space-y-3.5">
            {tasks.map((task) => (
              <StaggerItem key={task.id}>
                <Link
                  to={`/tasks/${task.id}`}
                  className="jusoor-card jusoor-card-interactive block p-4 p-sm-5"
                >
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                    <div className="space-y-2.5 flex-1 min-w-0">
                      <div className="text-sm text-[#64748B] flex flex-wrap items-center gap-2">
                        <span>{task.categoryNameAr}</span>
                        <span aria-hidden="true">·</span>
                        <span>{task.fieldNameAr}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-bold text-[#0F766E]">
                          {TASK_STATUS_LABELS_AR[task.status] || task.status}
                        </span>
                      </div>
                      <h2 className="jusoor-card-title text-[#102A43] m-0">
                        {task.title}
                      </h2>
                      <p className="text-[15px] text-[#475569] line-clamp-2 m-0 leading-relaxed">
                        {task.description}
                      </p>
                      <div className="text-sm text-[#64748B] flex flex-wrap items-center gap-3 pt-1">
                        <span>
                          {isAr ? 'الطالب:' : 'Student:'} {task.studentName}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {isAr ? 'المدة:' : 'Duration:'} {task.expectedDuration}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">
                          {isAr ? 'الموعد النهائي:' : 'Deadline:'} {task.deadline}
                        </span>
                        {(task.attachmentsCount ?? 0) > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 font-semibold text-[#247BA0]">
                              <i className="bi bi-paperclip" aria-hidden="true" />
                              <span>
                                {task.attachmentsCount} {isAr ? 'مرفقات' : 'attachments'}
                              </span>
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex md:flex-col items-center md:items-end justify-between gap-2.5 shrink-0 md:text-end pt-3 md:pt-0 border-t md:border-t-0 border-[#EDF2F7]">
                      <div className="font-mono-num text-xl font-bold text-[#102A43]">
                        {formatVirtualCredits(task.budget, isAr ? 'ar' : 'en')}
                      </div>
                      <div className="text-sm font-semibold text-[#247BA0] tabular-nums">
                        {task.offersCount} {isAr ? 'عروض مقدّمة' : 'offers'}
                      </div>
                    </div>
                  </div>
                </Link>
              </StaggerItem>
            ))}
          </StaggerGrid>
        )}
      </div>

      {/* Create Task Modal */}
      <MotionModal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        labelledBy="create-task-title"
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between pb-3.5 border-b border-[#DCE5F0]">
            <h2
              id="create-task-title"
              className="jusoor-card-title text-[#102A43] m-0"
            >
              نشر مهمة تعليمية جديدة
            </h2>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              aria-label="إغلاق"
              className="w-9 h-9 text-[#64748B] hover:bg-[#EAF4F8] hover:text-[#102A43] rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors"
            >
              <i className="bi bi-x-lg" aria-hidden="true" />
            </button>
          </div>

            {error && (
              <StateBanner
                variant="error"
                message={error}
                onDismiss={() => setError(null)}
              />
            )}

            <form onSubmit={handleCreateTask} className="space-y-3.5">
              <div>
                <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                  عنوان المهمة التعليمية
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="مثال: أريد فهم قواعد البيانات وتطبيقها على مشروعي"
                  className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <div>
                <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                  اشرح المشكلة أو الهدف التعليمي بالتفصيل
                </label>
                <textarea
                  required
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="ما الذي تعرفه حالياً، وما العقبة التي تواجهك؟"
                  className="jusoor-textarea w-full px-3.5 py-2.5 text-[15px]"
                />
              </div>
              <div className="row g-3">
                <div className="col-12 col-sm-6">
                  <label className="block text-[15px] font-semibold text-[#172B4D] mb-1.5">
                    تصنيف المهمة
                  </label>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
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
                    value={taskFieldId}
                    onChange={(e) => setTaskFieldId(e.target.value)}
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
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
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
                    value={expectedDuration}
                    onChange={(e) => setExpectedDuration(e.target.value)}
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
                    value={deadline}
                    onChange={(e) => setDeadline(e.target.value)}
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
                    value={preferredMethod}
                    onChange={(e) => setPreferredMethod(e.target.value)}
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
                    value={requiredSkills}
                    onChange={(e) => setRequiredSkills(e.target.value)}
                    placeholder="مثال: SQL, React"
                    className="jusoor-input w-full px-3.5 py-2.5 text-[15px]"
                  />
                </div>
              </div>
              <TaskAttachmentsField
                stagedFiles={stagedFiles}
                onAddFiles={handleAddStagedFiles}
                onRemoveStagedFile={handleRemoveStagedFile}
                uploadProgress={uploadProgress}
                errorMessage={attachmentError}
                onDismissMessages={() => setAttachmentError(null)}
                disabled={submitting}
              />

              <button
                type="submit"
                disabled={submitting}
                className="btn-jusoor-primary w-full py-2.5 text-[15px] cursor-pointer"
              >
                {submitting ? 'جارٍ النشر ورفع المرفقات...' : 'نشر المهمة التعليمية'}
              </button>
            </form>
        </div>
      </MotionModal>
    </div>
  );
}
