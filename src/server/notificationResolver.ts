import { eq, and, or, desc, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  notifications,
  users,
  conversations,
  conversationMembers,
  educationalTasks,
  taskOffers,
  bookings,
  teachingSessions,
  sessionEnrollments,
  courses,
  courseLessons,
  enrollments,
} from '../db/schema.ts';

export type NotificationDbRow = typeof notifications.$inferSelect;

export interface ResolvedNotificationPayload {
  id: number;
  userId: number;
  type: string;
  title: string;
  body: string;
  linkUrl: string | null;
  relatedEntityType: string | null;
  relatedEntityId: number | null;
  senderUserId: number | null;
  senderName: string | null;
  conversationId: number | null;
  taskId: number | null;
  offerId: number | null;
  bookingId: number | null;
  sessionId: number | null;
  courseId: number | null;
  lessonId: number | null;
  isRead: boolean;
  createdAt: Date;
  targetUrl: string;
  available: boolean;
  unavailableReason: string | null;
  fallbackUrl: string;
  entityLabel: string | null;
}

function parseLinkIds(linkUrl?: string | null): {
  taskId: number | null;
  courseId: number | null;
  lessonId: number | null;
  conversationId: number | null;
  bookingId: number | null;
  sessionId: number | null;
  offerId: number | null;
  focus: string | null;
} {
  const result = {
    taskId: null as number | null,
    courseId: null as number | null,
    lessonId: null as number | null,
    conversationId: null as number | null,
    bookingId: null as number | null,
    sessionId: null as number | null,
    offerId: null as number | null,
    focus: null as string | null,
  };
  if (!linkUrl) return result;
  try {
    const parsed = new URL(linkUrl, 'https://jusoor.local');
    const path = parsed.pathname;
    const taskMatch = path.match(/^\/tasks\/(\d+)$/);
    if (taskMatch) result.taskId = Number(taskMatch[1]);
    const courseMatch = path.match(/^\/courses\/(\d+)$/);
    if (courseMatch) result.courseId = Number(courseMatch[1]);
    const msgMatch = path.match(/^\/messages\/(\d+)$/);
    if (msgMatch) result.conversationId = Number(msgMatch[1]);

    const qLesson = Number(parsed.searchParams.get('lessonId'));
    if (Number.isInteger(qLesson) && qLesson > 0) result.lessonId = qLesson;
    const qBooking = Number(parsed.searchParams.get('bookingId'));
    if (Number.isInteger(qBooking) && qBooking > 0) result.bookingId = qBooking;
    const qSession = Number(parsed.searchParams.get('sessionId'));
    if (Number.isInteger(qSession) && qSession > 0) result.sessionId = qSession;
    const qOffer = Number(parsed.searchParams.get('offerId'));
    if (Number.isInteger(qOffer) && qOffer > 0) result.offerId = qOffer;
    const qFocus = parsed.searchParams.get('focus');
    if (qFocus) result.focus = qFocus;
  } catch {
    // ignore invalid URL
  }
  return result;
}

function extractQuotedTitle(text?: string | null): string | null {
  if (!text) return null;
  const m = text.match(/"([^"]{3,160})"/);
  return m ? m[1].trim() : null;
}

function isTaskNotificationType(type: string, parsedLinkTaskId: number | null, row: NotificationDbRow): boolean {
  const upper = type.toUpperCase();
  if (
    [
      'TASK_OFFER',
      'OFFER_ACCEPTED',
      'TASK_ACCEPTED',
      'TASK_STATUS',
      'TASK_STARTED',
      'TASK_SUBMITTED',
      'TASK_DELIVERED',
      'TASK_COMPLETED',
      'TASK_CANCELLED',
      'TASK_DISPUTED',
    ].includes(upper)
  ) {
    return true;
  }
  if (row.taskId || row.relatedEntityType === 'TASK' || row.relatedEntityType === 'TASK_OFFER') {
    return true;
  }
  if (upper === 'SYSTEM' && parsedLinkTaskId !== null) {
    return true;
  }
  return false;
}

