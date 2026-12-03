import fs from 'node:fs/promises';
import express, { Router } from 'express';
import { z } from 'zod';
import { eq, and, desc, asc, ilike, or, inArray } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  educationalTasks,
  taskCategories,
  taskOffers,
  taskAttachments,
  taskDeliverables,
  taskStatusHistory,
  users,
  fields,
  providerProfiles,
  conversations,
  conversationMembers,
  notifications,
  payments,
  earnings,
  reviews,
  skillPassports,
  platformSettings,
  disputes,
} from '../../db/schema.ts';
import {
  requireAuth,
  optionalAuth,
  requireRole,
  type AuthRequest,
} from '../auth.ts';
import {
  canTransitionTaskStatus,
  validateTaskDeadline,
  getTaskAttachmentExtension,
  isPreviewableTaskAttachment,
  canUserAccessTaskAttachments,
  canUserManageTaskAttachments,
  MAX_TASK_ATTACHMENT_BYTES,
} from '../../lib/domain.ts';
import {
  saveValidatedTaskAttachmentUpload,
  resolveSafeTaskAttachmentPath,
  deleteTaskAttachmentFile,
} from '../uploadStorage.ts';
import {
  executeServicePurchaseTx,
  findPaymentByEntityTx,
  markServiceDeliveryTx,
  openDispute,
  refundPurchaseTx,
  releasePaymentEarningsTx,
} from '../services/walletService.ts';
import { buildInsufficientBalanceErrorPayload } from '../services/checkoutService.ts';
import { canRefundBeforeExecution } from '../../lib/walletDomain.ts';

const router = Router();

function formatTaskAttachmentForClient(att: typeof taskAttachments.$inferSelect) {
  const ext =
    (att.fileExtension || getTaskAttachmentExtension(att.fileName) || '').toLowerCase();
  return {
    id: att.id,
    taskId: att.taskId,
    fileName: att.fileName,
    fileExtension: ext,
    mimeType: att.mimeType,
    sizeBytes: att.sizeBytes ?? null,
    uploadedByUserId: att.uploadedByUserId ?? null,
    createdAt: att.createdAt,
    downloadUrl: `/api/tasks/${att.taskId}/attachments/${att.id}/download`,
    isPreviewable: isPreviewableTaskAttachment(ext, att.mimeType),
  };
}

async function findExistingTaskConversation(
  taskId: number,
  userAId: number,
  userBId?: number | null
) {
  const taskConvs = await db
    .select()
    .from(conversations)
    .where(eq(conversations.taskId, taskId))
    .orderBy(desc(conversations.updatedAt), desc(conversations.id));

  if (taskConvs.length === 0) return null;

  const memberRows = await db
    .select({
      conversationId: conversationMembers.conversationId,
      userId: conversationMembers.userId,
    })
    .from(conversationMembers)
    .where(
      inArray(
        conversationMembers.conversationId,
        taskConvs.map((c) => c.id)
      )
    );

  for (const conv of taskConvs) {
    const memberIds = memberRows
      .filter((m) => m.conversationId === conv.id)
      .map((m) => m.userId);
    if (!memberIds.includes(userAId)) continue;
    if (userBId && !memberIds.includes(userBId)) continue;
    return conv;
  }

  return null;
}

router.get('/tasks', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const statusFilter =
      typeof req.query.status === 'string' ? req.query.status : undefined;
    const fieldId = req.query.fieldId ? Number(req.query.fieldId) : undefined;
    const categoryId = req.query.categoryId
      ? Number(req.query.categoryId)
      : undefined;
    const mine = req.query.mine === 'true';

    const rows = await db
      .select({
        id: educationalTasks.id,
        studentUserId: educationalTasks.studentUserId,
        studentName: users.fullName,
        studentStatus: users.accountStatus,
        categoryId: educationalTasks.categoryId,
        categoryNameAr: taskCategories.nameAr,
        fieldId: educationalTasks.fieldId,
        fieldNameAr: fields.nameAr,
        stageId: educationalTasks.stageId,
        title: educationalTasks.title,
        description: educationalTasks.description,
        requiredSkills: educationalTasks.requiredSkills,
        budget: educationalTasks.budget,
        currency: educationalTasks.currency,
        expectedDuration: educationalTasks.expectedDuration,
        preferredMethod: educationalTasks.preferredMethod,
        deadline: educationalTasks.deadline,
        status: educationalTasks.status,
        acceptedOfferId: educationalTasks.acceptedOfferId,
        isDemo: educationalTasks.isDemo,
        createdAt: educationalTasks.createdAt,
      })
      .from(educationalTasks)
      .innerJoin(users, eq(educationalTasks.studentUserId, users.id))
      .innerJoin(
        taskCategories,
        eq(educationalTasks.categoryId, taskCategories.id)
      )
      .innerJoin(fields, eq(educationalTasks.fieldId, fields.id))
      .where(
        q
          ? or(
              ilike(educationalTasks.title, `%${q}%`),
              ilike(educationalTasks.description, `%${q}%`)
            )
          : undefined
      )
      .orderBy(desc(educationalTasks.createdAt));

    const filtered = rows.filter((t) => {
      if (mine && req.authUser) {
        if (t.studentUserId !== req.authUser.id) return false;
      } else if (t.studentStatus !== 'ACTIVE') {
        return false;
      }
      if (statusFilter && t.status !== statusFilter) return false;
      if (fieldId && t.fieldId !== fieldId) return false;
      if (categoryId && t.categoryId !== categoryId) return false;
      return true;
    });

    const enriched = await Promise.all(
      filtered.map(async (t) => {
        const [offers, atts] = await Promise.all([
          db
            .select({ id: taskOffers.id })
            .from(taskOffers)
            .where(eq(taskOffers.taskId, t.id)),
          db
            .select({ id: taskAttachments.id })
            .from(taskAttachments)
            .where(eq(taskAttachments.taskId, t.id)),
        ]);
        return {
          ...t,
          offersCount: offers.length,
          attachmentsCount: atts.length,
        };
      })
    );

    res.json({ tasks: enriched });
  } catch (error) {
    console.error('List tasks error:', error);
    res.status(500).json({ error: 'تعذر جلب المهام التعليمية.' });
  }
});

