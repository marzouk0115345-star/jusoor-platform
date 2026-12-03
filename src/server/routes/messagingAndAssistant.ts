import fs from 'node:fs/promises';
import express, { Router } from 'express';
import { z } from 'zod';
import { eq, and, desc, asc, inArray, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  conversations,
  conversationMembers,
  messages,
  messageAttachments,
  notifications,
  users,
  courses,
  enrollments,
  progress,
  educationalTasks,
  taskOffers,
  bookings,
  payments,
  earnings,
  certificates,
  learningRoadmaps,
  roadmapSteps,
  aiRecommendations,
  providerProfiles,
  reports,
  userSkills,
  skills,
  teachingSessions,
  sessionEnrollments,
  subjects,
  fields,
  courseLessons,
  educationalStages,
  educationalGrades,
  educationalSystems,
  wallets,
  disputes,
} from '../../db/schema.ts';
import { requireAuth, type AuthRequest } from '../auth.ts';
import {
  classifyMessageAttachmentKind,
  formatOfflineAddress,
  getTaskAttachmentExtension,
  isOfflineDeliveryMode,
  resolveCourseFieldDisplay,
} from '../../lib/domain.ts';
import {
  AiServiceError,
  getAiConfigurationStatus,
  generateLearningDiagnosis,
} from '../ai.ts';
import {
  deleteMessageAttachmentFile,
  resolveSafeMessageAttachmentPath,
  saveValidatedMessageAttachmentUpload,
} from '../uploadStorage.ts';
import {
  resolveNotificationListForUser,
  resolveSingleNotificationForUser,
} from '../notificationResolver.ts';

const router = Router();

function formatMessageAttachmentForClient(
  conversationId: number,
  row: typeof messageAttachments.$inferSelect
) {
  const ext = row.fileExtension || getTaskAttachmentExtension(row.fileName);
  return {
    id: row.id,
    messageId: row.messageId,
    fileName: row.fileName,
    fileExtension: ext,
    mimeType: row.mimeType,
    fileSize: row.fileSize,
    attachmentKind:
      (row.attachmentKind as 'FILE' | 'IMAGE' | 'VIDEO') ||
      classifyMessageAttachmentKind(ext, row.mimeType),
    downloadUrl: `/api/conversations/${conversationId}/attachments/${row.id}/download`,
    createdAt: row.createdAt,
  };
}

