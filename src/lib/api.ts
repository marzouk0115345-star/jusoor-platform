// In-memory Bearer token holder (never stored in localStorage/sessionStorage)
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  requiresDispute?: boolean;
  data?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    data?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
    if (data && typeof data.code === 'string') this.code = data.code;
    if (data && typeof data.requiresDispute === 'boolean') {
      this.requiresDispute = data.requiresDispute;
    }
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = { error: text || 'استجابة غير متوقعة من الخادم' };
  }

  if (!res.ok) {
    const errMsg =
      (typeof data.error === 'string' && data.error) ||
      `فشل الطلب برمز ${res.status}`;
    throw new ApiError(errMsg, res.status, data);
  }

  return data as T;
}

export const ROLE_LABELS_AR: Record<string, string> = {
  STUDENT: 'طالب / متعلّم',
  TEACHER: 'معلّم / مدرّب',
  MENTOR: 'مرشد مهني',
  EXPERT: 'خبير / مستشار',
  CENTER_OWNER: 'مالك مركز تعليمي',
  CENTER_STAFF: 'موظف مركز',
  ADMIN: 'مدير المنصة',
};

export const TASK_STATUS_LABELS_AR: Record<string, string> = {
  OPEN: 'مفتوحة للعروض',
  OFFERS_RECEIVED: 'تم استلام عروض',
  OFFER_ACCEPTED: 'تم قبول عرض',
  IN_PROGRESS: 'قيد التنفيذ',
  DELIVERED: 'تم التسليم',
  COMPLETED: 'مكتملة',
  CANCELLED: 'ملغاة',
  DISPUTED: 'قيد المراجعة',
};

export const BOOKING_STATUS_LABELS_AR: Record<string, string> = {
  PENDING: 'بانتظار التأكيد',
  CONFIRMED: 'مؤكد',
  RESCHEDULED: 'أعيدت جدولته',
  COMPLETED: 'مكتمل',
  CANCELLED: 'ملغى',
};

export const LEVEL_LABELS_AR: Record<string, string> = {
  BEGINNER: 'مبتدئ',
  INTERMEDIATE: 'متوسط',
  ADVANCED: 'متقدم',
};

export const SERVICE_TYPE_LABELS_AR: Record<string, string> = {
  PRIVATE_LESSON: 'درس خصوصي',
  MENTORSHIP: 'إرشاد مهني عملي',
  CONSULTATION: 'استشارة خبير',
};

export const SESSION_TYPE_LABELS_AR: Record<string, string> = {
  ONE_TO_ONE: 'جلسة فردية (1:1)',
  GROUP: 'جلسة جماعية',
};

export const SESSION_STATUS_LABELS_AR: Record<string, string> = {
  OPEN: 'متاحة للتسجيل',
  FULL: 'مكتملة المقاعد',
  CANCELLED: 'ملغاة',
  COMPLETED: 'مكتملة',
};

export const ENROLLMENT_STATUS_LABELS_AR: Record<string, string> = {
  PENDING: 'بانتظار موافقة المدرّب',
  ACCEPTED: 'مقبول ومؤكد',
  REJECTED: 'مرفوض',
  CANCELLED: 'ملغى',
};

export {
  buildCheckoutPath,
  parseCheckoutSearchParams,
  CHECKOUT_SERVICE_TYPE_LABELS_AR,
  type CheckoutServiceType,
  type CheckoutTargetParams,
} from './checkoutDomain.ts';

export {
  formatCurrencyPrice,
  formatOfflineAddress,
  isOfflineDeliveryMode,
  CENTER_VERIFICATION_LABELS_AR,
  getCenterVerificationLabelAr,
  formatCenterFullAddress,
  buildGoogleMapsSearchUrl,
  parseCoordinatesFromMapsInput,
  validateCoordinates,
  resolveCourseFieldDisplay,
  validateManualCourseField,
  formatArabicLessonOrdinal,
  normalizeCourseLessonsOrder,
  reorderCourseLessons,
  validateCourseLessonInput,
  validateCoursePublishReadiness,
  MAX_TASK_ATTACHMENT_BYTES,
  MAX_TASK_ATTACHMENTS_COUNT,
  MAX_TASK_ATTACHMENTS_TOTAL_BYTES,
  TASK_ATTACHMENT_ACCEPT_ATTR,
  formatFileSizeAr,
  getTaskAttachmentExtension,
  getTaskAttachmentPreviewKind,
  isPreviewableTaskAttachment,
  getTaskAttachmentVisualInfo,
  validateTaskAttachmentMeta,
  MAX_MESSAGE_FILE_BYTES,
  MAX_MESSAGE_IMAGE_BYTES,
  MAX_MESSAGE_VIDEO_BYTES,
  MAX_MESSAGE_ATTACHMENTS_COUNT,
  MAX_MESSAGE_ATTACHMENTS_TOTAL_BYTES,
  MESSAGE_FILE_ACCEPT_ATTR,
  MESSAGE_IMAGE_ACCEPT_ATTR,
  MESSAGE_VIDEO_ACCEPT_ATTR,
  MESSAGE_ALL_ACCEPT_ATTR,
  classifyMessageAttachmentKind,
  getMaxBytesForMessageAttachmentKind,
  validateMessageAttachmentMeta,
  isSafeExternalHttpUrl,
  tokenizeMessageTextWithLinks,
  extractSafeUrlsFromText,
  getNotificationVisualMeta,
  type IndividualSlotStatus,
  type TaskAttachmentPreviewKind,
  type MessageAttachmentKind,
  type MessageTextToken,
  type SafeMessageLinkPreview,
  type NotificationVisualMeta,
} from './domain.ts';

export {
  DEFAULT_WELCOME_BONUS_AMOUNT,
  DEFAULT_COMMISSION_RATE_PERCENT,
  DEFAULT_ESCROW_HOLD_DAYS,
  VIRTUAL_WALLET_CURRENCY,
  VIRTUAL_WALLET_DISCLAIMER_AR,
  VIRTUAL_WALLET_SHORT_DISCLAIMER_AR,
  VIRTUAL_WALLET_BADGE_AR,
  VIRTUAL_WALLET_DISCLAIMER_EN,
  WALLET_TX_TYPE_LABELS_AR,
  WALLET_SERVICE_TYPE_LABELS_AR,
  WALLET_PAYMENT_STATUS_LABELS_AR,
  WALLET_EARNING_STATUS_LABELS_AR,
  DISPUTE_STATUS_LABELS_AR,
  formatVirtualCredits,
  calculateVirtualPurchaseSplit,
  type WalletTransactionType,
  type WalletServiceType,
  type WalletPaymentStatus,
  type WalletEarningStatus,
  type DisputeStatus,
  type LedgerEntrySide,
  type LedgerAccountCode,
} from './walletDomain.ts';

