import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  detectImageFormatFromBytes,
  detectMessageAttachmentSignature,
  detectTaskAttachmentSignature,
  getMaxBytesForMessageAttachmentKind,
  MAX_COURSE_IMAGE_BYTES,
  MAX_MESSAGE_VIDEO_BYTES,
  MAX_TASK_ATTACHMENT_BYTES,
  sanitizeAttachmentDisplayName,
  validateCourseImageMeta,
  validateMessageAttachmentMeta,
  validateTaskAttachmentMeta,
  type MessageAttachmentKind,
} from '../lib/domain.ts';

export type UploadCategory = 'courses' | 'centers' | 'tasks' | 'messages';

const UPLOADS_ROOT = path.resolve(process.cwd(), 'uploads');
const SAFE_FILENAME_PATTERN = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/;
const SAFE_TASK_FILENAME_PATTERN =
  /^task-\d+-[a-zA-Z0-9_-]+\.(pdf|doc|docx|ppt|pptx|xls|xlsx|txt|jpg|jpeg|png|zip)$/;
const SAFE_MESSAGE_FILENAME_PATTERN =
  /^msg-\d+-\d+-[a-zA-Z0-9_-]+\.(pdf|doc|docx|ppt|pptx|xls|xlsx|txt|jpg|jpeg|png|webp|zip|mp4|webm)$/;

export function getCategoryDir(category: UploadCategory): string {
  return path.resolve(UPLOADS_ROOT, category);
}

export async function ensureUploadDir(category: UploadCategory): Promise<string> {
  const dir = getCategoryDir(category);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export function resolveSafeUploadPath(
  category: UploadCategory,
  filename: string
): string | null {
  if (!SAFE_FILENAME_PATTERN.test(filename)) {
    return null;
  }
  const baseDir = getCategoryDir(category);
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

export async function saveValidatedImageUpload(params: {
  category: UploadCategory;
  centerId?: number | null;
  userId?: number | null;
  mimeType: string;
  fileName?: string;
  buffer: Buffer;
}): Promise<{
  ok: true;
  filename: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
} | {
  ok: false;
  status: number;
  error: string;
}> {
  if (!Buffer.isBuffer(params.buffer) || params.buffer.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'لم يتم استلام ملف الصورة أو أن الملف فارغ.',
    };
  }

  if (params.buffer.length > MAX_COURSE_IMAGE_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'حجم الصورة يتجاوز الحد الأقصى المسموح به (5 ميجابايت).',
    };
  }

  const metaCheck = validateCourseImageMeta({
    mimeType: params.mimeType,
    sizeBytes: params.buffer.length,
    fileName: params.fileName,
  });
  if (!metaCheck.valid) {
    return {
      ok: false,
      status: 400,
      error: metaCheck.error || 'ملف الصورة غير صالح.',
    };
  }

  const detectedExt = detectImageFormatFromBytes(params.buffer);
  if (!detectedExt) {
    return {
      ok: false,
      status: 400,
      error: 'محتوى الملف لا يطابق صورة صالحة بصيغة JPEG أو PNG أو WebP.',
    };
  }

  const prefix = params.category === 'courses' ? 'course' : 'center';
  const ownerTag =
    params.centerId !== undefined && params.centerId !== null
      ? `c${params.centerId}`
      : params.userId !== undefined && params.userId !== null
      ? `u${params.userId}`
      : 'p0';
  const filename = `${prefix}-${ownerTag}-${crypto.randomUUID()}.${detectedExt}`;
  const dir = await ensureUploadDir(params.category);
  const fullPath = path.resolve(dir, filename);
  if (!fullPath.startsWith(dir + path.sep)) {
    return { ok: false, status: 400, error: 'مسار الحفظ غير صالح.' };
  }

  await fs.writeFile(fullPath, params.buffer);

  const canonicalMime =
    detectedExt === 'jpg'
      ? 'image/jpeg'
      : detectedExt === 'png'
      ? 'image/png'
      : 'image/webp';

  return {
    ok: true,
    filename,
    url: `/uploads/${params.category}/${filename}`,
    mimeType: canonicalMime,
    sizeBytes: params.buffer.length,
  };
}