router.get('/dashboard', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.authUser!.id;

    const [
      myEnrollments,
      myTasks,
      myBookings,
      myNotifications,
      myCerts,
      myCourses,
      myOffers,
      myEarnings,
      myConvMemberships,
      myWalletRows,
    ] = await Promise.all([
      db
        .select({
          enrollmentId: enrollments.id,
          courseId: courses.id,
          courseTitle: courses.title,
          thumbnailUrl: courses.thumbnailUrl,
          status: enrollments.status,
          completionPercent: progress.completionPercent,
        })
        .from(enrollments)
        .innerJoin(courses, eq(enrollments.courseId, courses.id))
        .leftJoin(progress, eq(progress.enrollmentId, enrollments.id))
        .where(eq(enrollments.studentUserId, uid))
        .orderBy(desc(enrollments.enrolledAt)),
      db
        .select()
        .from(educationalTasks)
        .where(eq(educationalTasks.studentUserId, uid))
        .orderBy(desc(educationalTasks.createdAt)),
      db
        .select()
        .from(bookings)
        .where(
          or(eq(bookings.studentUserId, uid), eq(bookings.providerUserId, uid))
        )
        .orderBy(desc(bookings.createdAt)),
      db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, uid))
        .orderBy(desc(notifications.createdAt))
        .limit(10),
      db.select().from(certificates).where(eq(certificates.userId, uid)),
      db
        .select({
          id: courses.id,
          title: courses.title,
          slug: courses.slug,
          subtitle: courses.subtitle,
          description: courses.description,
          customFieldName: courses.customFieldName,
          targetAudience: courses.targetAudience,
          fieldId: courses.fieldId,
          taxonomyFieldNameAr: fields.nameAr,
          subjectId: courses.subjectId,
          subjectNameAr: subjects.nameAr,
          stageId: courses.stageId,
          stageNameAr: educationalStages.nameAr,
          systemId: courses.systemId,
          gradeId: courses.gradeId,
          gradeNameAr: educationalGrades.nameAr,
          divisionId: courses.divisionId,
          pathwayId: courses.pathwayId,
          level: courses.level,
          language: courses.language,
          price: courses.price,
          currency: courses.currency,
          maxStudents: courses.maxStudents,
          enrollmentStatus: courses.enrollmentStatus,
          thumbnailUrl: courses.thumbnailUrl,
          coverImageKey: courses.coverImageKey,
          status: courses.status,
          centerId: courses.centerId,
          instructorId: courses.instructorUserId,
          instructorName: users.fullName,
          createdAt: courses.createdAt,
          updatedAt: courses.updatedAt,
        })
        .from(courses)
        .innerJoin(fields, eq(courses.fieldId, fields.id))
        .innerJoin(users, eq(courses.instructorUserId, users.id))
        .leftJoin(subjects, eq(courses.subjectId, subjects.id))
        .leftJoin(educationalStages, eq(courses.stageId, educationalStages.id))
        .leftJoin(educationalGrades, eq(courses.gradeId, educationalGrades.id))
        .where(eq(courses.instructorUserId, uid))
        .orderBy(desc(courses.createdAt)),
      db
        .select()
        .from(taskOffers)
        .where(eq(taskOffers.teacherUserId, uid))
        .orderBy(desc(taskOffers.createdAt)),
      db
        .select()
        .from(earnings)
        .where(eq(earnings.providerUserId, uid))
        .orderBy(desc(earnings.createdAt)),
      db
        .select({ conversationId: conversationMembers.conversationId })
        .from(conversationMembers)
        .where(eq(conversationMembers.userId, uid)),
      (async () => {
        await db
          .insert(wallets)
          .values({ userId: uid, currency: 'EGP' })
          .onConflictDoNothing({ target: wallets.userId });
        return db.select().from(wallets).where(eq(wallets.userId, uid)).limit(1);
      })(),
    ]);

    const taskIds = myTasks.map((t) => t.id);
    const receivedOffers =
      taskIds.length > 0
        ? await db
            .select({
              id: taskOffers.id,
              taskId: taskOffers.taskId,
              teacherName: users.fullName,
              proposedPrice: taskOffers.proposedPrice,
              status: taskOffers.status,
            })
            .from(taskOffers)
            .innerJoin(users, eq(taskOffers.teacherUserId, users.id))
            .where(inArray(taskOffers.taskId, taskIds))
        : [];

    const activeEarnings = myEarnings.filter(
      (e) => e.status !== 'REFUNDED' && e.status !== 'REVERSED'
    );
    const totalEarningsNet = activeEarnings.reduce(
      (sum, e) => sum + Number(e.netAmount),
      0
    );
    const myWallet = myWalletRows[0] || null;

    const recommendedCoursesRaw = await db
      .select({
        id: courses.id,
        title: courses.title,
        subtitle: courses.subtitle,
        price: courses.price,
        currency: courses.currency,
        thumbnailUrl: courses.thumbnailUrl,
        customFieldName: courses.customFieldName,
        taxonomyFieldNameAr: fields.nameAr,
        instructorName: users.fullName,
      })
      .from(courses)
      .innerJoin(users, eq(courses.instructorUserId, users.id))
      .innerJoin(fields, eq(courses.fieldId, fields.id))
      .where(and(eq(courses.status, 'PUBLISHED'), eq(users.accountStatus, 'ACTIVE')))
      .orderBy(desc(courses.createdAt))
      .limit(3);

    const recommendedCourses = recommendedCoursesRaw.map((rc) => ({
      id: rc.id,
      title: rc.title,
      subtitle: rc.subtitle,
      price: rc.price,
      currency: rc.currency,
      thumbnailUrl: rc.thumbnailUrl,
      instructorName: rc.instructorName,
      fieldNameAr: resolveCourseFieldDisplay(rc.customFieldName, rc.taxonomyFieldNameAr),
    }));

    const providerCourseIds = myCourses.map((c) => c.id);
    const [providerCourseLessons, providerCourseEnrollments] =
      providerCourseIds.length > 0
        ? await Promise.all([
            db
              .select()
              .from(courseLessons)
              .where(inArray(courseLessons.courseId, providerCourseIds))
              .orderBy(asc(courseLessons.sortOrder)),
            db
              .select({ id: enrollments.id, courseId: enrollments.courseId })
              .from(enrollments)
              .where(inArray(enrollments.courseId, providerCourseIds)),
          ])
        : [[], []];

    const providerCourses = myCourses.map((c) => {
      const cLessons = providerCourseLessons.filter((l) => l.courseId === c.id);
      const cEnr = providerCourseEnrollments.filter((e) => e.courseId === c.id);
      const resolvedField = resolveCourseFieldDisplay(
        c.customFieldName,
        c.taxonomyFieldNameAr
      );
      return {
        ...c,
        fieldNameAr: resolvedField,
        customFieldName: c.customFieldName || resolvedField,
        lessonsCount: cLessons.length,
        totalMinutes: cLessons.reduce((s, l) => s + l.durationMinutes, 0),
        enrollmentsCount: cEnr.length,
        lessons: cLessons,
      };
    });

    const [myLessonEnrollmentsRaw, myTeachingSessions] = await Promise.all([
      db
        .select({
          enrollmentId: sessionEnrollments.id,
          sessionId: teachingSessions.id,
          title: teachingSessions.title,
          sessionType: teachingSessions.sessionType,
          startTime: teachingSessions.startTime,
          endTime: teachingSessions.endTime,
          durationMinutes: teachingSessions.durationMinutes,
          price: teachingSessions.price,
          currency: teachingSessions.currency,
          deliveryMode: teachingSessions.deliveryMode,
          location: teachingSessions.location,
          governorate: teachingSessions.governorate,
          city: teachingSessions.city,
          district: teachingSessions.district,
          streetName: teachingSessions.streetName,
          buildingOrCenterName: teachingSessions.buildingOrCenterName,
          locationNotes: teachingSessions.locationNotes,
          isDemoLocation: teachingSessions.isDemoLocation,
          meetingUrl: teachingSessions.meetingUrl,
          sessionStatus: teachingSessions.status,
          enrollmentStatus: sessionEnrollments.status,
          notes: sessionEnrollments.notes,
          requestedAt: sessionEnrollments.requestedAt,
          teacherUserId: teachingSessions.teacherUserId,
          teacherName: users.fullName,
          subjectNameAr: subjects.nameAr,
          subjectNameEn: subjects.nameEn,
          gradeNameAr: educationalGrades.nameAr,
          gradeNameEn: educationalGrades.nameEn,
          systemNameAr: educationalSystems.nameAr,
        })
        .from(sessionEnrollments)
        .innerJoin(
          teachingSessions,
          eq(sessionEnrollments.sessionId, teachingSessions.id)
        )
        .innerJoin(users, eq(teachingSessions.teacherUserId, users.id))
        .leftJoin(subjects, eq(teachingSessions.subjectId, subjects.id))
        .leftJoin(educationalGrades, eq(teachingSessions.gradeId, educationalGrades.id))
        .leftJoin(educationalSystems, eq(teachingSessions.systemId, educationalSystems.id))
        .where(eq(sessionEnrollments.studentUserId, uid))
        .orderBy(desc(sessionEnrollments.requestedAt)),
      db
        .select({ id: teachingSessions.id, status: teachingSessions.status })
        .from(teachingSessions)
        .where(eq(teachingSessions.teacherUserId, uid)),
    ]);

    const sessionEnrollmentIds = myLessonEnrollmentsRaw.map((r) => r.enrollmentId);
    const sessionPaymentRows =
      sessionEnrollmentIds.length > 0
        ? await db
            .select()
            .from(payments)
            .where(
              and(
                eq(payments.entityType, 'SESSION_ENROLLMENT'),
                inArray(payments.entityId, sessionEnrollmentIds)
              )
            )
            .orderBy(desc(payments.id))
        : [];
    const sessionPaymentMap = new Map<number, typeof payments.$inferSelect>();
    for (const p of sessionPaymentRows) {
      if (!sessionPaymentMap.has(p.entityId)) sessionPaymentMap.set(p.entityId, p);
    }
    const sessionPayIds = Array.from(sessionPaymentMap.values()).map((p) => p.id);
    const sessionDisputeRows =
      sessionPayIds.length > 0
        ? await db
            .select()
            .from(disputes)
            .where(inArray(disputes.paymentId, sessionPayIds))
            .orderBy(desc(disputes.id))
        : [];
    const sessionDisputeMap = new Map<number, typeof disputes.$inferSelect>();
    for (const d of sessionDisputeRows) {
      if (!sessionDisputeMap.has(d.paymentId)) sessionDisputeMap.set(d.paymentId, d);
    }

    const myLessonEnrollments = myLessonEnrollmentsRaw.map((row) => {
      const canSeeMeetingLink =
        row.enrollmentStatus === 'ACCEPTED' && row.sessionStatus !== 'CANCELLED';
      const isOffline = isOfflineDeliveryMode(row.deliveryMode);
      const resolvedLocation = isOffline
        ? row.location ||
          formatOfflineAddress({
            governorate: row.governorate,
            city: row.city,
            district: row.district,
            streetName: row.streetName,
            buildingOrCenterName: row.buildingOrCenterName,
            locationNotes: row.locationNotes,
          }) ||
          null
        : null;
      const pay = sessionPaymentMap.get(row.enrollmentId) || null;
      const activeDispute = pay ? sessionDisputeMap.get(pay.id) || null : null;
      return {
        ...row,
        currency: row.currency || 'EGP',
        location: resolvedLocation,
        governorate: isOffline ? row.governorate : null,
        city: isOffline ? row.city : null,
        district: isOffline ? row.district : null,
        streetName: isOffline ? row.streetName : null,
        buildingOrCenterName: isOffline ? row.buildingOrCenterName : null,
        locationNotes: isOffline ? row.locationNotes : null,
        isDemoLocation: Boolean(row.isDemoLocation),
        meetingUrl: canSeeMeetingLink ? row.meetingUrl : null,
        payment: pay,
        activeDispute,
      };
    });

    const teacherSessIds = myTeachingSessions.map((s) => s.id);
    const teacherPendingRequestsCount =
      teacherSessIds.length > 0
        ? (
            await db
              .select({ id: sessionEnrollments.id })
              .from(sessionEnrollments)
              .where(
                and(
                  inArray(sessionEnrollments.sessionId, teacherSessIds),
                  eq(sessionEnrollments.status, 'PENDING')
                )
              )
          ).length
        : 0;

    const resolvedNotifications = await resolveNotificationListForUser(
      uid,
      req.authUser!.roles,
      myNotifications
    );

    res.json({
      enrollments: myEnrollments,
      tasks: myTasks,
      receivedOffers,
      bookings: myBookings,
      lessonEnrollments: myLessonEnrollments,
      teachingSessionsSummary: {
        totalSessions: myTeachingSessions.length,
        pendingRequests: teacherPendingRequestsCount,
      },
      notifications: resolvedNotifications,
      certificates: myCerts,
      conversationsCount: myConvMemberships.length,
      providerStats: {
        coursesCount: myCourses.length,
        offersSubmittedCount: myOffers.length,
        totalNetEarnings: Number(totalEarningsNet.toFixed(2)),
        heldEarningsBalance: myWallet ? Number(myWallet.heldEarningsBalance) : 0,
        releasedEarningsTotal: myWallet ? Number(myWallet.releasedEarningsTotal) : 0,
      },
      walletSummary: myWallet
        ? {
            availableBalance: Number(myWallet.availableBalance),
            heldEarningsBalance: Number(myWallet.heldEarningsBalance),
            frozenEarningsBalance: Number(myWallet.frozenEarningsBalance),
            releasedEarningsTotal: Number(myWallet.releasedEarningsTotal),
            totalWelcomeCredits: Number(myWallet.totalWelcomeCredits),
            totalSpent: Number(myWallet.totalSpent),
            totalRefunded: Number(myWallet.totalRefunded),
            currency: myWallet.currency,
            isFrozen: myWallet.isFrozen,
          }
        : null,
      providerCourses,
      recommendedOpportunities: recommendedCourses,
    });
  } catch (error) {
    console.error('Dashboard error:', error);
    res.status(500).json({ error: 'تعذر تحميل لوحة التحكم.' });
  }
});