export const DELIVERY_MODE_LABELS_AR: Record<string, string> = {
  ONLINE: 'عن بُعد (أونلاين)',
  IN_PERSON: 'حضوري (أوفلاين)',
  OFFLINE: 'حضوري (أوفلاين)',
};

export const INDIVIDUAL_SLOT_STATUS_LABELS_AR: Record<string, string> = {
  AVAILABLE: 'متاحة للحجز',
  PENDING: 'قيد المراجعة',
  BOOKED: 'محجوزة',
  UNAVAILABLE: 'غير متاحة',
};

export const WEEKDAY_LABELS_AR: Record<number, string> = {
  0: 'الأحد',
  1: 'الإثنين',
  2: 'الثلاثاء',
  3: 'الأربعاء',
  4: 'الخميس',
  5: 'الجمعة',
  6: 'السبت',
};

export interface TeachingSessionItem {
  id: number;
  teacherUserId: number;
  teacherName: string;
  teacherAvatarUrl: string | null;
  teacherHeadline: string;
  teacherVerificationStatus: string;
  subjectId: number | null;
  subjectNameAr: string | null;
  subjectNameEn: string | null;
  curriculumSubjectId?: number | null;
  systemId?: number | null;
  systemNameAr?: string | null;
  systemNameEn?: string | null;
  gradeId?: number | null;
  gradeNameAr?: string | null;
  gradeNameEn?: string | null;
  divisionId?: number | null;
  divisionNameAr?: string | null;
  divisionNameEn?: string | null;
  pathwayId?: number | null;
  pathwayNameAr?: string | null;
  pathwayNameEn?: string | null;
  fieldId: number | null;
  fieldNameAr: string | null;
  stageId: number | null;
  stageNameAr: string | null;
  stageNameEn?: string | null;
  sessionType: 'ONE_TO_ONE' | 'GROUP';
  title: string;
  description: string | null;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  capacity: number;
  minStudents: number | null;
  acceptedCount: number;
  pendingCount?: number;
  hasPendingRequests?: boolean;
  slotStatus?: 'AVAILABLE' | 'PENDING' | 'BOOKED' | 'UNAVAILABLE' | null;
  remainingSeats: number;
  isFull: boolean;
  isRegistrationOpen: boolean;
  price: string;
  currency: string;
  deliveryMode: 'ONLINE' | 'IN_PERSON';
  location: string | null;
  governorate?: string | null;
  city?: string | null;
  district?: string | null;
  streetName?: string | null;
  buildingOrCenterName?: string | null;
  locationNotes?: string | null;
  isDemoLocation?: boolean;
  meetingUrl: string | null;
  registrationDeadline: string | null;
  status: 'OPEN' | 'FULL' | 'CANCELLED' | 'COMPLETED';
  myEnrollment: {
    id: number;
    sessionId: number;
    studentUserId: number;
    status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED';
    notes: string | null;
    requestedAt: string;
    respondedAt: string | null;
    cancelledAt: string | null;
    payment?: WalletPaymentItem | null;
    activeDispute?: WalletDisputeItem | null;
  } | null;
}