function isCourseNotificationType(type: string, parsedLinkCourseId: number | null, row: NotificationDbRow): boolean {
  const upper = type.toUpperCase();
  if (['COURSE', 'COURSE_ENROLLMENT', 'LESSON'].includes(upper)) {
    return true;
  }
  if (row.courseId || row.lessonId || row.relatedEntityType === 'COURSE' || row.relatedEntityType === 'LESSON') {
    return true;
  }
  if (upper === 'SYSTEM' && parsedLinkCourseId !== null) {
    return true;
  }
  return false;
}

function isBookingOrSessionNotificationType(type: string, row: NotificationDbRow): boolean {
  const upper = type.toUpperCase();
  if (
    [
      'BOOKING',
      'APPOINTMENT',
      'APPOINTMENT_CONFIRMED',
      'APPOINTMENT_CANCELLED',
      'TEACHING_SESSION',
      'SESSION_BOOKED',
      'SESSION_UPDATED',
      'SESSION_CANCELLED',
    ].includes(upper)
  ) {
    return true;
  }
  if (
    row.bookingId ||
    row.sessionId ||
    row.relatedEntityType === 'BOOKING' ||
    row.relatedEntityType === 'TEACHING_SESSION'
  ) {
    return true;
  }
  return false;
}

/**
 * Resolves a single notification against live DB state & strict RBAC for the recipient user.
 */