router.get('/conversations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.authUser!.id;
    const memberships = await db
      .select({
        conversationId: conversationMembers.conversationId,
        lastReadAt: conversationMembers.lastReadAt,
      })
      .from(conversationMembers)
      .where(eq(conversationMembers.userId, uid));

    const convIds = memberships.map((m) => m.conversationId);
    if (convIds.length === 0) {
      return res.json({ conversations: [] });
    }

    const lastReadByConv = new Map(
      memberships.map((m) => [m.conversationId, m.lastReadAt])
    );

    const convRows = await db
      .select()
      .from(conversations)
      .where(inArray(conversations.id, convIds))
      .orderBy(desc(conversations.updatedAt));

    const taskIds = Array.from(
      new Set(convRows.map((c) => c.taskId).filter((id): id is number => Boolean(id)))
    );
    const bookingIds = Array.from(
      new Set(convRows.map((c) => c.bookingId).filter((id): id is number => Boolean(id)))
    );
    const sessionIds = Array.from(
      new Set(convRows.map((c) => c.sessionId).filter((id): id is number => Boolean(id)))
    );

    const [taskRows, bookingRows, sessionRows] = await Promise.all([
      taskIds.length > 0
        ? db
            .select({
              id: educationalTasks.id,
              title: educationalTasks.title,
              status: educationalTasks.status,
            })
            .from(educationalTasks)
            .where(inArray(educationalTasks.id, taskIds))
        : Promise.resolve([]),
      bookingIds.length > 0
        ? db
            .select({
              id: bookings.id,
              topic: bookings.topic,
              scheduledStart: bookings.scheduledStart,
              status: bookings.status,
            })
            .from(bookings)
            .where(inArray(bookings.id, bookingIds))
        : Promise.resolve([]),
      sessionIds.length > 0
        ? db
            .select({
              id: teachingSessions.id,
              title: teachingSessions.title,
              startTime: teachingSessions.startTime,
              status: teachingSessions.status,
            })
            .from(teachingSessions)
            .where(inArray(teachingSessions.id, sessionIds))
        : Promise.resolve([]),
    ]);

    const taskMap = new Map(taskRows.map((t) => [t.id, t]));
    const bookingMap = new Map(bookingRows.map((b) => [b.id, b]));
    const sessionMap = new Map(sessionRows.map((s) => [s.id, s]));

    const enriched = await Promise.all(
      convRows.map(async (c) => {
        const [members, lastMsgs, convMsgMeta] = await Promise.all([
          db
            .select({ userId: users.id, fullName: users.fullName })
            .from(conversationMembers)
            .innerJoin(users, eq(conversationMembers.userId, users.id))
            .where(eq(conversationMembers.conversationId, c.id)),
          db
            .select({
              id: messages.id,
              conversationId: messages.conversationId,
              senderUserId: messages.senderUserId,
              senderName: users.fullName,
              body: messages.body,
              isRead: messages.isRead,
              createdAt: messages.createdAt,
            })
            .from(messages)
            .innerJoin(users, eq(messages.senderUserId, users.id))
            .where(eq(messages.conversationId, c.id))
            .orderBy(desc(messages.createdAt), desc(messages.id))
            .limit(1),
          db
            .select({
              id: messages.id,
              senderUserId: messages.senderUserId,
              createdAt: messages.createdAt,
            })
            .from(messages)
            .where(eq(messages.conversationId, c.id)),
        ]);

        const myLastRead = lastReadByConv.get(c.id) || null;
        const unreadCount = convMsgMeta.filter(
          (m) =>
            m.senderUserId !== uid &&
            (!myLastRead || m.createdAt.getTime() > myLastRead.getTime())
        ).length;

        const lastMessageRaw = lastMsgs[0] || null;
        let lastAttachmentsCount = 0;
        if (lastMessageRaw) {
          const attRows = await db
            .select({ id: messageAttachments.id })
            .from(messageAttachments)
            .where(eq(messageAttachments.messageId, lastMessageRaw.id));
          lastAttachmentsCount = attRows.length;
        }

        const taskMeta = c.taskId ? taskMap.get(c.taskId) || null : null;
        const bookingMeta = c.bookingId ? bookingMap.get(c.bookingId) || null : null;
        const sessionMeta = c.sessionId ? sessionMap.get(c.sessionId) || null : null;

        return {
          ...c,
          taskTitle: taskMeta?.title || null,
          taskStatus: taskMeta?.status || null,
          bookingTopic: bookingMeta?.topic || null,
          bookingScheduledStart: bookingMeta?.scheduledStart || null,
          bookingStatus: bookingMeta?.status || null,
          sessionTitle: sessionMeta?.title || null,
          sessionStartTime: sessionMeta?.startTime || null,
          sessionStatus: sessionMeta?.status || null,
          unreadCount,
          members,
          lastMessage: lastMessageRaw
            ? {
                ...lastMessageRaw,
                attachmentsCount: lastAttachmentsCount,
              }
            : null,
        };
      })
    );

    res.json({ conversations: enriched });
  } catch (error) {
    console.error('List conversations error:', error);
    res.status(500).json({ error: 'تعذر جلب المحادثات.' });
  }
});