router.get('/tasks/:id', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const taskId = Number(req.params.id);
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return res.status(400).json({ error: 'معرف المهمة غير صالح.' });
    }

    const [taskRow] = await db
      .select({
        id: educationalTasks.id,
        studentUserId: educationalTasks.studentUserId,
        studentName: users.fullName,
        studentStatus: users.accountStatus,
        categoryId: educationalTasks.categoryId,
        categoryNameAr: taskCategories.nameAr,
        fieldId: educationalTasks.fieldId,
        fieldNameAr: fields.nameAr,
        title: educationalTasks.title,
        description: educationalTasks.description,
        requiredSkills: educationalTasks.requiredSkills,
        budget: educationalTasks.budget,
        currency: educationalTasks.currency,
        expectedDuration: educationalTasks.expectedDuration,
        preferredMethod: educationalTasks.preferredMethod,
        deadline: educationalTasks.deadline,
        status: educationalTasks.status,
        acceptedOfferId: educationalTasks.acceptedOfferId,
        isDemo: educationalTasks.isDemo,
        createdAt: educationalTasks.createdAt,
      })
      .from(educationalTasks)
      .innerJoin(users, eq(educationalTasks.studentUserId, users.id))
      .innerJoin(
        taskCategories,
        eq(educationalTasks.categoryId, taskCategories.id)
      )
      .innerJoin(fields, eq(educationalTasks.fieldId, fields.id))
      .where(eq(educationalTasks.id, taskId))
      .limit(1);

    if (!taskRow) {
      return res.status(404).json({ error: 'المهمة التعليمية غير موجودة.' });
    }

    const offersRows = await db
      .select({
        id: taskOffers.id,
        taskId: taskOffers.taskId,
        teacherUserId: taskOffers.teacherUserId,
        teacherName: users.fullName,
        proposal: taskOffers.proposal,
        proposedPrice: taskOffers.proposedPrice,
        expectedDuration: taskOffers.expectedDuration,
        deliveryMethod: taskOffers.deliveryMethod,
        additionalNotes: taskOffers.additionalNotes,
        status: taskOffers.status,
        createdAt: taskOffers.createdAt,
        providerHeadline: providerProfiles.headline,
        providerRating: providerProfiles.ratingAvg,
        providerVerified: providerProfiles.verificationStatus,
      })
      .from(taskOffers)
      .innerJoin(users, eq(taskOffers.teacherUserId, users.id))
      .leftJoin(
        providerProfiles,
        eq(providerProfiles.userId, taskOffers.teacherUserId)
      )
      .where(eq(taskOffers.taskId, taskId))
      .orderBy(asc(taskOffers.createdAt));

    const callerId = req.authUser?.id ?? null;
    const isAdmin = req.authUser?.roles.includes('ADMIN') ?? false;
    const isOwner = Boolean(callerId && taskRow.studentUserId === callerId);
    const isOfferTeacher = Boolean(
      callerId && offersRows.some((o) => o.teacherUserId === callerId)
    );

    if (taskRow.studentStatus !== 'ACTIVE') {
      if (!isAdmin && !isOwner && !isOfferTeacher) {
        return res.status(404).json({ error: 'المهمة التعليمية غير موجودة.' });
      }
    }

    const canAccessAttachments = canUserAccessTaskAttachments({
      isAuthenticated: Boolean(req.authUser),
      isAdmin,
      callerUserId: callerId,
      callerRoles: req.authUser?.roles ?? [],
      taskOwnerUserId: taskRow.studentUserId,
      taskOwnerStatus: taskRow.studentStatus,
      taskStatus: taskRow.status,
      isOfferedOrAcceptedTeacher: isOfferTeacher,
    });

    const canManageAttachments = canUserManageTaskAttachments({
      isAuthenticated: Boolean(req.authUser),
      isAdmin,
      callerUserId: callerId,
      taskOwnerUserId: taskRow.studentUserId,
      taskStatus: taskRow.status,
    });

    const rawAttachments = await db
      .select()
      .from(taskAttachments)
      .where(eq(taskAttachments.taskId, taskId))
      .orderBy(asc(taskAttachments.id));

    const attachments = canAccessAttachments
      ? rawAttachments.map(formatTaskAttachmentForClient)
      : [];

    const attachmentsCount =
      canAccessAttachments ||
      taskRow.status === 'OPEN' ||
      taskRow.status === 'OFFERS_RECEIVED'
        ? rawAttachments.length
        : 0;

    const deliverables = await db
      .select({
        id: taskDeliverables.id,
        summary: taskDeliverables.summary,
        deliverableUrl: taskDeliverables.deliverableUrl,
        submittedByName: users.fullName,
        createdAt: taskDeliverables.createdAt,
      })
      .from(taskDeliverables)
      .innerJoin(users, eq(taskDeliverables.submittedByUserId, users.id))
      .where(eq(taskDeliverables.taskId, taskId))
      .orderBy(desc(taskDeliverables.createdAt));

    const history = await db
      .select({
        id: taskStatusHistory.id,
        fromStatus: taskStatusHistory.fromStatus,
        toStatus: taskStatusHistory.toStatus,
        note: taskStatusHistory.note,
        changedByName: users.fullName,
        createdAt: taskStatusHistory.createdAt,
      })
      .from(taskStatusHistory)
      .innerJoin(users, eq(taskStatusHistory.changedByUserId, users.id))
      .where(eq(taskStatusHistory.taskId, taskId))
      .orderBy(asc(taskStatusHistory.createdAt));

    const acceptedOffer = taskRow.acceptedOfferId
      ? offersRows.find((o) => o.id === taskRow.acceptedOfferId) || null
      : null;

    let acceptedPayment: typeof payments.$inferSelect | null = null;
    let activeDispute: typeof disputes.$inferSelect | null = null;
    if (
      callerId &&
      acceptedOffer &&
      (isOwner || isAdmin || acceptedOffer.teacherUserId === callerId)
    ) {
      acceptedPayment = await findPaymentByEntityTx(db, 'TASK_OFFER', acceptedOffer.id);
      if (acceptedPayment) {
        const [disp] = await db
          .select()
          .from(disputes)
          .where(eq(disputes.paymentId, acceptedPayment.id))
          .orderBy(desc(disputes.id))
          .limit(1);
        activeDispute = disp ?? null;
      }
    }

    let existingConversationId: number | null = null;
    if (callerId) {
      const targetOtherId = isOwner
        ? acceptedOffer?.teacherUserId ??
          (offersRows.length === 1 ? offersRows[0].teacherUserId : null)
        : callerId;
      const existingConv = await findExistingTaskConversation(
        taskId,
        callerId,
        isOwner ? targetOtherId : taskRow.studentUserId
      );
      existingConversationId = existingConv?.id ?? null;
    }

    res.json({
      task: taskRow,
      offers: offersRows,
      attachments,
      attachmentsCount,
      canAccessAttachments,
      canManageAttachments,
      conversationId: existingConversationId,
      acceptedPayment,
      activeDispute,
      deliverables,
      history,
    });
  } catch (error) {
    console.error('Get task detail error:', error);
    res.status(500).json({ error: 'تعذر جلب تفاصيل المهمة.' });
  }
});