export async function resolveSingleNotificationForUser(params: {
  userId: number;
  userRoles: string[];
  row: NotificationDbRow;
  senderNameMap?: Map<number, string>;
}): Promise<ResolvedNotificationPayload> {
  const { userId, userRoles, row } = params;
  const isAdmin = userRoles.includes('ADMIN');
  const parsedIds = parseLinkIds(row.linkUrl);
  const typeUpper = (row.type || 'SYSTEM').trim().toUpperCase();

  let senderName: string | null = null;
  if (row.senderUserId) {
    if (params.senderNameMap?.has(row.senderUserId)) {
      senderName = params.senderNameMap.get(row.senderUserId) || null;
    } else {
      const [senderRow] = await db
        .select({ fullName: users.fullName })
        .from(users)
        .where(eq(users.id, row.senderUserId))
        .limit(1);
      senderName = senderRow?.fullName || null;
    }
  }

  const basePayload = {
    id: row.id,
    userId: row.userId,
    type: row.type,
    title: row.title,
    body: row.body,
    linkUrl: row.linkUrl,
    relatedEntityType: row.relatedEntityType ?? null,
    relatedEntityId: row.relatedEntityId ?? null,
    senderUserId: row.senderUserId ?? null,
    senderName,
    conversationId: row.conversationId ?? parsedIds.conversationId,
    taskId: row.taskId ?? parsedIds.taskId,
    offerId: row.offerId ?? parsedIds.offerId,
    bookingId: row.bookingId ?? parsedIds.bookingId,
    sessionId: row.sessionId ?? parsedIds.sessionId,
    courseId: row.courseId ?? parsedIds.courseId,
    lessonId: row.lessonId ?? parsedIds.lessonId,
    isRead: row.isRead,
    createdAt: row.createdAt,
  };

  // 1. MESSAGE notifications -> exact /messages/:conversationId
  if (typeUpper === 'MESSAGE') {
    let targetConvId =
      row.conversationId ??
      parsedIds.conversationId ??
      (row.relatedEntityType === 'CONVERSATION' ? row.relatedEntityId : null);

    // Fallback inference for legacy MESSAGE rows created without conversationId
    if (!targetConvId) {
      if (row.taskId || parsedIds.taskId) {
        const tId = row.taskId ?? parsedIds.taskId!;
        const taskConvs = await db
          .select({ id: conversations.id })
          .from(conversations)
          .innerJoin(
            conversationMembers,
            eq(conversationMembers.conversationId, conversations.id)
          )
          .where(
            and(
              eq(conversations.taskId, tId),
              eq(conversationMembers.userId, userId)
            )
          )
          .orderBy(desc(conversations.updatedAt))
          .limit(1);
        targetConvId = taskConvs[0]?.id ?? null;
      }

      if (!targetConvId) {
        const myConvs = await db
          .select({
            id: conversations.id,
            subject: conversations.subject,
          })
          .from(conversations)
          .innerJoin(
            conversationMembers,
            eq(conversationMembers.conversationId, conversations.id)
          )
          .where(eq(conversationMembers.userId, userId))
          .orderBy(desc(conversations.updatedAt))
          .limit(20);

        if (row.senderUserId) {
          for (const mc of myConvs) {
            const [senderMember] = await db
              .select({ id: conversationMembers.id })
              .from(conversationMembers)
              .where(
                and(
                  eq(conversationMembers.conversationId, mc.id),
                  eq(conversationMembers.userId, row.senderUserId)
                )
              )
              .limit(1);
            if (senderMember) {
              targetConvId = mc.id;
              break;
            }
          }
        }
        if (!targetConvId && myConvs.length === 1) {
          targetConvId = myConvs[0].id;
        } else if (!targetConvId && myConvs.length > 1) {
          // Match subject snippet if present in notification body
          const matched = myConvs.find((c) => row.body.includes(c.subject));
          targetConvId = matched?.id ?? myConvs[0].id;
        }
      }
    }

    if (targetConvId) {
      const [convCheck] = await db
        .select({
          id: conversations.id,
          subject: conversations.subject,
        })
        .from(conversations)
        .innerJoin(
          conversationMembers,
          eq(conversationMembers.conversationId, conversations.id)
        )
        .where(
          and(
            eq(conversations.id, targetConvId),
            eq(conversationMembers.userId, userId)
          )
        )
        .limit(1);

      if (convCheck) {
        return {
          ...basePayload,
          conversationId: convCheck.id,
          targetUrl: `/messages/${convCheck.id}`,
          available: true,
          unavailableReason: null,
          fallbackUrl: '/messages',
          entityLabel: convCheck.subject,
        };
      }
    }

    return {
      ...basePayload,
      targetUrl: '/messages',
      available: false,
      unavailableReason:
        'تعذر العثور على المحادثة المرتبطة بهذا الإشعار أو لم تعد عضواً فيها.',
      fallbackUrl: '/messages',
      entityLabel: null,
    };
  }

  // 2. TASK notifications (TASK_OFFER, OFFER_ACCEPTED, TASK_SUBMITTED, TASK_STATUS, SYSTEM task updates)
  if (isTaskNotificationType(typeUpper, parsedIds.taskId, row)) {
    const tId =
      row.taskId ??
      parsedIds.taskId ??
      (row.relatedEntityType === 'TASK' ? row.relatedEntityId : null);

    if (!tId) {
      return {
        ...basePayload,
        targetUrl: '/tasks',
        available: false,
        unavailableReason: 'المهمة المرتبطة بهذا الإشعار غير محددة.',
        fallbackUrl: '/tasks',
        entityLabel: null,
      };
    }

    const [taskRow] = await db
      .select({
        id: educationalTasks.id,
        title: educationalTasks.title,
        status: educationalTasks.status,
        studentUserId: educationalTasks.studentUserId,
        studentStatus: users.accountStatus,
      })
      .from(educationalTasks)
      .innerJoin(users, eq(educationalTasks.studentUserId, users.id))
      .where(eq(educationalTasks.id, tId))
      .limit(1);

    if (!taskRow) {
      return {
        ...basePayload,
        taskId: tId,
        targetUrl: '/tasks',
        available: false,
        unavailableReason: 'هذه المهمة التعليمية غير موجودة أو تم حذفها.',
        fallbackUrl: '/tasks',
        entityLabel: null,
      };
    }

    const [offerMembership] = await db
      .select({ id: taskOffers.id })
      .from(taskOffers)
      .where(
        and(eq(taskOffers.taskId, tId), eq(taskOffers.teacherUserId, userId))
      )
      .limit(1);

    const isOwner = taskRow.studentUserId === userId;
    const hasOffer = Boolean(offerMembership);
    const isPublicOpen =
      taskRow.studentStatus === 'ACTIVE' &&
      (taskRow.status === 'OPEN' || taskRow.status === 'OFFERS_RECEIVED');

    if (!isAdmin && !isOwner && !hasOffer && !isPublicOpen) {
      return {
        ...basePayload,
        taskId: tId,
        targetUrl: '/tasks',
        available: false,
        unavailableReason: 'لا تملك صلاحية الوصول إلى هذه المهمة التعليمية.',
        fallbackUrl: '/tasks',
        entityLabel: taskRow.title,
      };
    }

    let focus = parsedIds.focus;
    if (!focus) {
      if (typeUpper === 'TASK_OFFER') {
        focus = 'offers';
      } else if (
        typeUpper === 'TASK_SUBMITTED' ||
        typeUpper === 'TASK_DELIVERED' ||
        row.body.includes('التسليم') ||
        row.body.includes('مكتملة')
      ) {
        focus = 'deliverables';
      } else {
        focus = 'status';
      }
    }

    const qs = new URLSearchParams();
    if (focus) qs.set('focus', focus);
    const offerId = row.offerId ?? parsedIds.offerId;
    if (offerId && focus === 'offers') {
      qs.set('offerId', String(offerId));
    }

    return {
      ...basePayload,
      taskId: taskRow.id,
      targetUrl: `/tasks/${taskRow.id}?${qs.toString()}`,
      available: true,
      unavailableReason: null,
      fallbackUrl: '/tasks',
      entityLabel: taskRow.title,
    };
  }

  // 3. COURSE & LESSON notifications
  if (isCourseNotificationType(typeUpper, parsedIds.courseId, row)) {
    const cId =
      row.courseId ??
      parsedIds.courseId ??
      (row.relatedEntityType === 'COURSE' ? row.relatedEntityId : null);

    if (!cId) {
      return {
        ...basePayload,
        targetUrl: '/courses',
        available: false,
        unavailableReason: 'الدورة التدريبية غير موجودة.',
        fallbackUrl: '/courses',
        entityLabel: null,
      };
    }

    const [courseRow] = await db
      .select({
        id: courses.id,
        title: courses.title,
        status: courses.status,
        instructorUserId: courses.instructorUserId,
      })
      .from(courses)
      .where(eq(courses.id, cId))
      .limit(1);

    if (!courseRow) {
      return {
        ...basePayload,
        courseId: cId,
        targetUrl: '/courses',
        available: false,
        unavailableReason: 'هذه الدورة التدريبية لم تعد متوفرة أو تم حذفها.',
        fallbackUrl: '/courses',
        entityLabel: null,
      };
    }

    const [enrRow] = await db
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(and(eq(enrollments.courseId, cId), eq(enrollments.studentUserId, userId)))
      .limit(1);

    const canViewCourse =
      courseRow.status === 'PUBLISHED' ||
      courseRow.instructorUserId === userId ||
      Boolean(enrRow) ||
      isAdmin;

    if (!canViewCourse) {
      return {
        ...basePayload,
        courseId: cId,
        targetUrl: '/courses',
        available: false,
        unavailableReason: 'هذه الدورة غير متاحة للعرض حالياً.',
        fallbackUrl: '/courses',
        entityLabel: courseRow.title,
      };
    }

    let validLessonId: number | null = null;
    const requestedLessonId =
      row.lessonId ??
      parsedIds.lessonId ??
      (row.relatedEntityType === 'LESSON' ? row.relatedEntityId : null);
    if (requestedLessonId) {
      const [lessonRow] = await db
        .select({ id: courseLessons.id })
        .from(courseLessons)
        .where(
          and(
            eq(courseLessons.id, requestedLessonId),
            eq(courseLessons.courseId, cId)
          )
        )
        .limit(1);
      validLessonId = lessonRow?.id ?? null;
    }

    const targetUrl = validLessonId
      ? `/courses/${cId}?lessonId=${validLessonId}`
      : `/courses/${cId}`;

    return {
      ...basePayload,
      courseId: cId,
      lessonId: validLessonId,
      targetUrl,
      available: true,
      unavailableReason: null,
      fallbackUrl: '/courses',
      entityLabel: courseRow.title,
    };
  }

  // 4. BOOKING & TEACHING SESSION notifications
  if (isBookingOrSessionNotificationType(typeUpper, row)) {
    const explicitSessionId =
      row.sessionId ??
      parsedIds.sessionId ??
      (row.relatedEntityType === 'TEACHING_SESSION' ? row.relatedEntityId : null);

    if (explicitSessionId) {
      const [sess] = await db
        .select({
          id: teachingSessions.id,
          title: teachingSessions.title,
          teacherUserId: teachingSessions.teacherUserId,
          status: teachingSessions.status,
        })
        .from(teachingSessions)
        .where(eq(teachingSessions.id, explicitSessionId))
        .limit(1);

      if (!sess) {
        return {
          ...basePayload,
          sessionId: explicitSessionId,
          targetUrl: '/dashboard?section=my-sessions',
          available: false,
          unavailableReason: 'الجلسة التعليمية غير موجودة أو تم حذفها.',
          fallbackUrl: '/dashboard?section=my-sessions',
          entityLabel: null,
        };
      }

      if (sess.teacherUserId === userId || isAdmin) {
        return {
          ...basePayload,
          sessionId: sess.id,
          targetUrl: `/dashboard?section=manage-sessions&sessionId=${sess.id}`,
          available: true,
          unavailableReason: null,
          fallbackUrl: '/dashboard?section=manage-sessions',
          entityLabel: sess.title,
        };
      }

      const [myEnr] = await db
        .select({ id: sessionEnrollments.id })
        .from(sessionEnrollments)
        .where(
          and(
            eq(sessionEnrollments.sessionId, sess.id),
            eq(sessionEnrollments.studentUserId, userId)
          )
        )
        .limit(1);

      if (myEnr) {
        return {
          ...basePayload,
          sessionId: sess.id,
          targetUrl: `/dashboard?section=my-sessions&sessionId=${sess.id}`,
          available: true,
          unavailableReason: null,
          fallbackUrl: '/dashboard?section=my-sessions',
          entityLabel: sess.title,
        };
      }

      return {
        ...basePayload,
        sessionId: sess.id,
        targetUrl: `/providers?focus=sessions&sessionId=${sess.id}`,
        available: sess.status === 'OPEN',
        unavailableReason:
          sess.status === 'OPEN'
            ? null
            : 'الجلسة التعليمية غير متاحة للتسجيل حالياً.',
        fallbackUrl: '/providers',
        entityLabel: sess.title,
      };
    }

    const explicitBookingId =
      row.bookingId ??
      parsedIds.bookingId ??
      (row.relatedEntityType === 'BOOKING' ? row.relatedEntityId : null);

    if (explicitBookingId) {
      const [bookingRow] = await db
        .select({
          id: bookings.id,
          topic: bookings.topic,
          studentUserId: bookings.studentUserId,
          providerUserId: bookings.providerUserId,
        })
        .from(bookings)
        .where(eq(bookings.id, explicitBookingId))
        .limit(1);

      if (!bookingRow) {
        return {
          ...basePayload,
          bookingId: explicitBookingId,
          targetUrl: '/providers?focus=bookings',
          available: false,
          unavailableReason: 'الحجز المرتبط بهذا الإشعار غير موجود.',
          fallbackUrl: '/providers?focus=bookings',
          entityLabel: null,
        };
      }

      const isBookingParticipant =
        bookingRow.studentUserId === userId ||
        bookingRow.providerUserId === userId ||
        isAdmin;

      if (!isBookingParticipant) {
        return {
          ...basePayload,
          bookingId: explicitBookingId,
          targetUrl: '/providers?focus=bookings',
          available: false,
          unavailableReason: 'غير مصرح لك بالوصول إلى بيانات هذا الحجز.',
          fallbackUrl: '/providers?focus=bookings',
          entityLabel: bookingRow.topic,
        };
      }

      return {
        ...basePayload,
        bookingId: bookingRow.id,
        targetUrl: `/providers?focus=bookings&bookingId=${bookingRow.id}`,
        available: true,
        unavailableReason: null,
        fallbackUrl: '/providers?focus=bookings',
        entityLabel: bookingRow.topic,
      };
    }

    // Legacy BOOKING rows without structured sessionId/bookingId:
    // Try matching teaching session by quoted title in notification body
    const quotedTitle = extractQuotedTitle(row.body);
    if (quotedTitle) {
      const matchedSessions = await db
        .select({
          id: teachingSessions.id,
          title: teachingSessions.title,
          teacherUserId: teachingSessions.teacherUserId,
        })
        .from(teachingSessions)
        .where(eq(teachingSessions.title, quotedTitle))
        .orderBy(desc(teachingSessions.createdAt))
        .limit(5);

      for (const ms of matchedSessions) {
        if (ms.teacherUserId === userId) {
          return {
            ...basePayload,
            sessionId: ms.id,
            targetUrl: `/dashboard?section=manage-sessions&sessionId=${ms.id}`,
            available: true,
            unavailableReason: null,
            fallbackUrl: '/dashboard?section=manage-sessions',
            entityLabel: ms.title,
          };
        }
        const [enr] = await db
          .select({ id: sessionEnrollments.id })
          .from(sessionEnrollments)
          .where(
            and(
              eq(sessionEnrollments.sessionId, ms.id),
              eq(sessionEnrollments.studentUserId, userId)
            )
          )
          .limit(1);
        if (enr) {
          return {
            ...basePayload,
            sessionId: ms.id,
            targetUrl: `/dashboard?section=my-sessions&sessionId=${ms.id}`,
            available: true,
            unavailableReason: null,
            fallbackUrl: '/dashboard?section=my-sessions',
            entityLabel: ms.title,
          };
        }
      }
    }

    if (row.linkUrl === '/bookings' || row.title.includes('حجز جلسة') || row.title.includes('تأكيد جلسة')) {
      const [latestBooking] = await db
        .select({ id: bookings.id, topic: bookings.topic })
        .from(bookings)
        .where(or(eq(bookings.studentUserId, userId), eq(bookings.providerUserId, userId)))
        .orderBy(desc(bookings.createdAt))
        .limit(1);
      if (latestBooking) {
        return {
          ...basePayload,
          bookingId: latestBooking.id,
          targetUrl: `/providers?focus=bookings&bookingId=${latestBooking.id}`,
          available: true,
          unavailableReason: null,
          fallbackUrl: '/providers?focus=bookings',
          entityLabel: latestBooking.topic,
        };
      }
      return {
        ...basePayload,
        targetUrl: '/providers?focus=bookings',
        available: true,
        unavailableReason: null,
        fallbackUrl: '/providers',
        entityLabel: null,
      };
    }

    if (row.linkUrl === '/providers') {
      return {
        ...basePayload,
        targetUrl: '/providers?focus=sessions',
        available: true,
        unavailableReason: null,
        fallbackUrl: '/providers',
        entityLabel: null,
      };
    }

    return {
      ...basePayload,
      targetUrl: '/dashboard?section=my-sessions',
      available: true,
      unavailableReason: null,
      fallbackUrl: '/dashboard',
      entityLabel: null,
    };
  }

  // 5. Fallback for general SYSTEM notifications
  const fallbackTarget =
    row.linkUrl && row.linkUrl.startsWith('/') ? row.linkUrl : '/dashboard';
  return {
    ...basePayload,
    targetUrl: fallbackTarget,
    available: true,
    unavailableReason: null,
    fallbackUrl: '/dashboard',
    entityLabel: null,
  };
}

/**
 * Enriches a list of notifications with sender names & accurate targetUrls.
 */
export async function resolveNotificationListForUser(
  userId: number,
  userRoles: string[],
  rows: NotificationDbRow[]
): Promise<ResolvedNotificationPayload[]> {
  if (rows.length === 0) return [];
  const senderIds = Array.from(
    new Set(
      rows
        .map((r) => r.senderUserId)
        .filter((id): id is number => typeof id === 'number' && id > 0)
    )
  );

  const senderNameMap = new Map<number, string>();
  if (senderIds.length > 0) {
    const senderRows = await db
      .select({ id: users.id, fullName: users.fullName })
      .from(users)
      .where(inArray(users.id, senderIds));
    for (const s of senderRows) {
      senderNameMap.set(s.id, s.fullName);
    }
  }

  return Promise.all(
    rows.map((row) =>
      resolveSingleNotificationForUser({
        userId,
        userRoles,
        row,
        senderNameMap,
      })
    )
  );
}