router.post('/conversations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      recipientUserId: z.number().int().positive(),
      subject: z.string().min(2).max(200),
      initialMessage: z.string().min(1).max(2000),
      taskId: z.number().int().positive().optional(),
      bookingId: z.number().int().positive().optional(),
      sessionId: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'بيانات المحادثة غير مكتملة.' });
    }

    if (parsed.data.recipientUserId === req.authUser!.id) {
      return res.status(400).json({ error: 'لا يمكنك بدء محادثة مع نفسك.' });
    }

    const [recipient] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, parsed.data.recipientUserId))
      .limit(1);
    if (!recipient) {
      return res.status(404).json({ error: 'المستلم غير موجود.' });
    }

    const created = await db.transaction(async (tx) => {
      const [conv] = await tx
        .insert(conversations)
        .values({
          subject: parsed.data.subject.trim(),
          taskId: parsed.data.taskId ?? null,
          bookingId: parsed.data.bookingId ?? null,
          sessionId: parsed.data.sessionId ?? null,
        })
        .returning();

      await tx.insert(conversationMembers).values([
        { conversationId: conv.id, userId: req.authUser!.id, lastReadAt: new Date() },
        { conversationId: conv.id, userId: parsed.data.recipientUserId },
      ]);

      await tx.insert(messages).values({
        conversationId: conv.id,
        senderUserId: req.authUser!.id,
        body: parsed.data.initialMessage.trim(),
      });

      await tx.insert(notifications).values({
        userId: parsed.data.recipientUserId,
        type: 'MESSAGE',
        title: 'رسالة جديدة',
        body: `أرسل لك ${req.authUser!.fullName} رسالة: ${parsed.data.subject.trim()}`,
        linkUrl: `/messages/${conv.id}`,
        relatedEntityType: 'CONVERSATION',
        relatedEntityId: conv.id,
        senderUserId: req.authUser!.id,
        conversationId: conv.id,
        taskId: conv.taskId,
        bookingId: conv.bookingId,
        sessionId: conv.sessionId,
      });

      return conv;
    });

    res.status(201).json({ conversation: created });
  } catch (error) {
    console.error('Create conversation error:', error);
    res.status(500).json({ error: 'تعذر بدء المحادثة.' });
  }
});