router.post('/tasks/:id/conversation', requireAuth, async (req: AuthRequest, res) => {
  try {
    const taskId = Number(req.params.id);
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return res.status(400).json({ error: 'معرف المهمة غير صالح.' });
    }

    const schema = z.object({
      teacherUserId: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'معرف الطرف الآخر غير صالح.' });
    }

    const [taskRow] = await db
      .select({
        id: educationalTasks.id,
        title: educationalTasks.title,
        status: educationalTasks.status,
        studentUserId: educationalTasks.studentUserId,
        acceptedOfferId: educationalTasks.acceptedOfferId,
        studentStatus: users.accountStatus,
      })
      .from(educationalTasks)
      .innerJoin(users, eq(educationalTasks.studentUserId, users.id))
      .where(eq(educationalTasks.id, taskId))
      .limit(1);

    if (!taskRow) {
      return res.status(404).json({ error: 'المهمة التعليمية غير موجودة.' });
    }

    const offersRows = await db
      .select()
      .from(taskOffers)
      .where(eq(taskOffers.taskId, taskId))
      .orderBy(asc(taskOffers.createdAt));

    const callerId = req.authUser!.id;
    const isAdmin = req.authUser!.roles.includes('ADMIN');
    const isOwner = callerId === taskRow.studentUserId;
    const callerHasOffer = offersRows.some((o) => o.teacherUserId === callerId);

    if (taskRow.studentStatus !== 'ACTIVE' && !isAdmin && !isOwner && !callerHasOffer) {
      return res.status(404).json({ error: 'المهمة التعليمية غير موجودة.' });
    }

    let participantAId = taskRow.studentUserId;
    let participantBId: number | null = null;

    if (isOwner) {
      const requestedTeacherId = parsed.data.teacherUserId ?? null;
      if (requestedTeacherId) {
        const offerExists = offersRows.some((o) => o.teacherUserId === requestedTeacherId);
        if (!offerExists) {
          return res.status(403).json({
            error: 'لا يمكن فتح محادثة مهمة مع مستخدم لم يقدم عرضاً على هذه المهمة.',
          });
        }
        participantBId = requestedTeacherId;
      } else if (taskRow.acceptedOfferId) {
        const acc = offersRows.find((o) => o.id === taskRow.acceptedOfferId);
        participantBId = acc?.teacherUserId ?? null;
      } else if (offersRows.length > 0) {
        participantBId = offersRows[0].teacherUserId;
      }

      if (!participantBId) {
        return res.status(400).json({
          error: 'لا يوجد معلّم أو مقدم عرض مرتبط بالمهمة حتى الآن. عند تلقي أول عرض يمكنك فتح المحادثة مباشرة.',
        });
      }
    } else {
      const isProviderRole = req.authUser!.roles.some((r) =>
        ['TEACHER', 'MENTOR', 'EXPERT', 'ADMIN'].includes(r)
      );
      const isOpenForDiscussion =
        taskRow.status === 'OPEN' || taskRow.status === 'OFFERS_RECEIVED';

      if (!callerHasOffer && !(isProviderRole && isOpenForDiscussion) && !isAdmin) {
        return res.status(403).json({
          error: 'غير مصرح لك بفتح محادثة حول هذه المهمة.',
        });
      }

      participantBId = callerId;
    }

    if (participantAId === participantBId) {
      return res.status(400).json({ error: 'لا يمكنك فتح محادثة مع نفسك.' });
    }

    const existing = await findExistingTaskConversation(
      taskId,
      participantAId,
      participantBId
    );
    if (existing) {
      return res.json({ conversation: existing, reused: true });
    }

    const created = await db.transaction(async (tx) => {
      const [conv] = await tx
        .insert(conversations)
        .values({
          subject: `مهمة: ${taskRow.title}`,
          taskId,
        })
        .returning();

      const now = new Date();
      await tx.insert(conversationMembers).values([
        {
          conversationId: conv.id,
          userId: participantAId,
          lastReadAt: callerId === participantAId ? now : null,
        },
        {
          conversationId: conv.id,
          userId: participantBId!,
          lastReadAt: callerId === participantBId ? now : null,
        },
      ]);

      return conv;
    });

    res.status(201).json({ conversation: created, reused: false });
  } catch (error) {
    console.error('Open task conversation error:', error);
    res.status(500).json({ error: 'تعذر فتح محادثة المهمة.' });
  }
});

router.post('/tasks', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      title: z.string().min(5, 'عنوان المهمة يجب أن يكون واضحاً'),
      description: z.string().min(15, 'يرجى كتابة وصف مفصل لما تحتاج تعلمه'),
      categoryId: z.number().int().positive(),
      fieldId: z.number().int().positive(),
      subjectId: z.number().int().positive().nullable().optional(),
      stageId: z.number().int().positive().nullable().optional(),
      requiredSkills: z.string().max(300).default(''),
      budget: z.number().min(5, 'الميزانية يجب أن تكون 5 دولار على الأقل').max(10000),
      expectedDuration: z.string().min(2, 'المدة المتوقعة مطلوبة'),
      preferredMethod: z.enum(['ONLINE', 'HYBRID', 'IN_PERSON']).default('ONLINE'),
      deadline: z.string().min(4, 'الموعد النهائي مطلوب'),
      attachmentName: z.string().optional(),
      attachmentUrl: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'بيانات المهمة غير مكتملة.',
      });
    }

    const d = parsed.data;
    const deadlineError = validateTaskDeadline(d.deadline);
    if (deadlineError) {
      return res.status(400).json({ error: deadlineError });
    }
    const createdTask = await db.transaction(async (tx) => {
      const [taskRow] = await tx
        .insert(educationalTasks)
        .values({
          studentUserId: req.authUser!.id,
          categoryId: d.categoryId,
          fieldId: d.fieldId,
          subjectId: d.subjectId ?? null,
          stageId: d.stageId ?? null,
          title: d.title.trim(),
          description: d.description.trim(),
          requiredSkills: d.requiredSkills.trim(),
          budget: d.budget.toFixed(2),
          expectedDuration: d.expectedDuration.trim(),
          preferredMethod: d.preferredMethod,
          deadline: d.deadline.trim(),
          status: 'OPEN',
          isDemo: false,
        })
        .returning();

      if (d.attachmentName && d.attachmentUrl) {
        await tx.insert(taskAttachments).values({
          taskId: taskRow.id,
          fileName: d.attachmentName,
          fileUrl: d.attachmentUrl,
        });
      }

      await tx.insert(taskStatusHistory).values({
        taskId: taskRow.id,
        changedByUserId: req.authUser!.id,
        fromStatus: 'DRAFT',
        toStatus: 'OPEN',
        note: 'تم نشر المهمة التعليمية في سوق جسور',
      });

      return taskRow;
    });

    res.status(201).json({ task: createdTask });
  } catch (error) {
    console.error('Create task error:', error);
    res.status(500).json({ error: 'تعذر نشر المهمة التعليمية.' });
  }
});