export interface TeachingSessionsPagedResponse {
  sessions: TeachingSessionItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface TeacherSessionCounts {
  all: number;
  onlineGroup: number;
  onlineOneToOne: number;
  offlineGroup: number;
  upcoming: number;
  completed: number;
  cancelled: number;
}

export interface StudentSessionEnrollmentItem {
  id: number;
  sessionId: number;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED';
  notes: string | null;
  requestedAt: string;
  respondedAt: string | null;
  cancelledAt: string | null;
  session: TeachingSessionItem;
}

export interface AcademicYearItem {
  id: number;
  code: string;
  nameAr: string;
  nameEn: string;
  startDate: string | null;
  endDate: string | null;
  isCurrent: boolean;
  isActive: boolean;
}

export interface CurriculumVersionItem {
  id: number;
  academicYearId: number;
  versionCode: string;
  nameAr: string;
  nameEn: string;
  description: string | null;
  copiedFromVersionId: number | null;
  isActive: boolean;
  isPublished: boolean;
}

export interface CurriculumStageItem {
  id: number;
  slug: string;
  nameAr: string;
  nameEn: string;
  sortOrder: number;
  isActive: boolean;
}

export interface CurriculumSystemItem {
  id: number;
  stageId: number;
  code: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface CurriculumGradeItem {
  id: number;
  stageId: number;
  systemId: number;
  gradeNumber: number;
  slug: string;
  nameAr: string;
  nameEn: string;
  sortOrder: number;
  isActive: boolean;
}

export interface CurriculumDivisionItem {
  id: number;
  systemId: number;
  gradeId: number;
  code: string;
  nameAr: string;
  nameEn: string;
  sortOrder: number;
  isActive: boolean;
}

export interface CurriculumPathwayItem {
  id: number;
  systemId: number;
  gradeId: number;
  code: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface CurriculumOverviewResponse {
  academicYears: AcademicYearItem[];
  activeAcademicYear: AcademicYearItem | null;
  versions: CurriculumVersionItem[];
  activeVersion: CurriculumVersionItem | null;
  stages: CurriculumStageItem[];
  systems: CurriculumSystemItem[];
  grades: CurriculumGradeItem[];
  divisions: CurriculumDivisionItem[];
  pathways: CurriculumPathwayItem[];
}

export interface CurriculumSubjectItem {
  id: number;
  curriculumVersionId: number;
  academicYearId: number;
  stageId: number;
  systemId: number;
  gradeId: number;
  divisionId: number | null;
  pathwayId: number | null;
  subjectId: number;
  subjectSlug: string;
  subjectNameAr: string;
  subjectNameEn: string;
  fieldId: number;
  fieldNameAr: string;
  fieldNameEn: string;
  subjectType: string;
  isCompulsory: boolean;
  isElective: boolean;
  isSpecialization: boolean;
  isIncludedInTotal: boolean;
  isPassFail: boolean;
  isNonTotal: boolean;
  isActivity: boolean;
  passThresholdPercent: number | null;
  electiveGroupCode: string | null;
  defaultLanguageOfInstruction: string;
  languagesOfInstruction: string[];
  curriculumVariants: string[];
  notesAr: string | null;
  notesEn: string | null;
  isAvailableForTeacherAssignment: boolean;
  sortOrder: number;
  activeTeachersCount: number;
  sessionsCount: number;
}

export interface DiscoveredTeacherSessionItem {
  id: number;
  teacherUserId: number;
  sessionType: 'ONE_TO_ONE' | 'GROUP';
  title: string;
  description: string | null;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  capacity: number;
  acceptedCount: number;
  pendingCount?: number;
  remainingSeats: number;
  isFull: boolean;
  isRegistrationOpen: boolean;
  slotStatus?: 'AVAILABLE' | 'PENDING' | 'BOOKED' | 'UNAVAILABLE' | null;
  price: string;
  currency: string;
  deliveryMode: 'ONLINE' | 'IN_PERSON';
  location: string | null;
  governorate?: string | null;
  city?: string | null;
  district?: string | null;
  streetName?: string | null;
  buildingOrCenterName?: string | null;
  locationNotes?: string | null;
  isDemoLocation?: boolean;
  meetingUrl: string | null;
  status: 'OPEN' | 'FULL' | 'CANCELLED' | 'COMPLETED';
  curriculumSubjectId: number | null;
  gradeId: number | null;
  systemId?: number | null;
  divisionId?: number | null;
  pathwayId?: number | null;
  myEnrollment: {
    id: number;
    sessionId: number;
    studentUserId: number;
    status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED';
  } | null;
}

export interface DiscoveredTeacherItem {
  teacherId: number;
  assignmentId: number;
  fullName: string;
  avatarUrl: string | null;
  providerType: string;
  jobTitle: string;
  headline: string;
  bio: string;
  qualifications: string | null;
  yearsExperience: number;
  verificationStatus: string;
  ratingAvg: number;
  reviewsCount: number;
  effectivePrice: number;
  currency: string;
  supportsOnline: boolean;
  supportsInPerson: boolean;
  languagesOffered: string[];
  religiousVariant: string | null;
  assignmentNotes: string | null;
  publishedCoursesCount: number;
  individualSessionsCount: number;
  groupSessionsCount: number;
  onlineGroupSessionsCount?: number;
  onlineIndividualSlotsCount?: number;
  offlineGroupSessionsCount?: number;
  sessions: DiscoveredTeacherSessionItem[];
  teachingAssignmentsSummary: Array<{
    curriculumSubjectId: number;
    subjectNameAr: string;
    subjectNameEn: string;
    gradeNameAr: string;
    gradeNameEn: string;
    systemNameAr: string;
    systemNameEn: string;
    divisionNameAr: string | null;
    pathwayNameAr: string | null;
  }>;
}

export interface TeacherTeachingAssignmentItem {
  id: number;
  curriculumSubjectId: number;
  subjectId: number;
  gradeId: number;
  systemId: number;
  divisionId: number | null;
  pathwayId: number | null;
  languagesOffered: string[];
  religiousVariant: string | null;
  hourlyRate: string | null;
  currency: string;
  supportsOnline: boolean;
  supportsInPerson: boolean;
  notes: string | null;
  isActive: boolean;
  subjectNameAr: string;
  subjectNameEn: string;
  gradeNameAr: string;
  gradeNameEn: string;
  systemNameAr: string;
  systemNameEn: string;
  stageNameAr: string;
  stageNameEn: string;
  divisionNameAr: string | null;
  divisionNameEn: string | null;
  pathwayNameAr: string | null;
  pathwayNameEn: string | null;
}

export const LANGUAGE_OF_INSTRUCTION_LABELS: Record<
  string,
  { ar: string; en: string }
> = {
  ar: { ar: 'العربية', en: 'Arabic' },
  en: { ar: 'الإنجليزية', en: 'English' },
  fr: { ar: 'الفرنسية', en: 'French' },
  de: { ar: 'الألمانية', en: 'German' },
  es: { ar: 'الإسبانية', en: 'Spanish' },
  it: { ar: 'الإيطالية', en: 'Italian' },
  zh: { ar: 'الصينية', en: 'Chinese' },
};

export function formatSessionDateRange(
  startIso: string,
  endIso: string,
  locale: 'ar' | 'en' = 'ar'
): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '';
  const dateStr = s.toLocaleDateString(locale === 'ar' ? 'ar-SA' : 'en-US', {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  const startTimeStr = s.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const endTimeStr = e.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${dateStr} · ${startTimeStr} - ${endTimeStr}`;
}

export function uploadCenterImageWithProgress(
  url: string,
  file: File,
  onProgress?: (percent: number) => void
): Promise<{
  thumbnailUrl?: string;
  coverImageKey?: string;
  logoUrl?: string;
  frontImageUrl?: string;
  bannerUrl?: string;
  mimeType?: string;
  sizeBytes?: number;
}> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    if (inMemoryToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${inMemoryToken}`);
    }
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      let data: Record<string, unknown> = {};
      try {
        data = xhr.responseText
          ? (JSON.parse(xhr.responseText) as Record<string, unknown>)
          : {};
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        if (onProgress) onProgress(100);
        resolve(
          data as {
            thumbnailUrl?: string;
            coverImageKey?: string;
            logoUrl?: string;
            frontImageUrl?: string;
            bannerUrl?: string;
            mimeType?: string;
            sizeBytes?: number;
          }
        );
      } else {
        reject(
          new Error(
            (typeof data.error === 'string' && data.error) ||
              `تعذر رفع الصورة (رمز ${xhr.status}).`
          )
        );
      }
    };

    xhr.onerror = () => {
      reject(new Error('حدث خطأ في الشبكة أثناء رفع الصورة.'));
    };

    xhr.send(file);
  });
}