router.get(
  '/conversations/:id/messages',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const convId = Number(req.params.id);
      if (!Number.isInteger(convId) || convId <= 0) {
        return res.status(400).json({ error: 'معرف المحادثة غير صالح.' });
      }

      const [convRow] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.id, convId))
        .limit(1);

      if (!convRow) {
        return res.status(404).json({ error: 'المحادثة غير موجودة.' });
      }

      const [member] = await db
        .select()
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, convId),
            eq(conversationMembers.userId, req.authUser!.id)
          )
        )
        .limit(1);

      if (!member) {
        return res
          .status(403)
          .json({ error: 'ممنوع: لا يمكنك الوصول إلى محادثة لست عضواً فيها.' });
      }

      const now = new Date();
      await db
        .update(conversationMembers)
        .set({ lastReadAt: now })
        .where(eq(conversationMembers.id, member.id));

      const [msgRows, memberRows] = await Promise.all([
        db
          .select({
            id: messages.id,
            conversationId: messages.conversationId,
            senderUserId: messages.senderUserId,
            senderName: users.fullName,
            body: messages.body,
            isRead: messages.isRead,
            createdAt: messages.createdAt,
          })
          .from(messages)
          .innerJoin(users, eq(messages.senderUserId, users.id))
          .where(eq(messages.conversationId, convId))
          .orderBy(asc(messages.createdAt), asc(messages.id)),
        db
          .select({ userId: users.id, fullName: users.fullName })
          .from(conversationMembers)
          .innerJoin(users, eq(conversationMembers.userId, users.id))
          .where(eq(conversationMembers.conversationId, convId)),
      ]);

      const messageIds = msgRows.map((m) => m.id);
      const attachmentRows =
        messageIds.length > 0
          ? await db
              .select()
              .from(messageAttachments)
              .where(inArray(messageAttachments.messageId, messageIds))
              .orderBy(asc(messageAttachments.id))
          : [];

      const attachmentsByMessageId = new Map<
        number,
        ReturnType<typeof formatMessageAttachmentForClient>[]
      >();
      for (const att of attachmentRows) {
        const list = attachmentsByMessageId.get(att.messageId) ?? [];
        list.push(formatMessageAttachmentForClient(convId, att));
        attachmentsByMessageId.set(att.messageId, list);
      }

      const enrichedMessages = msgRows.map((m) => ({
        ...m,
        attachments: attachmentsByMessageId.get(m.id) ?? [],
      }));

      let taskTitle: string | null = null;
      let taskStatus: string | null = null;
      if (convRow.taskId) {
        const [t] = await db
          .select({ title: educationalTasks.title, status: educationalTasks.status })
          .from(educationalTasks)
          .where(eq(educationalTasks.id, convRow.taskId))
          .limit(1);
        taskTitle = t?.title ?? null;
        taskStatus = t?.status ?? null;
      }

      let bookingTopic: string | null = null;
      let bookingScheduledStart: string | null = null;
      if (convRow.bookingId) {
        const [b] = await db
          .select({
            topic: bookings.topic,
            scheduledStart: bookings.scheduledStart,
          })
          .from(bookings)
          .where(eq(bookings.id, convRow.bookingId))
          .limit(1);
        bookingTopic = b?.topic ?? null;
        bookingScheduledStart = b?.scheduledStart ?? null;
      }

      let sessionTitle: string | null = null;
      let sessionStartTime: Date | null = null;
      if (convRow.sessionId) {
        const [s] = await db
          .select({
            title: teachingSessions.title,
            startTime: teachingSessions.startTime,
          })
          .from(teachingSessions)
          .where(eq(teachingSessions.id, convRow.sessionId))
          .limit(1);
        sessionTitle = s?.title ?? null;
        sessionStartTime = s?.startTime ?? null;
      }

      res.json({
        conversation: {
          ...convRow,
          members: memberRows,
          taskTitle,
          taskStatus,
          bookingTopic,
          bookingScheduledStart,
          sessionTitle,
          sessionStartTime,
        },
        messages: enrichedMessages,
      });
    } catch (error) {
      console.error('Get messages error:', error);
      res.status(500).json({ error: 'تعذر جلب الرسائل.' });
    }
  }
);

router.post(
  '/conversations/:id/messages',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const convId = Number(req.params.id);
      if (!Number.isInteger(convId) || convId <= 0) {
        return res.status(400).json({ error: 'معرف المحادثة غير صالح.' });
      }

      const schema = z.object({
        body: z.string().max(4000).optional().default(''),
        hasAttachments: z.boolean().optional().default(false),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'محتوى الرسالة غير صالح.' });
      }

      const trimmedBody = parsed.data.body.trim();
      if (!trimmedBody && !parsed.data.hasAttachments) {
        return res.status(400).json({
          error: 'يرجى كتابة نص الرسالة أو إرفاق ملف قبل الإرسال.',
        });
      }

      const [convRow] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.id, convId))
        .limit(1);
      if (!convRow) {
        return res.status(404).json({ error: 'المحادثة غير موجودة.' });
      }

      const [member] = await db
        .select()
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, convId),
            eq(conversationMembers.userId, req.authUser!.id)
          )
        )
        .limit(1);

      if (!member) {
        return res
          .status(403)
          .json({ error: 'ممنوع: لست عضواً في هذه المحادثة.' });
      }

      const msg = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(messages)
          .values({
            conversationId: convId,
            senderUserId: req.authUser!.id,
            body: trimmedBody,
          })
          .returning();

        const now = new Date();
        await tx
          .update(conversations)
          .set({ updatedAt: now })
          .where(eq(conversations.id, convId));

        await tx
          .update(conversationMembers)
          .set({ lastReadAt: now })
          .where(eq(conversationMembers.id, member.id));

        const otherMembers = await tx
          .select()
          .from(conversationMembers)
          .where(eq(conversationMembers.conversationId, convId));

        const notifSnippet = trimmedBody
          ? trimmedBody.slice(0, 120)
          : 'أرسل مرفقاً جديداً في المحادثة';

        for (const m of otherMembers) {
          if (m.userId !== req.authUser!.id) {
            await tx.insert(notifications).values({
              userId: m.userId,
              type: 'MESSAGE',
              title: `رسالة جديدة من ${req.authUser!.fullName}`,
              body: notifSnippet,
              linkUrl: `/messages/${convId}`,
              relatedEntityType: 'CONVERSATION',
              relatedEntityId: convId,
              senderUserId: req.authUser!.id,
              conversationId: convId,
              taskId: convRow.taskId,
              bookingId: convRow.bookingId,
              sessionId: convRow.sessionId,
            });
          }
        }

        return created;
      });

      res.status(201).json({
        message: {
          ...msg,
          senderName: req.authUser!.fullName,
          attachments: [],
        },
      });
    } catch (error) {
      console.error('Send message error:', error);
      res.status(500).json({ error: 'تعذر إرسال الرسالة.' });
    }
  }
);