export async function deleteUploadedImageByUrl(url?: string | null): Promise<void> {
  if (!url) return;
  const coursePrefix = '/uploads/courses/';
  const centerPrefix = '/uploads/centers/';

  let category: UploadCategory | null = null;
  let filename = '';

  if (url.startsWith(coursePrefix)) {
    category = 'courses';
    filename = url.slice(coursePrefix.length);
  } else if (url.startsWith(centerPrefix)) {
    category = 'centers';
    filename = url.slice(centerPrefix.length);
  } else {
    return; // Never touch seeded or external assets
  }

  const resolved = resolveSafeUploadPath(category, filename);
  if (!resolved) return;

  try {
    await fs.unlink(resolved);
  } catch {
    // Ignore ENOENT if file already removed
  }
}

export function isAllowedStoredImageUrl(
  url?: string | null,
  expectedCategory?: UploadCategory
): boolean {
  if (!url) return true;
  if (url.startsWith('data:')) return false;
  if (url.startsWith('/src/assets/images/')) return true;
  if (url.startsWith('/uploads/courses/')) {
    if (expectedCategory && expectedCategory !== 'courses') return false;
    const filename = url.slice('/uploads/courses/'.length);
    return SAFE_FILENAME_PATTERN.test(filename);
  }
  if (url.startsWith('/uploads/centers/')) {
    if (expectedCategory && expectedCategory !== 'centers') return false;
    const filename = url.slice('/uploads/centers/'.length);
    return SAFE_FILENAME_PATTERN.test(filename);
  }
  return false;
}

export function resolveSafeTaskAttachmentPath(storageKey?: string | null): string | null {
  if (!storageKey || !SAFE_TASK_FILENAME_PATTERN.test(storageKey)) {
    return null;
  }
  const baseDir = getCategoryDir('tasks');
  const resolved = path.resolve(baseDir, storageKey);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

export async function saveValidatedTaskAttachmentUpload(params: {
  taskId: number;
  mimeType: string;
  fileName?: string;
  buffer: Buffer;
  existingCount: number;
  existingTotalBytes: number;
}): Promise<
  | {
      ok: true;
      storageKey: string;
      displayFileName: string;
      fileExtension: string;
      mimeType: string;
      sizeBytes: number;
    }
  | {
      ok: false;
      status: number;
      error: string;
    }
> {
  if (!Buffer.isBuffer(params.buffer) || params.buffer.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'لم يتم استلام الملف أو أن الملف فارغ.',
    };
  }

  if (params.buffer.length > MAX_TASK_ATTACHMENT_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'حجم الملف الواحد يتجاوز الحد الأقصى المسموح به (10 ميجابايت).',
    };
  }

  const displayFileName = sanitizeAttachmentDisplayName(params.fileName);
  const metaCheck = validateTaskAttachmentMeta({
    fileName: displayFileName,
    mimeType: params.mimeType,
    sizeBytes: params.buffer.length,
    existingCount: params.existingCount,
    existingTotalBytes: params.existingTotalBytes,
  });

  if (!metaCheck.valid || !metaCheck.extension || !metaCheck.canonicalMime) {
    return {
      ok: false,
      status: 400,
      error: metaCheck.error || 'ملف المرفق غير صالح.',
    };
  }

  const sigCheck = detectTaskAttachmentSignature(params.buffer, metaCheck.extension);
  if (!sigCheck.valid) {
    return {
      ok: false,
      status: 400,
      error: sigCheck.error || 'محتوى الملف لا يطابق الصيغة المعلنة.',
    };
  }

  const storageKey = `task-${params.taskId}-${crypto.randomUUID()}.${metaCheck.extension}`;
  const dir = await ensureUploadDir('tasks');
  const fullPath = path.resolve(dir, storageKey);
  if (!fullPath.startsWith(dir + path.sep)) {
    return { ok: false, status: 400, error: 'مسار الحفظ غير صالح.' };
  }

  await fs.writeFile(fullPath, params.buffer);

  return {
    ok: true,
    storageKey,
    displayFileName,
    fileExtension: metaCheck.extension,
    mimeType: metaCheck.canonicalMime,
    sizeBytes: params.buffer.length,
  };
}