router.patch('/tasks/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const taskId = Number(req.params.id);
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return res.status(400).json({ error: 'معرف المهمة غير صالح.' });
    }

    const [existing] = await db
      .select()
      .from(educationalTasks)
      .where(eq(educationalTasks.id, taskId))
      .limit(1);

    if (!existing) {
      return res.status(404).json({ error: 'المهمة التعليمية غير موجودة.' });
    }

    const isAdmin = req.authUser!.roles.includes('ADMIN');
    if (!isAdmin && existing.studentUserId !== req.authUser!.id) {
      return res.status(403).json({ error: 'فقط صاحب المهمة يمكنه تعديل بياناتها.' });
    }

    if (existing.status === 'COMPLETED' || existing.status === 'CANCELLED') {
      return res.status(409).json({ error: 'لا يمكن تعديل مهمة مكتملة أو ملغاة.' });
    }

    const schema = z.object({
      title: z.string().min(5, 'عنوان المهمة يجب أن يكون واضحاً').optional(),
      description: z
        .string()
        .min(15, 'يرجى كتابة وصف مفصل لما تحتاج تعلمه')
        .optional(),
      categoryId: z.number().int().positive().optional(),
      fieldId: z.number().int().positive().optional(),
      requiredSkills: z.string().max(300).optional(),
      budget: z.number().min(5).max(10000).optional(),
      expectedDuration: z.string().min(2).optional(),
      preferredMethod: z.enum(['ONLINE', 'HYBRID', 'IN_PERSON']).optional(),
      deadline: z.string().min(4).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'بيانات التعديل غير صالحة.',
      });
    }

    const d = parsed.data;
    if (d.deadline !== undefined) {
      const deadlineError = validateTaskDeadline(d.deadline);
      if (deadlineError) {
        return res.status(400).json({ error: deadlineError });
      }
    }

    const updates: Partial<typeof educationalTasks.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (d.title !== undefined) updates.title = d.title.trim();
    if (d.description !== undefined) updates.description = d.description.trim();
    if (d.categoryId !== undefined) updates.categoryId = d.categoryId;
    if (d.fieldId !== undefined) updates.fieldId = d.fieldId;
    if (d.requiredSkills !== undefined) updates.requiredSkills = d.requiredSkills.trim();
    if (d.budget !== undefined) updates.budget = d.budget.toFixed(2);
    if (d.expectedDuration !== undefined) updates.expectedDuration = d.expectedDuration.trim();
    if (d.preferredMethod !== undefined) updates.preferredMethod = d.preferredMethod;
    if (d.deadline !== undefined) updates.deadline = d.deadline.trim();

    const [updated] = await db
      .update(educationalTasks)
      .set(updates)
      .where(eq(educationalTasks.id, taskId))
      .returning();

    res.json({ task: updated });
  } catch (error) {
    console.error('Update task error:', error);
    res.status(500).json({ error: 'تعذر تحديث بيانات المهمة.' });
  }
});

router.post(
  '/tasks/:id/attachments',
  requireAuth,
  express.raw({ type: '*/*', limit: '11mb' }),
  async (req: AuthRequest, res) => {
    let savedStorageKey: string | null = null;
    try {
      const taskId = Number(req.params.id);
      if (!Number.isInteger(taskId) || taskId <= 0) {
        return res.status(400).json({ error: 'معرف المهمة غير صالح.' });
      }

      const [taskRow] = await db
        .select()
        .from(educationalTasks)
        .where(eq(educationalTasks.id, taskId))
        .limit(1);

      if (!taskRow) {
        return res.status(404).json({ error: 'المهمة التعليمية غير موجودة.' });
      }

      const isAdmin = req.authUser!.roles.includes('ADMIN');
      if (!isAdmin && taskRow.studentUserId !== req.authUser!.id) {
        return res
          .status(403)
          .json({ error: 'فقط صاحب المهمة يمكنه إرفاق ملفات لهذه المهمة.' });
      }

      if (taskRow.status === 'COMPLETED' || taskRow.status === 'CANCELLED') {
        return res
          .status(409)
          .json({ error: 'لا يمكن تعديل مرفقات مهمة مكتملة أو ملغاة.' });
      }

      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buffer.length > MAX_TASK_ATTACHMENT_BYTES) {
        return res.status(413).json({
          error: 'حجم الملف الواحد يتجاوز الحد الأقصى المسموح به (10 ميجابايت).',
        });
      }

      const mimeType = String(req.headers['content-type'] || '')
        .split(';')[0]
        .trim();
      const rawFileNameHeader = req.headers['x-file-name'];
      let fileName: string | undefined;
      if (typeof rawFileNameHeader === 'string' && rawFileNameHeader.trim()) {
        try {
          fileName = decodeURIComponent(rawFileNameHeader);
        } catch {
          fileName = rawFileNameHeader;
        }
      }

      const existingAtts = await db
        .select({
          id: taskAttachments.id,
          sizeBytes: taskAttachments.sizeBytes,
        })
        .from(taskAttachments)
        .where(eq(taskAttachments.taskId, taskId));

      const existingTotalBytes = existingAtts.reduce(
        (acc, a) => acc + (a.sizeBytes ?? 0),
        0
      );

      const saved = await saveValidatedTaskAttachmentUpload({
        taskId,
        mimeType,
        fileName,
        buffer,
        existingCount: existingAtts.length,
        existingTotalBytes,
      });

      if (!saved.ok) {
        return res.status(saved.status).json({ error: saved.error });
      }

      savedStorageKey = saved.storageKey;

      const created = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(taskAttachments)
          .values({
            taskId,
            fileName: saved.displayFileName,
            fileUrl: '/api/tasks/pending',
            mimeType: saved.mimeType,
            fileExtension: saved.fileExtension,
            sizeBytes: saved.sizeBytes,
            storageKey: saved.storageKey,
            uploadedByUserId: req.authUser!.id,
          })
          .returning();

        const protectedUrl = `/api/tasks/${taskId}/attachments/${inserted.id}/download`;
        const [finalRow] = await tx
          .update(taskAttachments)
          .set({ fileUrl: protectedUrl })
          .where(eq(taskAttachments.id, inserted.id))
          .returning();

        return finalRow;
      });

      savedStorageKey = null;
      res.status(201).json({ attachment: formatTaskAttachmentForClient(created) });
    } catch (error) {
      if (savedStorageKey) {
        await deleteTaskAttachmentFile(savedStorageKey);
      }
      console.error('Upload task attachment error:', error);
      res.status(500).json({ error: 'تعذر رفع الملف المرفق.' });
    }
  }
);