router.post(
  '/conversations/:id/messages/:messageId/attachments',
  requireAuth,
  express.raw({ type: () => true, limit: '26mb' }),
  async (req: AuthRequest, res) => {
    let savedStorageKey: string | null = null;
    try {
      const convId = Number(req.params.id);
      const messageId = Number(req.params.messageId);
      if (
        !Number.isInteger(convId) ||
        convId <= 0 ||
        !Number.isInteger(messageId) ||
        messageId <= 0
      ) {
        return res.status(400).json({ error: 'معرف المحادثة أو الرسالة غير صالح.' });
      }

      const [member] = await db
        .select()
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, convId),
            eq(conversationMembers.userId, req.authUser!.id)
          )
        )
        .limit(1);

      if (!member) {
        return res
          .status(403)
          .json({ error: 'ممنوع: لست عضواً في هذه المحادثة.' });
      }

      const [msgRow] = await db
        .select()
        .from(messages)
        .where(and(eq(messages.id, messageId), eq(messages.conversationId, convId)))
        .limit(1);

      if (!msgRow) {
        return res.status(404).json({ error: 'الرسالة غير موجودة في هذه المحادثة.' });
      }

      if (msgRow.senderUserId !== req.authUser!.id) {
        return res
          .status(403)
          .json({ error: 'لا يمكنك إرفاق ملفات لرسالة لم ترسلها بنفسك.' });
      }

      const existing = await db
        .select({ fileSize: messageAttachments.fileSize })
        .from(messageAttachments)
        .where(eq(messageAttachments.messageId, messageId));

      const existingTotalBytes = existing.reduce(
        (sum, row) => sum + Number(row.fileSize || 0),
        0
      );

      const rawFileNameHeader = req.header('x-file-name') || 'attachment';
      let decodedFileName = rawFileNameHeader;
      try {
        decodedFileName = decodeURIComponent(rawFileNameHeader);
      } catch {
        decodedFileName = rawFileNameHeader;
      }

      const buffer = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(req.body || '');

      const saved = await saveValidatedMessageAttachmentUpload({
        conversationId: convId,
        messageId,
        mimeType: req.header('content-type') || 'application/octet-stream',
        fileName: decodedFileName,
        buffer,
        existingCount: existing.length,
        existingTotalBytes,
      });

      if (!saved.ok) {
        return res.status(saved.status).json({ error: saved.error });
      }

      savedStorageKey = saved.storageKey;

      const created = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(messageAttachments)
          .values({
            messageId,
            fileName: saved.displayFileName,
            fileUrl: 'pending',
            mimeType: saved.mimeType,
            fileSize: saved.sizeBytes,
            attachmentKind: saved.attachmentKind,
            fileExtension: saved.fileExtension,
            storageKey: saved.storageKey,
            uploadedByUserId: req.authUser!.id,
          })
          .returning();

        const downloadUrl = `/api/conversations/${convId}/attachments/${inserted.id}/download`;
        const [finalRow] = await tx
          .update(messageAttachments)
          .set({ fileUrl: downloadUrl })
          .where(eq(messageAttachments.id, inserted.id))
          .returning();

        await tx
          .update(conversations)
          .set({ updatedAt: new Date() })
          .where(eq(conversations.id, convId));

        return finalRow;
      });

      savedStorageKey = null;
      res.status(201).json({
        attachment: formatMessageAttachmentForClient(convId, created),
      });
    } catch (error) {
      if (savedStorageKey) {
        await deleteMessageAttachmentFile(savedStorageKey);
      }
      console.error('Upload message attachment error:', error);
      res.status(500).json({ error: 'تعذر رفع المرفق في المحادثة.' });
    }
  }
);

router.delete(
  '/conversations/:id/messages/:messageId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const convId = Number(req.params.id);
      const messageId = Number(req.params.messageId);
      if (
        !Number.isInteger(convId) ||
        convId <= 0 ||
        !Number.isInteger(messageId) ||
        messageId <= 0
      ) {
        return res.status(400).json({ error: 'معرف المحادثة أو الرسالة غير صالح.' });
      }

      const [msgRow] = await db
        .select()
        .from(messages)
        .where(and(eq(messages.id, messageId), eq(messages.conversationId, convId)))
        .limit(1);

      if (!msgRow) {
        return res.status(404).json({ error: 'الرسالة غير موجودة.' });
      }
      if (msgRow.senderUserId !== req.authUser!.id) {
        return res.status(403).json({ error: 'غير مصرح بحذف هذه الرسالة.' });
      }

      const atts = await db
        .select({ id: messageAttachments.id })
        .from(messageAttachments)
        .where(eq(messageAttachments.messageId, messageId))
        .limit(1);

      if (msgRow.body.trim().length > 0 || atts.length > 0) {
        return res.status(409).json({
          error: 'يمكن حذف الرسالة الفارغة فقط عند تعذر رفع مرفقاتها.',
        });
      }

      await db.delete(messages).where(eq(messages.id, messageId));
      res.json({ deletedId: messageId });
    } catch (error) {
      console.error('Cleanup empty message error:', error);
      res.status(500).json({ error: 'تعذر حذف الرسالة الفارغة.' });
    }
  }
);