export async function deleteTaskAttachmentFile(storageKey?: string | null): Promise<void> {
  const resolved = resolveSafeTaskAttachmentPath(storageKey);
  if (!resolved) return;
  try {
    await fs.unlink(resolved);
  } catch {
    // Ignore ENOENT if already deleted
  }
}

export function resolveSafeMessageAttachmentPath(storageKey?: string | null): string | null {
  if (!storageKey || !SAFE_MESSAGE_FILENAME_PATTERN.test(storageKey)) {
    return null;
  }
  const baseDir = getCategoryDir('messages');
  const resolved = path.resolve(baseDir, storageKey);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

export async function saveValidatedMessageAttachmentUpload(params: {
  conversationId: number;
  messageId: number;
  mimeType: string;
  fileName?: string;
  buffer: Buffer;
  existingCount: number;
  existingTotalBytes: number;
}): Promise<
  | {
      ok: true;
      storageKey: string;
      displayFileName: string;
      fileExtension: string;
      mimeType: string;
      attachmentKind: MessageAttachmentKind;
      sizeBytes: number;
    }
  | {
      ok: false;
      status: number;
      error: string;
    }
> {
  if (!Buffer.isBuffer(params.buffer) || params.buffer.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'لم يتم استلام المرفق أو أن الملف فارغ.',
    };
  }

  if (params.buffer.length > MAX_MESSAGE_VIDEO_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'حجم المرفق يتجاوز الحد الأقصى المسموح به (25 ميجابايت).',
    };
  }

  const displayFileName = sanitizeAttachmentDisplayName(params.fileName);
  const metaCheck = validateMessageAttachmentMeta({
    fileName: displayFileName,
    mimeType: params.mimeType,
    sizeBytes: params.buffer.length,
    existingCount: params.existingCount,
    existingTotalBytes: params.existingTotalBytes,
  });

  if (
    !metaCheck.valid ||
    !metaCheck.extension ||
    !metaCheck.canonicalMime ||
    !metaCheck.attachmentKind
  ) {
    const isTooLarge =
      metaCheck.attachmentKind &&
      params.buffer.length > getMaxBytesForMessageAttachmentKind(metaCheck.attachmentKind);
    return {
      ok: false,
      status: isTooLarge ? 413 : 400,
      error: metaCheck.error || 'ملف المرفق غير صالح.',
    };
  }

  const sigCheck = detectMessageAttachmentSignature(params.buffer, metaCheck.extension);
  if (!sigCheck.valid) {
    return {
      ok: false,
      status: 400,
      error: sigCheck.error || 'محتوى الملف لا يطابق الصيغة المعلنة.',
    };
  }

  const storageKey = `msg-${params.conversationId}-${params.messageId}-${crypto.randomUUID()}.${metaCheck.extension}`;
  const dir = await ensureUploadDir('messages');
  const fullPath = path.resolve(dir, storageKey);
  if (!fullPath.startsWith(dir + path.sep)) {
    return { ok: false, status: 400, error: 'مسار الحفظ غير صالح.' };
  }

  await fs.writeFile(fullPath, params.buffer);

  return {
    ok: true,
    storageKey,
    displayFileName,
    fileExtension: metaCheck.extension,
    mimeType: metaCheck.canonicalMime,
    attachmentKind: metaCheck.attachmentKind,
    sizeBytes: params.buffer.length,
  };
}

export async function deleteMessageAttachmentFile(storageKey?: string | null): Promise<void> {
  const resolved = resolveSafeMessageAttachmentPath(storageKey);
  if (!resolved) return;
  try {
    await fs.unlink(resolved);
  } catch {
    // Ignore ENOENT if already deleted
  }
}