router.get(
  '/tasks/:id/attachments/:attachmentId/download',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const taskId = Number(req.params.id);
      const attachmentId = Number(req.params.attachmentId);
      if (
        !Number.isInteger(taskId) ||
        taskId <= 0 ||
        !Number.isInteger(attachmentId) ||
        attachmentId <= 0
      ) {
        return res.status(400).json({ error: 'معرف المهمة أو المرفق غير صالح.' });
      }

      const [taskRow] = await db
        .select({
          id: educationalTasks.id,
          studentUserId: educationalTasks.studentUserId,
          status: educationalTasks.status,
          studentStatus: users.accountStatus,
        })
        .from(educationalTasks)
        .innerJoin(users, eq(educationalTasks.studentUserId, users.id))
        .where(eq(educationalTasks.id, taskId))
        .limit(1);

      if (!taskRow) {
        return res.status(404).json({ error: 'المهمة التعليمية غير موجودة.' });
      }

      const callerOffers = await db
        .select({ id: taskOffers.id })
        .from(taskOffers)
        .where(
          and(
            eq(taskOffers.taskId, taskId),
            eq(taskOffers.teacherUserId, req.authUser!.id)
          )
        )
        .limit(1);

      const isAdmin = req.authUser!.roles.includes('ADMIN');
      const allowed = canUserAccessTaskAttachments({
        isAuthenticated: true,
        isAdmin,
        callerUserId: req.authUser!.id,
        callerRoles: req.authUser!.roles,
        taskOwnerUserId: taskRow.studentUserId,
        taskOwnerStatus: taskRow.studentStatus,
        taskStatus: taskRow.status,
        isOfferedOrAcceptedTeacher: callerOffers.length > 0,
      });

      if (!allowed) {
        return res
          .status(403)
          .json({ error: 'غير مصرح لك بالوصول إلى مرفقات هذه المهمة.' });
      }

      const [att] = await db
        .select()
        .from(taskAttachments)
        .where(
          and(
            eq(taskAttachments.id, attachmentId),
            eq(taskAttachments.taskId, taskId)
          )
        )
        .limit(1);

      if (!att) {
        return res.status(404).json({ error: 'المرفق غير موجود.' });
      }

      const safePath = resolveSafeTaskAttachmentPath(att.storageKey);
      if (!safePath) {
        return res.status(404).json({ error: 'ملف المرفق غير متاح على الخادم.' });
      }

      try {
        await fs.access(safePath);
      } catch {
        return res.status(404).json({ error: 'ملف المرفق غير موجود.' });
      }

      const mode = typeof req.query.mode === 'string' ? req.query.mode : 'download';
      const ext = (att.fileExtension || getTaskAttachmentExtension(att.fileName) || '').toLowerCase();
      const canInlinePreview =
        mode === 'preview' && isPreviewableTaskAttachment(ext, att.mimeType);

      const dispositionType = canInlinePreview ? 'inline' : 'attachment';
      const asciiFallback = `attachment.${ext || 'bin'}`;
      const encodedName = encodeURIComponent(att.fileName || asciiFallback);

      const contentType =
        att.mimeType === 'text/plain' ? 'text/plain; charset=utf-8' : att.mimeType;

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
      console.error('Download task attachment error:', error);
      res.status(500).json({ error: 'تعذر تحميل المرفق.' });
    }
  }
);

router.delete(
  '/tasks/:id/attachments/:attachmentId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const taskId = Number(req.params.id);
      const attachmentId = Number(req.params.attachmentId);
      if (
        !Number.isInteger(taskId) ||
        taskId <= 0 ||
        !Number.isInteger(attachmentId) ||
        attachmentId <= 0
      ) {
        return res.status(400).json({ error: 'معرف المهمة أو المرفق غير صالح.' });
      }

      const [taskRow] = await db
        .select()
        .from(educationalTasks)
        .where(eq(educationalTasks.id, taskId))
        .limit(1);

      if (!taskRow) {
        return res.status(404).json({ error: 'المهمة التعليمية غير موجودة.' });
      }

      const isAdmin = req.authUser!.roles.includes('ADMIN');
      if (!isAdmin && taskRow.studentUserId !== req.authUser!.id) {
        return res
          .status(403)
          .json({ error: 'فقط صاحب المهمة يمكنه حذف مرفقات هذه المهمة.' });
      }

      if (taskRow.status === 'COMPLETED' || taskRow.status === 'CANCELLED') {
        return res
          .status(409)
          .json({ error: 'لا يمكن حذف مرفقات مهمة مكتملة أو ملغاة.' });
      }

      const [deleted] = await db
        .delete(taskAttachments)
        .where(
          and(
            eq(taskAttachments.id, attachmentId),
            eq(taskAttachments.taskId, taskId)
          )
        )
        .returning();

      if (!deleted) {
        return res.status(404).json({ error: 'المرفق غير موجود.' });
      }

      await deleteTaskAttachmentFile(deleted.storageKey);
      res.json({ deletedId: attachmentId });
    } catch (error) {
      console.error('Delete task attachment error:', error);
      res.status(500).json({ error: 'تعذر حذف المرفق.' });
    }
  }
);

router.post(
  '/tasks/:id/offers',
  requireAuth,
  requireRole('TEACHER', 'MENTOR', 'EXPERT', 'ADMIN'),
  async (req: AuthRequest, res) => {
    try {
      const taskId = Number(req.params.id);
      const schema = z.object({
        proposal: z.string().min(15, 'تفاصيل العرض وخطة الشرح مطلوبة'),
        proposedPrice: z.number().min(5).max(10000),
        expectedDuration: z.string().min(2),
        deliveryMethod: z.enum(['ONLINE', 'HYBRID', 'IN_PERSON']).default('ONLINE'),
        additionalNotes: z.string().max(500).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'بيانات العرض غير صالحة.',
        });
      }

      const [taskRow] = await db
        .select({
          id: educationalTasks.id,
          studentUserId: educationalTasks.studentUserId,
          status: educationalTasks.status,
          title: educationalTasks.title,
          studentStatus: users.accountStatus,
        })
        .from(educationalTasks)
        .innerJoin(users, eq(educationalTasks.studentUserId, users.id))
        .where(eq(educationalTasks.id, taskId))
        .limit(1);
      if (!taskRow || taskRow.studentStatus !== 'ACTIVE') {
        return res.status(404).json({ error: 'المهمة غير موجودة.' });
      }
      if (taskRow.studentUserId === req.authUser!.id) {
        return res
          .status(400)
          .json({ error: 'لا يمكنك تقديم عرض على مهمتك الخاصة.' });
      }
      if (taskRow.status !== 'OPEN' && taskRow.status !== 'OFFERS_RECEIVED') {
        return res
          .status(409)
          .json({ error: 'هذه المهمة لم تعد تستقبل عروضاً جديدة.' });
      }

      const existingOffer = await db
        .select({ id: taskOffers.id })
        .from(taskOffers)
        .where(
          and(
            eq(taskOffers.taskId, taskId),
            eq(taskOffers.teacherUserId, req.authUser!.id)
          )
        )
        .limit(1);

      if (existingOffer.length > 0) {
        return res
          .status(409)
          .json({ error: 'لقد قمت بتقديم عرض مسبقاً على هذه المهمة.' });
      }

      const d = parsed.data;
      const offer = await db.transaction(async (tx) => {
        const [newOffer] = await tx
          .insert(taskOffers)
          .values({
            taskId,
            teacherUserId: req.authUser!.id,
            proposal: d.proposal.trim(),
            proposedPrice: d.proposedPrice.toFixed(2),
            expectedDuration: d.expectedDuration.trim(),
            deliveryMethod: d.deliveryMethod,
            additionalNotes: d.additionalNotes?.trim() || null,
            status: 'PENDING',
          })
          .returning();

        const previousStatus = taskRow.status;
        if (taskRow.status === 'OPEN') {
          await tx
            .update(educationalTasks)
            .set({ status: 'OFFERS_RECEIVED', updatedAt: new Date() })
            .where(eq(educationalTasks.id, taskId));
        }

        await tx.insert(taskStatusHistory).values({
          taskId,
          offerId: newOffer.id,
          changedByUserId: req.authUser!.id,
          fromStatus: previousStatus,
          toStatus: 'OFFERS_RECEIVED',
          note: `تم تقديم عرض من ${req.authUser!.fullName}`,
        });

        await tx.insert(notifications).values({
          userId: taskRow.studentUserId,
          type: 'TASK_OFFER',
          title: 'عرض جديد على مهمتك التعليمية',
          body: `قدّم ${req.authUser!.fullName} عرضاً بقيمة ${d.proposedPrice} دولار لمهمة "${taskRow.title}".`,
          linkUrl: `/tasks/${taskId}?focus=offers&offerId=${newOffer.id}`,
          relatedEntityType: 'TASK_OFFER',
          relatedEntityId: newOffer.id,
          senderUserId: req.authUser!.id,
          taskId,
          offerId: newOffer.id,
        });

        return newOffer;
      });

      res.status(201).json({ offer });
    } catch (error) {
      console.error('Submit offer error:', error);
      res.status(500).json({ error: 'تعذر تقديم العرض.' });
    }
  }
);