export const EMPLOYMENT_TYPE_LABELS_AR: Record<string, string> = {
  FULL_TIME: 'دوام كامل',
  PART_TIME: 'دوام جزئي',
  CONTRACT: 'تعاقد فصلي',
  FREELANCE: 'مستقل / بالساعة',
};

export const COURSE_STATUS_LABELS_AR: Record<string, string> = {
  DRAFT: 'مسودة',
  PUBLISHED: 'منشورة',
  PAUSED: 'متوقفة مؤقتاً',
  CLOSED: 'مغلقة',
  ARCHIVED: 'مؤرشفة',
};

export const COURSE_ENROLLMENT_STATUS_LABELS_AR: Record<string, string> = {
  OPEN: 'مفتوح للتسجيل',
  PAUSED: 'التسجيل متوقف مؤقتاً',
  CLOSED: 'التسجيل مغلق',
};

export const ATTENDANCE_STATUS_LABELS_AR: Record<string, string> = {
  PRESENT: 'حاضر',
  ABSENT: 'غائب',
  LATE: 'متأخر',
  EXCUSED: 'غياب بعذر',
};

export const PAYMENT_STATUS_LABELS_AR: Record<string, string> = {
  PAID: 'مدفوعة',
  PENDING: 'معلّقة',
  PARTIAL: 'مدفوعة جزئياً',
  OVERDUE: 'متأخرة',
  REFUNDED: 'مستردة',
};

export const PAYMENT_METHOD_LABELS_AR: Record<string, string> = {
  CASH: 'نقدي بالمركز',
  CARD: 'بطاقة بنكية',
  TRANSFER: 'تحويل بنكي',
  WALLET: 'محفظة إلكترونية',
};

export interface CenterWorkingHourItem {
  dayOfWeek: number;
  isOpen: boolean;
  openTime: string;
  closeTime: string;
  note?: string;
}

export interface CenterBookingPolicies {
  allowStudentBookings: boolean;
  requireApproval: boolean;
  minBookingNoticeHours: number;
  allowCancellation: boolean;
  minCancellationNoticeHours: number;
  maxReschedulesPerBooking: number;
  policySummary: string;
}

export interface CenterNotificationSettings {
  notifyNewStudentRegistration: boolean;
  notifyNewCourseEnrollment: boolean;
  notifyBookingRequests: boolean;
  notifyCancellations: boolean;
  notifyPaymentUpdates: boolean;
  notifyStaffActivities: boolean;
}

export interface CenterDashboardCenterItem {
  id: number;
  ownerUserId: number;
  name: string;
  slug: string;
  description: string;
  governorate?: string | null;
  city: string;
  country: string;
  street?: string | null;
  buildingDetails?: string | null;
  address: string | null;
  latitude?: number | null;
  longitude?: number | null;
  phone: string | null;
  secondaryPhone: string | null;
  website: string | null;
  logoUrl: string | null;
  bannerUrl: string | null;
  verificationStatus: string;
  workingHoursJson: CenterWorkingHourItem[];
  bookingPoliciesJson: CenterBookingPolicies;
  notificationSettingsJson: CenterNotificationSettings;
  callerRole?: string;
  callerPermissions?: string[];
  isOwner?: boolean;
}

export interface CenterOverviewResponse {
  center: CenterDashboardCenterItem;
  isOwner: boolean;
  stats: {
    activeTeachersCount: number;
    inactiveTeachersCount: number;
    totalStaffCount: number;
    studentsCount: number;
    coursesCount: number;
    publishedCoursesCount: number;
    totalEnrollments: number;
    branchesCount: number;
    activeBranchesCount: number;
    roomsCount: number;
    activeRoomsCount: number;
    attendanceRate: number;
    totalCollectedPayments: number;
  };
  recentEnrollments: Array<{
    id: number;
    courseId: number;
    studentUserId: number;
    status: string;
    enrolledAt: string;
    studentName: string;
    courseTitle: string;
  }>;
  recentCourses: Array<{
    id: number;
    title: string;
    status: string;
    enrollmentStatus: string;
    price: string;
    thumbnailUrl: string | null;
    instructorName: string;
    createdAt: string;
  }>;
  branches: CenterBranchItem[];
  teachersPreview: Array<{
    id: number;
    userId: number;
    memberRole: string;
    status: string;
    fullName: string;
    jobTitle: string;
  }>;
}

export interface CenterTeacherAssignmentItem {
  id: number;
  memberId: number;
  teacherUserId: number;
  subjectId: number;
  subjectNameAr: string;
  stageId: number;
  stageNameAr: string;
  systemId: number | null;
  systemNameAr: string | null;
  gradeId: number | null;
  gradeNameAr: string | null;
  divisionId: number | null;
  divisionNameAr: string | null;
  pathwayId: number | null;
  pathwayNameAr: string | null;
  notes: string | null;
  isActive: boolean;
}

export interface CenterTeacherItem {
  id: number;
  centerId: number;
  userId: number;
  memberRole: string;
  jobTitle: string;
  employmentType: 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'FREELANCE';
  permissionsJson: string[];
  status: 'ACTIVE' | 'INACTIVE';
  notes: string | null;
  joinedAt: string;
  fullName: string;
  email: string;
  phone: string | null;
  accountStatus: string;
  headline: string | null;
  yearsExperience: number | null;
  ratingAvg: string | null;
  coursesCount: number;
  studentsCount: number;
  courses: Array<{
    id: number;
    title: string;
    instructorUserId: number;
    status: string;
  }>;
  assignments: CenterTeacherAssignmentItem[];
}

export interface CenterStudentListItem {
  centerStudentId: number | null;
  studentUserId: number;
  fullName: string;
  email: string;
  phone: string;
  stageId: number | null;
  stageNameAr: string | null;
  gradeId: number | null;
  gradeNameAr: string | null;
  guardianName: string | null;
  guardianPhone: string | null;
  notes: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  joinedAt: string;
  enrolledCourses: Array<{
    enrollmentId: number;
    courseId: number;
    courseTitle: string;
    status: string;
    completionPercent: number;
  }>;
  assignedTeachers: Array<{ id: number; fullName: string }>;
  attendanceSummary: {
    present: number;
    absent: number;
    late: number;
    excused: number;
    total: number;
  };
  paymentsSummary: {
    totalPaid: number;
    totalPending: number;
    recordsCount: number;
    lastStatus: string | null;
  };
}