router.get(
  '/conversations/:id/attachments/:attachmentId/download',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const convId = Number(req.params.id);
      const attachmentId = Number(req.params.attachmentId);
      if (
        !Number.isInteger(convId) ||
        convId <= 0 ||
        !Number.isInteger(attachmentId) ||
        attachmentId <= 0
      ) {
        return res.status(400).json({ error: 'معرف المحادثة أو المرفق غير صالح.' });
      }

      const [member] = await db
        .select()
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, convId),
            eq(conversationMembers.userId, req.authUser!.id)
          )
        )
        .limit(1);

      if (!member) {
        return res
          .status(403)
          .json({ error: 'غير مصرح لك بالوصول إلى مرفقات هذه المحادثة.' });
      }

      const [attRow] = await db
        .select({
          id: messageAttachments.id,
          fileName: messageAttachments.fileName,
          mimeType: messageAttachments.mimeType,
          attachmentKind: messageAttachments.attachmentKind,
          fileExtension: messageAttachments.fileExtension,
          storageKey: messageAttachments.storageKey,
          conversationId: messages.conversationId,
        })
        .from(messageAttachments)
        .innerJoin(messages, eq(messageAttachments.messageId, messages.id))
        .where(
          and(
            eq(messageAttachments.id, attachmentId),
            eq(messages.conversationId, convId)
          )
        )
        .limit(1);

      if (!attRow) {
        return res.status(404).json({ error: 'المرفق غير موجود في هذه المحادثة.' });
      }

      const safePath = resolveSafeMessageAttachmentPath(attRow.storageKey);
      if (!safePath) {
        return res.status(404).json({ error: 'ملف المرفق غير متاح على الخادم.' });
      }

      try {
        await fs.access(safePath);
      } catch {
        return res.status(404).json({ error: 'ملف المرفق غير موجود.' });
      }

      const mode = typeof req.query.mode === 'string' ? req.query.mode : 'download';
      const ext = (
        attRow.fileExtension ||
        getTaskAttachmentExtension(attRow.fileName) ||
        ''
      ).toLowerCase();
      const canInline =
        mode === 'preview' &&
        (attRow.attachmentKind === 'IMAGE' ||
          attRow.attachmentKind === 'VIDEO' ||
          ext === 'pdf' ||
          ext === 'txt');

      const dispositionType = canInline ? 'inline' : 'attachment';
      const asciiFallback = `attachment.${ext || 'bin'}`;
      const encodedName = encodeURIComponent(attRow.fileName || asciiFallback);
      const contentType =
        attRow.mimeType === 'text/plain'
          ? 'text/plain; charset=utf-8'
          : attRow.mimeType;

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Type', contentType || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
      );

      res.sendFile(safePath, (err) => {
        if (err && !res.headersSent) {
          res.status(404).json({ error: 'تعذر قراءة ملف المرفق.' });
        }
      });
    } catch (error) {
      console.error('Download message attachment error:', error);
      res.status(500).json({ error: 'تعذر تحميل المرفق.' });
    }
  }
);

router.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.authUser!.id;
    const [list, unreadRows] = await Promise.all([
      db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, uid))
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(40),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(eq(notifications.userId, uid), eq(notifications.isRead, false))),
    ]);

    const resolved = await resolveNotificationListForUser(
      uid,
      req.authUser!.roles,
      list
    );

    res.json({
      notifications: resolved,
      unreadCount: unreadRows[0]?.count ?? 0,
    });
  } catch (error) {
    console.error('Notifications error:', error);
    res.status(500).json({ error: 'تعذر جلب الإشعارات.' });
  }
});

router.post(
  '/notifications/read-all',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(
          and(
            eq(notifications.userId, req.authUser!.id),
            eq(notifications.isRead, false)
          )
        );
      res.json({ updated: true });
    } catch (error) {
      console.error('Mark all notifications read error:', error);
      res.status(500).json({ error: 'تعذر تحديث الإشعارات.' });
    }
  }
);

router.patch(
  '/notifications/:id/read',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'معرف الإشعار غير صالح.' });
      }
      const [row] = await db
        .select()
        .from(notifications)
        .where(eq(notifications.id, id))
        .limit(1);

      if (!row) {
        return res.status(404).json({ error: 'الإشعار غير موجود.' });
      }
      if (row.userId !== req.authUser!.id) {
        return res
          .status(403)
          .json({ error: 'ممنوع: لا يمكنك تعديل إشعار لا يخص حسابك.' });
      }

      await db
        .update(notifications)
        .set({ isRead: true })
        .where(eq(notifications.id, id));

      res.json({ updated: true, notificationId: id });
    } catch (error) {
      console.error('Mark notification read error:', error);
      res.status(500).json({ error: 'تعذر تحديث الإشعار.' });
    }
  }
);

router.get(
  '/notifications/:id/resolve',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'معرف الإشعار غير صالح.' });
      }

      const [row] = await db
        .select()
        .from(notifications)
        .where(eq(notifications.id, id))
        .limit(1);

      if (!row) {
        return res.status(404).json({ error: 'الإشعار غير موجود.' });
      }

      if (row.userId !== req.authUser!.id) {
        return res
          .status(403)
          .json({ error: 'ممنوع: لا يمكنك فتح إشعار لا يخص حسابك.' });
      }

      const shouldMarkRead =
        req.query.markRead === 'true' || req.query.markRead === '1';

      if (shouldMarkRead && !row.isRead) {
        await db
          .update(notifications)
          .set({ isRead: true })
          .where(eq(notifications.id, id));
      }

      const resolved = await resolveSingleNotificationForUser({
        userId: row.userId,
        userRoles: req.authUser!.roles,
        row: shouldMarkRead ? { ...row, isRead: true } : row,
      });

      res.json({
        notification: resolved,
        targetUrl: resolved.targetUrl,
        available: resolved.available,
        unavailableReason: resolved.unavailableReason,
        fallbackUrl: resolved.fallbackUrl,
      });
    } catch (error) {
      console.error('Resolve notification error:', error);
      res.status(500).json({ error: 'تعذر توجيه الإشعار.' });
    }
  }
);

router.get('/payments/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.authUser!.id;
    await db
      .insert(wallets)
      .values({ userId: uid, currency: 'EGP' })
      .onConflictDoNothing({ target: wallets.userId });

    const [myPayments, myEarnings, [myWallet]] = await Promise.all([
      db
        .select()
        .from(payments)
        .where(
          or(eq(payments.payerUserId, uid), eq(payments.payeeUserId, uid))
        )
        .orderBy(desc(payments.createdAt)),
      db
        .select()
        .from(earnings)
        .where(eq(earnings.providerUserId, uid))
        .orderBy(desc(earnings.createdAt)),
      db.select().from(wallets).where(eq(wallets.userId, uid)).limit(1),
    ]);

    res.json({
      gatewayConfigured: false,
      mode: 'VIRTUAL_WALLET',
      isVirtualSimulation: true,
      wallet: myWallet || null,
      payments: myPayments,
      earnings: myEarnings,
    });
  } catch (error) {
    console.error('Payments me error:', error);
    res.status(500).json({ error: 'تعذر جلب السجل المالي.' });
  }
});