router.post(
  '/tasks/:id/accept-offer/:offerId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const taskId = Number(req.params.id);
      const offerId = Number(req.params.offerId);
      const idempotencyKey =
        (typeof req.headers['idempotency-key'] === 'string' &&
          req.headers['idempotency-key'].trim()) ||
        (typeof req.body?.idempotencyKey === 'string' &&
          req.body.idempotencyKey.trim()) ||
        null;

      const [taskRow] = await db
        .select()
        .from(educationalTasks)
        .where(eq(educationalTasks.id, taskId))
        .limit(1);

      if (!taskRow) {
        return res.status(404).json({ error: 'المهمة غير موجودة.' });
      }
      if (taskRow.studentUserId !== req.authUser!.id) {
        return res
          .status(403)
          .json({ error: 'فقط صاحب المهمة يمكنه قبول العرض.' });
      }

      if (taskRow.acceptedOfferId !== null) {
        if (idempotencyKey && taskRow.acceptedOfferId === offerId) {
          const existingPay = await findPaymentByEntityTx(db, 'TASK_OFFER', offerId);
          if (existingPay && existingPay.idempotencyKey === idempotencyKey) {
            return res.status(200).json({
              idempotentReplay: true,
              task: taskRow,
              payment: existingPay,
            });
          }
        }
        return res.status(409).json({
          error: 'تم قبول عرض مسبقاً لهذه المهمة ولا يمكن قبول أكثر من عرض.',
        });
      }

      if (taskRow.status !== 'OPEN' && taskRow.status !== 'OFFERS_RECEIVED') {
        return res.status(409).json({
          error: 'تم قبول عرض مسبقاً لهذه المهمة ولا يمكن قبول أكثر من عرض.',
        });
      }

      const [offerRow] = await db
        .select()
        .from(taskOffers)
        .where(and(eq(taskOffers.id, offerId), eq(taskOffers.taskId, taskId)))
        .limit(1);

      if (!offerRow || offerRow.status !== 'PENDING') {
        return res.status(404).json({ error: 'العرض غير متاح للقبول.' });
      }

      const result = await db.transaction(async (tx) => {
        // Atomic guard preventing concurrent double acceptance
        const updatedTasks = await tx
          .update(educationalTasks)
          .set({
            status: 'OFFER_ACCEPTED',
            acceptedOfferId: offerId,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(educationalTasks.id, taskId),
              or(
                eq(educationalTasks.status, 'OPEN'),
                eq(educationalTasks.status, 'OFFERS_RECEIVED')
              )
            )
          )
          .returning();

        if (updatedTasks.length === 0) {
          throw new Error('CONFLICT_ALREADY_ACCEPTED');
        }

        await tx
          .update(taskOffers)
          .set({ status: 'ACCEPTED', updatedAt: new Date() })
          .where(eq(taskOffers.id, offerId));

        // Reject all competing pending offers
        const allOffers = await tx
          .select()
          .from(taskOffers)
          .where(eq(taskOffers.taskId, taskId));
        for (const o of allOffers) {
          if (o.id !== offerId && o.status === 'PENDING') {
            await tx
              .update(taskOffers)
              .set({ status: 'REJECTED', updatedAt: new Date() })
              .where(eq(taskOffers.id, o.id));
          }
        }

        await tx.insert(taskStatusHistory).values({
          taskId,
          offerId,
          changedByUserId: req.authUser!.id,
          fromStatus: taskRow.status,
          toStatus: 'OFFER_ACCEPTED',
          note: 'تم قبول العرض وحجز المبلغ في الضمان وإغلاق باقي العروض تلقائياً',
        });

        const purchaseOutcome = await executeServicePurchaseTx(tx, {
          buyerUserId: taskRow.studentUserId,
          providerUserId: offerRow.teacherUserId,
          serviceType: 'TASK_OFFER',
          entityType: 'TASK_OFFER',
          entityId: offerId,
          serviceTitle: `مهمة: ${taskRow.title}`,
          amount: Number(offerRow.proposedPrice),
          idempotencyKey,
          deliveryConfirmedImmediately: false,
          metadata: { taskId, offerId },
        });

        // Reuse existing direct conversation for this task if already open, or create a new one
        const existingTaskConvs = await tx
          .select()
          .from(conversations)
          .where(eq(conversations.taskId, taskId))
          .orderBy(desc(conversations.updatedAt), desc(conversations.id));

        let conv = null as typeof existingTaskConvs[number] | null;
        if (existingTaskConvs.length > 0) {
          const mems = await tx
            .select({
              conversationId: conversationMembers.conversationId,
              userId: conversationMembers.userId,
            })
            .from(conversationMembers)
            .where(
              inArray(
                conversationMembers.conversationId,
                existingTaskConvs.map((c) => c.id)
              )
            );
          for (const candidate of existingTaskConvs) {
            const ids = mems
              .filter((m) => m.conversationId === candidate.id)
              .map((m) => m.userId);
            if (
              ids.includes(taskRow.studentUserId) &&
              ids.includes(offerRow.teacherUserId)
            ) {
              conv = candidate;
              break;
            }
          }
        }

        if (!conv) {
          const [createdConv] = await tx
            .insert(conversations)
            .values({
              subject: `مهمة: ${taskRow.title}`,
              taskId,
            })
            .returning();

          await tx.insert(conversationMembers).values([
            {
              conversationId: createdConv.id,
              userId: taskRow.studentUserId,
              lastReadAt: new Date(),
            },
            { conversationId: createdConv.id, userId: offerRow.teacherUserId },
          ]);
          conv = createdConv;
        }

        await tx.insert(notifications).values({
          userId: offerRow.teacherUserId,
          type: 'OFFER_ACCEPTED',
          title: 'تم قبول عرضك التعليمي!',
          body: `قبل ${req.authUser!.fullName} عرضك على مهمة "${taskRow.title}". يمكنك البدء بالتنفيذ والتواصل الآن.`,
          linkUrl: `/tasks/${taskId}?focus=status`,
          relatedEntityType: 'TASK_OFFER',
          relatedEntityId: offerId,
          senderUserId: req.authUser!.id,
          taskId,
          offerId,
          conversationId: conv.id,
        });

        return {
          task: updatedTasks[0],
          payment: purchaseOutcome.payment,
          idempotentReplay: purchaseOutcome.idempotentReplay,
        };
      });

      res.status(result.idempotentReplay ? 200 : 200).json(result);
    } catch (error: unknown) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'CONFLICT_ALREADY_ACCEPTED') {
        return res.status(409).json({
          error: 'تم قبول عرض مسبقاً لهذه المهمة.',
          code: 'CONFLICT_ALREADY_ACCEPTED',
        });
      }
      if (code === 'INSUFFICIENT_WALLET_BALANCE') {
        const offerIdNum = Number(req.params.offerId);
        const [offerInfo] = Number.isInteger(offerIdNum) && offerIdNum > 0
          ? await db
              .select({ proposedPrice: taskOffers.proposedPrice })
              .from(taskOffers)
              .where(eq(taskOffers.id, offerIdNum))
              .limit(1)
          : [null];
        const payload = await buildInsufficientBalanceErrorPayload(
          req.authUser!.id,
          Number(offerInfo?.proposedPrice || 0),
          'رصيدك الافتراضي المتاح غير كافٍ لقبول هذا العرض وحجز قيمته في الضمان.'
        );
        return res.status(400).json(payload);
      }
      if (code === 'CANNOT_PURCHASE_SELF') {
        return res.status(400).json({
          error: 'لا يمكنك قبول عرض من نفسك.',
          code: 'CANNOT_PURCHASE_SELF',
        });
      }
      if (code === 'BUYER_WALLET_FROZEN') {
        return res.status(403).json({
          error: 'محفظتك الافتراضية مجمدة مؤقتاً.',
          code: 'BUYER_WALLET_FROZEN',
        });
      }
      if (code === 'IDEMPOTENCY_KEY_CONFLICT') {
        return res.status(409).json({
          error: 'مفتاح عدم التكرار مستخدم لمعاملة أخرى.',
          code: 'IDEMPOTENCY_KEY_CONFLICT',
        });
      }
      console.error('Accept offer error:', error);
      res.status(500).json({ error: 'تعذر قبول العرض.' });
    }
  }
);