export interface CenterStudentDetailResponse {
  student: {
    studentUserId: number;
    fullName: string;
    email: string;
    phone: string;
    stageId: number | null;
    stageNameAr: string | null;
    gradeId: number | null;
    gradeNameAr: string | null;
    guardianName: string | null;
    guardianPhone: string | null;
    notes: string | null;
    status: string;
    joinedAt: string;
  };
  enrollments: Array<{
    enrollmentId: number;
    courseId: number;
    status: string;
    enrolledAt: string;
    completedAt: string | null;
    completionPercent: number | null;
    completedLessonsCount: number | null;
    totalLessonsCount: number | null;
    courseTitle: string;
    instructorName: string;
  }>;
  attendance: Array<{
    id: number;
    courseId: number | null;
    courseTitle: string | null;
    attendanceDate: string;
    status: string;
    notes: string | null;
    createdAt: string;
  }>;
  payments: Array<{
    id: number;
    courseId: number | null;
    courseTitle: string | null;
    amount: string;
    currency: string;
    status: string;
    paymentMethod: string;
    referenceCode: string | null;
    notes: string | null;
    paidAt: string;
    createdAt: string;
  }>;
  platformPayments: Array<{
    id: number;
    entityId: number;
    amount: string;
    currency: string;
    status: string;
    paymentReference: string;
    createdAt: string;
  }>;
}

export interface ProviderCourseLessonItem {
  id?: number;
  moduleTitle?: string | null;
  title: string;
  content: string;
  durationMinutes: number;
  sortOrder?: number;
  isFreePreview: boolean;
}

export interface ProviderCourseItem {
  id: number;
  title: string;
  slug: string;
  subtitle: string;
  description: string;
  customFieldName?: string | null;
  fieldNameAr: string;
  targetAudience?: string | null;
  fieldId: number;
  subjectId: number | null;
  subjectNameAr?: string | null;
  stageId: number | null;
  stageNameAr?: string | null;
  systemId: number | null;
  gradeId: number | null;
  gradeNameAr?: string | null;
  divisionId: number | null;
  pathwayId: number | null;
  level: 'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED';
  language: string;
  price: string;
  currency: string;
  maxStudents: number | null;
  enrollmentStatus: 'OPEN' | 'PAUSED' | 'CLOSED';
  thumbnailUrl: string | null;
  coverImageKey: string | null;
  status: 'DRAFT' | 'PUBLISHED' | 'PAUSED' | 'CLOSED' | 'ARCHIVED';
  centerId?: number | null;
  instructorId?: number;
  instructorName?: string;
  createdAt: string;
  updatedAt: string;
  lessons: ProviderCourseLessonItem[];
  lessonsCount: number;
  totalMinutes?: number;
  enrollmentsCount: number;
}

export interface CenterCourseLessonInput {
  id?: number;
  moduleTitle?: string | null;
  title: string;
  content: string;
  durationMinutes: number;
  sortOrder?: number;
  isFreePreview: boolean;
}

export interface CenterCourseItem {
  id: number;
  title: string;
  slug: string;
  subtitle: string;
  description: string;
  instructorUserId: number;
  instructorName: string;
  fieldId: number;
  customFieldName?: string | null;
  fieldNameAr: string;
  targetAudience?: string | null;
  subjectId: number | null;
  subjectNameAr: string | null;
  stageId: number | null;
  stageNameAr: string | null;
  systemId: number | null;
  gradeId: number | null;
  gradeNameAr: string | null;
  divisionId: number | null;
  pathwayId: number | null;
  level: 'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED';
  language: string;
  price: string;
  currency: string;
  maxStudents: number | null;
  enrollmentStatus: 'OPEN' | 'PAUSED' | 'CLOSED';
  thumbnailUrl: string | null;
  coverImageKey: string | null;
  status: 'DRAFT' | 'PUBLISHED' | 'PAUSED' | 'CLOSED' | 'ARCHIVED';
  createdAt: string;
  updatedAt: string;
  lessons: CenterCourseLessonInput[];
  lessonsCount: number;
  enrollmentsCount: number;
  ratingAvg: number | null;
  reviewsCount: number;
  reviews: Array<{
    id: number;
    rating: number;
    comment: string;
    authorName: string;
    createdAt: string;
  }>;
}

export interface CenterBranchItem {
  id: number;
  centerId: number;
  name: string;
  city: string;
  address: string;
  phone: string | null;
  isMain: boolean;
  isActive: boolean;
}

export interface CenterRoomItem {
  id: number;
  centerId: number;
  branchId: number;
  branchName: string;
  name: string;
  roomNumber: string;
  capacity: number;
  equipmentNotes: string | null;
  isActive: boolean;
}

export interface CenterSettingsResponse {
  center: CenterDashboardCenterItem;
  isOwner: boolean;
  branches: CenterBranchItem[];
  rooms: CenterRoomItem[];
  staff: Array<{
    id: number;
    userId: number;
    fullName: string;
    email: string;
    memberRole: string;
    jobTitle: string;
    status: string;
    permissionsJson: string[];
  }>;
}

export interface PublicCenterTeacherItem {
  memberId: number;
  userId: number;
  fullName: string;
  avatarUrl: string | null;
  memberRole: string;
  jobTitle: string;
  headline: string;
  bio: string;
  yearsExperience: number | null;
  verificationStatus: string;
  ratingAvg: number;
  reviewsCount: number;
  centerCoursesCount: number;
  subjects: Array<{ id: number; nameAr: string }>;
  stages: Array<{ id: number; nameAr: string }>;
  grades: Array<{ id: number; nameAr: string }>;
}

export interface PublicCenterCourseItem {
  id: number;
  title: string;
  subtitle: string;
  level: string;
  price: string;
  currency: string;
  thumbnailUrl: string | null;
  instructorId: number;
  instructorName: string;
  instructorAvatarUrl: string | null;
  fieldNameAr: string;
  subjectNameAr: string | null;
  stageNameAr: string | null;
  gradeNameAr: string | null;
  divisionNameAr: string | null;
  pathwayNameAr: string | null;
  centerName: string;
  lessonsCount: number;
  enrollmentsCount: number;
  maxStudents: number | null;
  enrollmentStatus: string;
  isEnrollmentAvailable: boolean;
  ratingAvg: number | null;
  reviewsCount: number;
}