router.post('/reports', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      targetType: z.enum(['COURSE', 'TASK', 'USER', 'REVIEW']),
      targetId: z.number().int().positive(),
      reason: z.string().min(3).max(200),
      details: z.string().min(5).max(1000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'بيانات البلاغ غير مكتملة.' });
    }

    const [created] = await db
      .insert(reports)
      .values({
        reporterUserId: req.authUser!.id,
        targetType: parsed.data.targetType,
        targetId: parsed.data.targetId,
        reason: parsed.data.reason.trim(),
        details: parsed.data.details.trim(),
        status: 'OPEN',
      })
      .returning();

    res.status(201).json({ report: created });
  } catch (error) {
    console.error('Create report error:', error);
    res.status(500).json({ error: 'تعذر إرسال البلاغ.' });
  }
});

router.get('/assistant/status', (_req, res) => {
  res.json(getAiConfigurationStatus());
});

router.get('/assistant/roadmaps', requireAuth, async (req: AuthRequest, res) => {
  try {
    const roadmaps = await db
      .select()
      .from(learningRoadmaps)
      .where(eq(learningRoadmaps.userId, req.authUser!.id))
      .orderBy(desc(learningRoadmaps.createdAt));

    const enriched = await Promise.all(
      roadmaps.map(async (r) => {
        const [steps, recs] = await Promise.all([
          db
            .select()
            .from(roadmapSteps)
            .where(eq(roadmapSteps.roadmapId, r.id))
            .orderBy(asc(roadmapSteps.stepOrder)),
          db
            .select()
            .from(aiRecommendations)
            .where(eq(aiRecommendations.roadmapId, r.id)),
        ]);
        return { ...r, steps, recommendations: recs };
      })
    );

    res.json({ roadmaps: enriched });
  } catch (error) {
    console.error('Roadmaps fetch error:', error);
    res.status(500).json({ error: 'تعذر جلب مسارات التعلم.' });
  }
});

router.post('/assistant/analyze', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      goal: z.string().min(10, 'يرجى وصف هدفك التعليمي أو المهني بوضوح'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'يرجى إدخال وصف الهدف.',
      });
    }

    const status = getAiConfigurationStatus();
    if (!status.configured) {
      return res.status(503).json({
        configured: false,
        code: 'AI_PROVIDER_NOT_CONFIGURED',
        error:
          'المستشار الذكي عبر Gemini غير مفعّل بعد لأن مفتاح GEMINI_API_KEY غير مضبوط في بيئة الخادم. تم تجهيز البنية المعمارية بالكامل؛ أضف المفتاح في Settings > Secrets لتفعيل التشخيص الذكي الحقيقي.',
      });
    }

    const [mySkills, publishedCourses, verifiedProviders] = await Promise.all([
      db
        .select({ nameAr: skills.nameAr })
        .from(userSkills)
        .innerJoin(skills, eq(userSkills.skillId, skills.id))
        .where(eq(userSkills.userId, req.authUser!.id)),
      db
        .select({ id: courses.id, title: courses.title, level: courses.level })
        .from(courses)
        .innerJoin(users, eq(courses.instructorUserId, users.id))
        .where(and(eq(courses.status, 'PUBLISHED'), eq(users.accountStatus, 'ACTIVE')))
        .limit(6),
      db
        .select({
          id: users.id,
          name: users.fullName,
          type: providerProfiles.providerType,
          headline: providerProfiles.headline,
        })
        .from(providerProfiles)
        .innerJoin(users, eq(providerProfiles.userId, users.id))
        .where(eq(users.accountStatus, 'ACTIVE'))
        .limit(6),
    ]);

    const analysis = await generateLearningDiagnosis({
      learnerGoal: parsed.data.goal,
      currentSkills: mySkills.map((s) => s.nameAr),
      availableCourses: publishedCourses,
      availableProviders: verifiedProviders,
    });

    const saved = await db.transaction(async (tx) => {
      const [roadmap] = await tx
        .insert(learningRoadmaps)
        .values({
          userId: req.authUser!.id,
          title: analysis.roadmapTitle,
          diagnosedGap: analysis.diagnosedGap,
          recommendedSolutionType: analysis.recommendedSolutionType,
          aiModelUsed: analysis.model,
          isAiGenerated: true,
        })
        .returning();

      if (analysis.steps.length > 0) {
        await tx.insert(roadmapSteps).values(
          analysis.steps.map((s, idx) => ({
            roadmapId: roadmap.id,
            stepOrder: idx + 1,
            title: s.title,
            description: s.description,
            actionType: s.actionType || 'MENTORSHIP',
          }))
        );
      }

      const topCourse = publishedCourses[0];
      const topProvider = verifiedProviders[0];
      if (topCourse || topProvider) {
        await tx.insert(aiRecommendations).values({
          userId: req.authUser!.id,
          roadmapId: roadmap.id,
          targetType:
            analysis.recommendedSolutionType === 'COURSE'
              ? 'COURSE'
              : 'PROVIDER',
          recommendedCourseId: topCourse?.id ?? null,
          recommendedProviderUserId: topProvider?.id ?? null,
          rationale: analysis.explanation,
          isConfiguredRealAi: true,
        });
      }

      return roadmap;
    });

    res.status(201).json({
      configured: true,
      analysis,
      roadmap: saved,
    });
  } catch (error) {
    if (error instanceof AiServiceError) {
      return res.status(error.statusCode).json({
        code: error.code,
        error: error.message,
      });
    }
    console.error('AI analyze unexpected error:', error);
    res.status(500).json({
      code: 'AI_INTERNAL_ERROR',
      error: 'تعذر إتمام التحليل الذكي وحفظ خطة التعلّم حالياً. يرجى المحاولة مرة أخرى بعد قليل.',
    });
  }
});

export default router;