router.post(
  '/tasks/:id/status',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const taskId = Number(req.params.id);
      const schema = z.object({
        toStatus: z.enum([
          'IN_PROGRESS',
          'DELIVERED',
          'COMPLETED',
          'CANCELLED',
          'DISPUTED',
        ]),
        note: z.string().max(500).optional(),
        deliverableSummary: z.string().max(2000).optional(),
        deliverableUrl: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'طلب تحديث الحالة غير صالح.' });
      }

      const [taskRow] = await db
        .select()
        .from(educationalTasks)
        .where(eq(educationalTasks.id, taskId))
        .limit(1);
      if (!taskRow) {
        return res.status(404).json({ error: 'المهمة غير موجودة.' });
      }

      let acceptedTeacherId: number | null = null;
      if (taskRow.acceptedOfferId) {
        const [accOffer] = await db
          .select()
          .from(taskOffers)
          .where(eq(taskOffers.id, taskRow.acceptedOfferId))
          .limit(1);
        acceptedTeacherId = accOffer?.teacherUserId ?? null;
      }

      const isStudent = taskRow.studentUserId === req.authUser!.id;
      const isTeacher = acceptedTeacherId === req.authUser!.id;
      const isAdmin = req.authUser!.roles.includes('ADMIN');

      if (!isStudent && !isTeacher && !isAdmin) {
        return res
          .status(403)
          .json({ error: 'غير مصرح بتغيير حالة هذه المهمة.' });
      }

      const { toStatus, note, deliverableSummary, deliverableUrl } = parsed.data;
      if (!canTransitionTaskStatus(taskRow.status, toStatus)) {
        return res.status(400).json({
          error: `لا يمكن الانتقال من الحالة ${taskRow.status} إلى ${toStatus}.`,
        });
      }

      if (toStatus === 'DELIVERED' && !isTeacher && !isAdmin) {
        return res
          .status(403)
          .json({ error: 'فقط المعلّم المعيّن يمكنه تسليم المخرجات.' });
      }
      if (toStatus === 'COMPLETED' && !isStudent && !isAdmin) {
        return res
          .status(403)
          .json({ error: 'فقط الطالب صاحب المهمة يمكنه تأكيد الإتمام.' });
      }

      if (toStatus === 'CANCELLED' && taskRow.acceptedOfferId) {
        const refundGate = canRefundBeforeExecution({
          serviceType: 'TASK_OFFER',
          serviceStatus: taskRow.status,
        });
        if (!refundGate.allowed) {
          return res.status(400).json({
            error: refundGate.reason,
            requiresDispute: true,
          });
        }
      }

      if (toStatus === 'DISPUTED' && taskRow.acceptedOfferId) {
        const associatedPay = await findPaymentByEntityTx(
          db,
          'TASK_OFFER',
          taskRow.acceptedOfferId
        );
        if (associatedPay && associatedPay.status === 'HELD') {
          const disp = await openDispute({
            openerUserId: req.authUser!.id,
            isAdmin,
            paymentId: associatedPay.id,
            reason: note?.trim() || 'نزاع أثناء تنفيذ المهمة التعليمية',
            details:
              deliverableSummary?.trim() ||
              note?.trim() ||
              'طلب مراجعة إدارية حول تنفيذ المهمة التعليمية وتجميد المستحقات لحين البت.',
          });
          const [refreshedTask] = await db
            .select()
            .from(educationalTasks)
            .where(eq(educationalTasks.id, taskId))
            .limit(1);
          return res.json({ task: refreshedTask, dispute: disp });
        }
      }

      const updated = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(educationalTasks)
          .set({ status: toStatus, updatedAt: new Date() })
          .where(eq(educationalTasks.id, taskId))
          .returning();

        if (toStatus === 'DELIVERED' && deliverableSummary) {
          await tx.insert(taskDeliverables).values({
            taskId,
            submittedByUserId: req.authUser!.id,
            summary: deliverableSummary.trim(),
            deliverableUrl: deliverableUrl?.trim() || null,
          });
        }

        if (toStatus === 'DELIVERED' && taskRow.acceptedOfferId) {
          await markServiceDeliveryTx(tx, {
            entityType: 'TASK_OFFER',
            entityId: taskRow.acceptedOfferId,
          });
        }

        if (toStatus === 'COMPLETED') {
          if (taskRow.acceptedOfferId) {
            await releasePaymentEarningsTx(tx, {
              entityType: 'TASK_OFFER',
              entityId: taskRow.acceptedOfferId,
              actorUserId: req.authUser!.id,
              reason: note?.trim() || 'تأكيد إتمام المهمة التعليمية من الطالب',
            });
          }
          const [passport] = await tx
            .select()
            .from(skillPassports)
            .where(eq(skillPassports.userId, taskRow.studentUserId))
            .limit(1);
          if (passport) {
            await tx
              .update(skillPassports)
              .set({
                completedTasksCount: passport.completedTasksCount + 1,
                updatedAt: new Date(),
              })
              .where(eq(skillPassports.id, passport.id));
          }
        }

        if (toStatus === 'CANCELLED' && taskRow.acceptedOfferId) {
          await refundPurchaseTx(tx, {
            entityType: 'TASK_OFFER',
            entityId: taskRow.acceptedOfferId,
            actorUserId: req.authUser!.id,
            reason: note?.trim() || 'إلغاء المهمة التعليمية قبل بدء التنفيذ',
          });
        }

        const statusLabelsAr: Record<string, string> = {
          OPEN: 'مفتوحة',
          OFFERS_RECEIVED: 'استلام العروض',
          OFFER_ACCEPTED: 'تم قبول عرض',
          IN_PROGRESS: 'قيد التنفيذ',
          DELIVERED: 'تم التسليم للمراجعة',
          COMPLETED: 'مكتملة',
          CANCELLED: 'ملغاة',
          DISPUTED: 'تحت المراجعة',
        };
        const toStatusAr = statusLabelsAr[toStatus] || toStatus;

        await tx.insert(taskStatusHistory).values({
          taskId,
          offerId: taskRow.acceptedOfferId,
          changedByUserId: req.authUser!.id,
          fromStatus: taskRow.status,
          toStatus,
          note: note?.trim() || `تحديث الحالة إلى ${toStatusAr}`,
        });

        const notifyUserId = isStudent ? acceptedTeacherId : taskRow.studentUserId;
        if (notifyUserId) {
          const statusNotifType =
            toStatus === 'DELIVERED'
              ? 'TASK_SUBMITTED'
              : toStatus === 'COMPLETED'
                ? 'TASK_COMPLETED'
                : toStatus === 'CANCELLED'
                  ? 'TASK_CANCELLED'
                  : toStatus === 'DISPUTED'
                    ? 'TASK_DISPUTED'
                    : 'TASK_STARTED';
          const statusFocus =
            toStatus === 'DELIVERED' || toStatus === 'COMPLETED'
              ? 'deliverables'
              : 'status';
          await tx.insert(notifications).values({
            userId: notifyUserId,
            type: statusNotifType,
            title:
              toStatus === 'DELIVERED'
                ? 'تم تسليم مخرجات المهمة للمراجعة'
                : 'تحديث حالة المهمة التعليمية',
            body: `تغيرت حالة مهمة "${taskRow.title}" إلى ${toStatusAr}.`,
            linkUrl: `/tasks/${taskId}?focus=${statusFocus}`,
            relatedEntityType: 'TASK',
            relatedEntityId: taskId,
            senderUserId: req.authUser!.id,
            taskId,
          });
        }

        return row;
      });

      res.json({ task: updated });
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'DISPUTE_BLOCKS_RELEASE' || code === 'DISPUTE_BLOCKS_DIRECT_REFUND') {
        return res.status(400).json({
          error: 'يوجد نزاع مالي مفتوح على هذه المهمة؛ يجب حسمه إدارياً أولاً.',
        });
      }
      if (code === 'ALREADY_REFUNDED') {
        return res.status(409).json({ error: 'تم استرداد مبلغ المهمة مسبقاً.' });
      }
      if (code === 'DISPUTE_ALREADY_OPEN') {
        return res.status(409).json({ error: 'يوجد نزاع مفتوح بالفعل على هذه المهمة.' });
      }
      console.error('Task status update error:', error);
      res.status(500).json({ error: 'تعذر تحديث حالة المهمة.' });
    }
  }
);