export interface PublicCenterProfileResponse {
  center: {
    id: number;
    name: string;
    slug: string;
    description: string;
    governorate: string | null;
    city: string;
    country: string;
    street: string | null;
    buildingDetails: string | null;
    address: string | null;
    fullAddress: string;
    googleMapsUrl: string | null;
    latitude: number | null;
    longitude: number | null;
    phone: string | null;
    secondaryPhone: string | null;
    website: string | null;
    bannerUrl: string | null;
    logoUrl: string | null;
    verificationStatus: string;
    verificationLabelAr: string;
    workingHoursJson: CenterWorkingHourItem[];
    createdAt: string;
    canManage: boolean;
    stats: {
      teachersCount: number;
      activeMembersCount: number;
      coursesCount: number;
      totalEnrollments: number;
      branchesCount: number;
    };
  };
  branches: Array<{
    id: number;
    name: string;
    city: string;
    address: string;
    phone: string | null;
    isMain: boolean;
  }>;
  teachers: PublicCenterTeacherItem[];
  courses: PublicCenterCourseItem[];
}

export interface TaskAttachmentItem {
  id: number;
  taskId: number;
  fileName: string;
  fileExtension: string;
  mimeType: string;
  sizeBytes: number | null;
  uploadedByUserId: number | null;
  createdAt: string;
  downloadUrl: string;
  isPreviewable: boolean;
}

export function uploadTaskAttachmentWithProgress(
  taskId: number,
  file: File,
  onProgress?: (percent: number) => void
): Promise<{ attachment: TaskAttachmentItem }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/tasks/${taskId}/attachments`, true);
    if (inMemoryToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${inMemoryToken}`);
    }
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      let data: Record<string, unknown> = {};
      try {
        data = xhr.responseText
          ? (JSON.parse(xhr.responseText) as Record<string, unknown>)
          : {};
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        if (onProgress) onProgress(100);
        resolve(data as { attachment: TaskAttachmentItem });
      } else {
        reject(
          new Error(
            (typeof data.error === 'string' && data.error) ||
              `تعذر رفع الملف "${file.name}" (رمز ${xhr.status}).`
          )
        );
      }
    };

    xhr.onerror = () => {
      reject(new Error(`حدث خطأ في الشبكة أثناء رفع الملف "${file.name}".`));
    };

    xhr.send(file);
  });
}

export async function fetchProtectedTaskAttachmentBlob(
  downloadUrl: string,
  mode: 'download' | 'preview' = 'download'
): Promise<{ blob: Blob; contentType: string }> {
  const headers = new Headers();
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const sep = downloadUrl.includes('?') ? '&' : '?';
  const targetUrl =
    mode === 'preview' ? `${downloadUrl}${sep}mode=preview` : downloadUrl;

  const res = await fetch(targetUrl, {
    method: 'GET',
    headers,
  });

  if (!res.ok) {
    let errMsg = `تعذر الوصول إلى الملف (رمز ${res.status}).`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) errMsg = json.error;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(errMsg);
  }

  const blob = await res.blob();
  return {
    blob,
    contentType: res.headers.get('Content-Type') || blob.type || 'application/octet-stream',
  };
}

export function triggerBlobFileDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName || 'attachment';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 5000);
}

export interface MessageAttachmentItem {
  id: number;
  messageId: number;
  fileName: string;
  fileExtension: string;
  mimeType: string;
  fileSize: number;
  attachmentKind: 'FILE' | 'IMAGE' | 'VIDEO';
  downloadUrl: string;
  createdAt?: string;
}

export interface ConversationMemberItem {
  userId: number;
  fullName: string;
}

export interface ConversationItem {
  id: number;
  subject: string;
  taskId: number | null;
  bookingId: number | null;
  sessionId?: number | null;
  taskTitle?: string | null;
  taskStatus?: string | null;
  bookingTopic?: string | null;
  bookingScheduledStart?: string | null;
  bookingStatus?: string | null;
  sessionTitle?: string | null;
  sessionStartTime?: string | null;
  sessionStatus?: string | null;
  unreadCount?: number;
  members: ConversationMemberItem[];
  lastMessage?: {
    id: number;
    senderUserId: number;
    body: string;
    createdAt: string;
    attachmentsCount?: number;
  } | null;
}

export interface MessageItem {
  id: number;
  conversationId: number;
  senderUserId: number;
  senderName: string;
  body: string;
  isRead: boolean;
  createdAt: string;
  attachments?: MessageAttachmentItem[];
}

export interface ResolvedNotificationItem {
  id: number;
  userId?: number;
  type: string;
  title: string;
  body: string;
  linkUrl: string | null;
  relatedEntityType?: string | null;
  relatedEntityId?: number | null;
  senderUserId?: number | null;
  senderName?: string | null;
  conversationId?: number | null;
  taskId?: number | null;
  offerId?: number | null;
  bookingId?: number | null;
  sessionId?: number | null;
  courseId?: number | null;
  lessonId?: number | null;
  isRead: boolean;
  createdAt: string;
  targetUrl?: string;
  available?: boolean;
  unavailableReason?: string | null;
  fallbackUrl?: string;
  entityLabel?: string | null;
}