router.post('/tasks/:id/review', requireAuth, async (req: AuthRequest, res) => {
  try {
    const taskId = Number(req.params.id);
    const schema = z.object({
      rating: z.number().int().min(1).max(5),
      comment: z.string().min(4),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'التقييم غير صالح.' });
    }

    const [taskRow] = await db
      .select()
      .from(educationalTasks)
      .where(eq(educationalTasks.id, taskId))
      .limit(1);

    if (
      !taskRow ||
      taskRow.studentUserId !== req.authUser!.id ||
      taskRow.status !== 'COMPLETED' ||
      !taskRow.acceptedOfferId
    ) {
      return res
        .status(400)
        .json({ error: 'يمكن التقييم فقط بعد اكتمال المهمة من قبل صاحبها.' });
    }

    const [offer] = await db
      .select()
      .from(taskOffers)
      .where(eq(taskOffers.id, taskRow.acceptedOfferId))
      .limit(1);

    if (!offer) {
      return res.status(404).json({ error: 'العرض المقبول غير موجود.' });
    }

    const [rev] = await db
      .insert(reviews)
      .values({
        authorUserId: req.authUser!.id,
        targetUserId: offer.teacherUserId,
        taskId,
        rating: parsed.data.rating,
        comment: parsed.data.comment.trim(),
      })
      .returning();

    const allRevs = await db
      .select({ rating: reviews.rating })
      .from(reviews)
      .where(eq(reviews.targetUserId, offer.teacherUserId));
    const avg =
      allRevs.reduce((acc, r) => acc + r.rating, 0) / Math.max(1, allRevs.length);

    await db
      .update(providerProfiles)
      .set({
        ratingAvg: avg.toFixed(2),
        reviewsCount: allRevs.length,
      })
      .where(eq(providerProfiles.userId, offer.teacherUserId));

    res.status(201).json({ review: rev });
  } catch (error) {
    console.error('Task review error:', error);
    res.status(500).json({ error: 'تعذر حفظ التقييم.' });
  }
});

export default router;