export async function uploadMessageAttachmentWithProgress(
  conversationId: number,
  messageId: number,
  file: File,
  onProgress?: (percent: number) => void
): Promise<{ attachment: MessageAttachmentItem }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(
      'POST',
      `/api/conversations/${conversationId}/messages/${messageId}/attachments`
    );
    if (inMemoryToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${inMemoryToken}`);
    }
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        const pct = Math.min(99, Math.round((evt.loaded / evt.total) * 100));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        if (onProgress) onProgress(100);
        resolve(data as { attachment: MessageAttachmentItem });
      } else {
        reject(
          new Error(
            (typeof data.error === 'string' && data.error) ||
              `تعذر رفع المرفق "${file.name}" (رمز ${xhr.status}).`
          )
        );
      }
    };

    xhr.onerror = () => {
      reject(new Error(`حدث خطأ في الشبكة أثناء رفع المرفق "${file.name}".`));
    };

    xhr.send(file);
  });
}

export async function deleteEmptyMessage(
  conversationId: number,
  messageId: number
): Promise<{ deletedId: number }> {
  return apiFetch<{ deletedId: number }>(
    `/api/conversations/${conversationId}/messages/${messageId}`,
    { method: 'DELETE' }
  );
}

export async function openTaskConversation(
  taskId: number,
  teacherUserId?: number
): Promise<{ conversation: { id: number; subject: string; taskId: number | null }; reused: boolean }> {
  return apiFetch<{
    conversation: { id: number; subject: string; taskId: number | null };
    reused: boolean;
  }>(`/api/tasks/${taskId}/conversation`, {
    method: 'POST',
    body: JSON.stringify(teacherUserId ? { teacherUserId } : {}),
  });
}

export async function openBookingConversation(
  bookingId: number
): Promise<{ conversation: { id: number; subject: string; bookingId: number | null }; reused: boolean }> {
  return apiFetch<{
    conversation: { id: number; subject: string; bookingId: number | null };
    reused: boolean;
  }>(`/api/bookings/${bookingId}/conversation`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function resolveNotificationDestination(
  notificationId: number,
  markRead = true
): Promise<{ notification: ResolvedNotificationItem }> {
  const qs = markRead ? '?markRead=true' : '';
  return apiFetch<{ notification: ResolvedNotificationItem }>(
    `/api/notifications/${notificationId}/resolve${qs}`
  );
}

export async function markAllNotificationsRead(): Promise<{ updated: boolean }> {
  return apiFetch<{ updated: boolean }>('/api/notifications/read-all', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export interface WalletSummary {
  id?: number;
  userId?: number;
  availableBalance: number;
  heldEarningsBalance: number;
  frozenEarningsBalance: number;
  releasedEarningsTotal: number;
  totalWelcomeCredits: number;
  totalSpent: number;
  totalRefunded: number;
  currency: string;
  isFrozen: boolean;
  frozenReason?: string | null;
}

export interface WalletLedgerEntryItem {
  id: number;
  transactionId: number;
  walletId: number | null;
  userId: number | null;
  accountCode: string;
  entrySide: 'DEBIT' | 'CREDIT';
  amount: string;
  balanceBefore: string;
  balanceAfter: string;
  currency: string;
  description: string;
  createdAt: string;
}

export interface WalletTransactionItem {
  id: number;
  reference: string;
  transactionType: string;
  serviceType: string;
  entityId: number | null;
  paymentId: number | null;
  userId: number | null;
  counterpartyUserId: number | null;
  userName?: string | null;
  userEmail?: string | null;
  counterpartyName?: string | null;
  grossAmount: string;
  commissionRate: string;
  commissionAmount: string;
  netAmount: string;
  currency: string;
  status: string;
  reason: string;
  createdByUserId: number | null;
  createdAt: string;
  entries?: WalletLedgerEntryItem[];
}

export interface WalletPaymentItem {
  id: number;
  paymentReference: string;
  payerUserId: number;
  payeeUserId: number | null;
  entityType: string;
  entityId: number;
  serviceTitle?: string | null;
  amount: string;
  commissionRate: string;
  commissionAmount: string;
  netAmount: string;
  currency: string;
  status: string;
  paymentMode: string;
  deliveredAt?: string | null;
  releaseEligibleAt?: string | null;
  releasedAt?: string | null;
  refundedAt?: string | null;
  createdAt: string;
  payerName?: string | null;
  payeeName?: string | null;
}

export interface WalletDisputeItem {
  id: number;
  disputeReference: string;
  paymentId: number;
  serviceType: string;
  entityId: number;
  openedByUserId: number;
  againstUserId: number;
  openedByName?: string | null;
  againstName?: string | null;
  resolvedByName?: string | null;
  reason: string;
  details: string;
  status: string;
  resolutionNote: string | null;
  resolvedByUserId: number | null;
  resolvedAt: string | null;
  createdAt: string;
  payment?: Partial<WalletPaymentItem> | null;
}

export interface WalletOverviewResponse {
  wallet: WalletSummary;
  welcomeGrant: {
    id: number;
    amount: string;
    currency: string;
    grantReason: string;
    grantedAt: string;
  } | null;
  transactions: WalletTransactionItem[];
  payments: WalletPaymentItem[];
  disputes: WalletDisputeItem[];
  currency: string;
  disclaimer: string;
  shortDisclaimer: string;
  virtualBadge: string;
}

export interface AdminWalletOverviewResponse {
  isVirtualSimulation: boolean;
  disclaimer: string;
  config: {
    commissionRatePercent: number;
    welcomeBonusAmount: number;
    welcomeBonusEnabled: boolean;
    escrowReleaseDays: number;
  };
  summary: {
    walletsCount: number;
    welcomeGrantsCount: number;
    totalWelcomeCreditsGranted: number;
    totalAvailableBalances: number;
    totalHeldEarnings: number;
    totalFrozenEarnings: number;
    totalReleasedEarnings: number;
    totalRefundedVolume: number;
    totalVirtualPurchaseVolume: number;
    totalVirtualCommission: number;
    openDisputesCount: number;
  };
  auditLogs: Array<{
    id: number;
    actorUserId: number | null;
    actorName?: string | null;
    action: string;
    targetType: string;
    targetId: number | null;
    summary: string;
    createdAt: string;
  }>;
}

export interface WelcomeBackfillPreviewResponse {
  welcomeBonusEnabled: boolean;
  welcomeBonusAmount: number;
  totalExistingUsers: number;
  alreadyGrantedCount: number;
  eligibleCount: number;
  eligibleRealCount: number;
  eligibleDemoCount: number;
  eligibleQaCount: number;
  eligibleUsers: Array<{
    id: number;
    fullName: string;
    email: string;
    isDemo: boolean;
    recordOrigin: 'REAL' | 'DEMO' | 'QA_TEST';
    roles: string[];
    createdAt: string;
  }>;
}

export function createIdempotencyKey(prefix = 'jusoor'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

export async function fetchMyWallet(): Promise<WalletOverviewResponse> {
  return apiFetch<WalletOverviewResponse>('/api/wallet');
}

export async function fetchMyDisputes(): Promise<{ disputes: WalletDisputeItem[] }> {
  return apiFetch<{ disputes: WalletDisputeItem[] }>('/api/disputes/mine');
}

export async function openPaymentDispute(payload: {
  paymentId?: number;
  serviceType?: 'COURSE_ENROLLMENT' | 'TASK_OFFER' | 'BOOKING' | 'SESSION_ENROLLMENT';
  entityId?: number;
  reason: string;
  details: string;
}): Promise<{ dispute: WalletDisputeItem; message: string }> {
  return apiFetch<{ dispute: WalletDisputeItem; message: string }>('/api/disputes', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function confirmCourseCompletion(courseId: number): Promise<{
  confirmed: boolean;
  earningsReleased: boolean;
  payment: WalletPaymentItem | null;
}> {
  return apiFetch(`/api/courses/${courseId}/confirm-completion`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function cancelCourseEnrollment(
  courseId: number,
  reason?: string
): Promise<{
  enrollment: { id: number; status: string };
  payment: WalletPaymentItem | null;
  refunded: boolean;
}> {
  return apiFetch(`/api/courses/${courseId}/cancel-enrollment`, {
    method: 'POST',
    body: JSON.stringify(reason ? { reason } : {}),
  });
}

export async function confirmSessionEnrollmentCompletion(
  enrollmentId: number
): Promise<{
  confirmed: boolean;
  earningsReleased: boolean;
  payment: WalletPaymentItem | null;
}> {
  return apiFetch(`/api/session-enrollments/${enrollmentId}/confirm-completion`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function fetchAdminWalletOverview(): Promise<AdminWalletOverviewResponse> {
  return apiFetch<AdminWalletOverviewResponse>('/api/admin/wallet/overview');
}

export async function fetchAdminWalletTransactions(params?: {
  type?: string;
  serviceType?: string;
  origin?: string;
  userId?: number;
  q?: string;
}): Promise<{ transactions: Array<WalletTransactionItem & { recordOrigin?: string }> }> {
  const qs = new URLSearchParams();
  if (params?.type) qs.set('type', params.type);
  if (params?.serviceType) qs.set('serviceType', params.serviceType);
  if (params?.origin) qs.set('origin', params.origin);
  if (params?.userId) qs.set('userId', String(params.userId));
  if (params?.q) qs.set('q', params.q);
  const query = qs.toString();
  return apiFetch(`/api/admin/wallet/transactions${query ? `?${query}` : ''}`);
}

export async function fetchAdminUserWallet(userId: number): Promise<
  WalletOverviewResponse & {
    user: {
      id: number;
      fullName: string;
      email: string;
      accountStatus: string;
      isDemo: boolean;
      recordOrigin?: string;
    };
  }
> {
  return apiFetch(`/api/admin/wallet/users/${userId}`);
}

export async function adjustAdminUserWallet(payload: {
  targetUserId: number;
  direction: 'CREDIT' | 'DEBIT';
  amount: number;
  reason: string;
  idempotencyKey?: string;
}): Promise<{ wallet: WalletSummary; transaction: WalletTransactionItem; idempotentReplay?: boolean }> {
  return apiFetch('/api/admin/wallet/adjust', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function previewAdminWelcomeBackfill(): Promise<WelcomeBackfillPreviewResponse> {
  return apiFetch<WelcomeBackfillPreviewResponse>('/api/admin/wallet/welcome-backfill/preview');
}

export async function executeAdminWelcomeBackfill(payload: {
  userIds?: number[];
  includeDemo?: boolean;
  includeQa?: boolean;
}): Promise<{
  grantedCount: number;
  skippedCount: number;
  totalCreditedAmount: number;
}> {
  return apiFetch('/api/admin/wallet/welcome-backfill/execute', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function triggerAdminEscrowReleaseCheck(): Promise<{
  checkedCount: number;
  releasedCount: number;
}> {
  return apiFetch('/api/admin/wallet/process-escrow-releases', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function fetchAdminDisputes(status?: string): Promise<{
  disputes: Array<WalletDisputeItem & { recordOrigin?: string }>;
}> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  return apiFetch(`/api/admin/disputes${qs}`);
}

export async function resolveAdminDispute(
  disputeId: number,
  payload: {
    decision: 'RELEASE_TO_PROVIDER' | 'REFUND_BUYER';
    resolutionNote: string;
  }
): Promise<{ dispute: WalletDisputeItem; message: string }> {
  return apiFetch(`/api/admin/disputes/${disputeId}/resolve`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface CheckoutPreviewItem {
  serviceType: 'COURSE_ENROLLMENT' | 'TASK_OFFER' | 'BOOKING' | 'SESSION_ENROLLMENT';
  entitySummary: {
    id: number;
    secondaryId?: number;
  };
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  providerId: number;
  providerName: string;
  originalPrice: number;
  buyerFee: number;
  totalAmount: number;
  currency: string;
  commissionRatePercent: number;
  platformCommissionPreview: number;
  providerNetPreview: number;
  escrowDays: number;
  isFree: boolean;
  wallet: {
    availableBalance: number;
    isFrozen: boolean;
  };
  hasSufficientBalance: boolean;
  missingAmount: number;
  eligible: boolean;
  ineligibleCode: string | null;
  ineligibleReason: string | null;
  serviceReturnUrl: string;
  successPrimaryUrl: string;
  successPrimaryLabel: string;
}

export interface CheckoutPreviewResponse {
  preview: CheckoutPreviewItem;
  disclaimer: string;
  shortDisclaimer: string;
  virtualBadge: string;
}

export async function fetchCheckoutPreview(
  target:
    | { type: 'COURSE_ENROLLMENT'; courseId: number }
    | { type: 'TASK_OFFER'; taskId: number; offerId: number }
    | { type: 'BOOKING'; availabilityId: number }
    | { type: 'SESSION_ENROLLMENT'; sessionId: number }
): Promise<CheckoutPreviewResponse> {
  const qs = new URLSearchParams();
  qs.set('type', target.type);
  if (target.type === 'COURSE_ENROLLMENT') {
    qs.set('courseId', String(target.courseId));
  } else if (target.type === 'TASK_OFFER') {
    qs.set('taskId', String(target.taskId));
    qs.set('offerId', String(target.offerId));
  } else if (target.type === 'BOOKING') {
    qs.set('availabilityId', String(target.availabilityId));
  } else {
    qs.set('sessionId', String(target.sessionId));
  }
  return apiFetch<CheckoutPreviewResponse>(`/api/checkout/preview?${qs.toString()}`);
}






