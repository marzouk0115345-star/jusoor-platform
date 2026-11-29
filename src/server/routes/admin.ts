import { Router } from 'express';
import { z } from 'zod';
import { eq, desc, inArray, or } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  users,
  roles,
  userRoles,
  providerProfiles,
  centers,
  courses,
  educationalTasks,
  bookings,
  payments,
  earnings,
  wallets,
  walletTransactions,
  walletLedgerEntries,
  welcomeCreditGrants,
  disputes,
  financialAuditLogs,
  reports,
  verifications,
  fields,
  educationalStages,
  subjects,
  skills,
  taskCategories,
  platformSettings,
} from '../../db/schema.ts';
import { requireAuth, requireRole, type AuthRequest } from '../auth.ts';
import { classifyRecordOrigin, type RecordOrigin } from '../../lib/domain.ts';
import {
  adminAdjustWalletBalance,
  executeWelcomeCreditBackfill,
  getUserWalletSummaryAndLedger,
  getWalletFinancialConfig,
  previewWelcomeCreditBackfill,
  processExpiredEscrowReleases,
  refundPurchaseTx,
  releasePaymentEarningsTx,
  resolveDispute,
} from '../services/walletService.ts';
import { VIRTUAL_WALLET_DISCLAIMER_AR } from '../../lib/walletDomain.ts';

const router = Router();

router.use(requireAuth, requireRole('ADMIN'));

router.get('/admin/overview', async (_req, res) => {
  try {
    const [
      allUsers,
      allCourses,
      allTasks,
      allBookings,
      allPayments,
      allWallets,
      allWelcomeGrants,
      allDisputes,
      allReports,
      allVerifications,
      allCenters,
      settings,
    ] = await Promise.all([
      db
        .select({
          id: users.id,
          email: users.email,
          isDemo: users.isDemo,
          accountStatus: users.accountStatus,
        })
        .from(users),
      db
        .select({
          id: courses.id,
          status: courses.status,
          isDemo: courses.isDemo,
          instructorUserId: courses.instructorUserId,
        })
        .from(courses),
      db
        .select({
          id: educationalTasks.id,
          status: educationalTasks.status,
          isDemo: educationalTasks.isDemo,
          studentUserId: educationalTasks.studentUserId,
        })
        .from(educationalTasks),
      db
        .select({
          id: bookings.id,
          status: bookings.status,
          isDemo: bookings.isDemo,
          studentUserId: bookings.studentUserId,
          providerUserId: bookings.providerUserId,
        })
        .from(bookings),
      db.select().from(payments).orderBy(desc(payments.createdAt)),
      db.select().from(wallets),
      db.select().from(welcomeCreditGrants),
      db.select().from(disputes),
      db.select().from(reports).orderBy(desc(reports.createdAt)),
      db.select().from(verifications).orderBy(desc(verifications.createdAt)),
      db.select().from(centers).orderBy(desc(centers.createdAt)),
      db.select().from(platformSettings),
    ]);

    const userOriginMap = new Map<number, RecordOrigin>();
    for (const u of allUsers) {
      userOriginMap.set(u.id, classifyRecordOrigin(u.email, u.isDemo));
    }

    const originOfUser = (uid: number | null | undefined): RecordOrigin =>
      uid ? userOriginMap.get(uid) ?? 'REAL' : 'REAL';

    const nonQaUsers = allUsers.filter((u) => originOfUser(u.id) !== 'QA_TEST');
    const qaUsers = allUsers.filter((u) => originOfUser(u.id) === 'QA_TEST');

    const nonQaCourses = allCourses.filter(
      (c) => originOfUser(c.instructorUserId) !== 'QA_TEST'
    );
    const nonQaTasks = allTasks.filter(
      (t) => originOfUser(t.studentUserId) !== 'QA_TEST'
    );
    const nonQaBookings = allBookings.filter(
      (b) =>
        originOfUser(b.studentUserId) !== 'QA_TEST' &&
        originOfUser(b.providerUserId) !== 'QA_TEST'
    );
    const nonQaCenters = allCenters.filter(
      (c) => originOfUser(c.ownerUserId) !== 'QA_TEST'
    );
    const nonQaPayments = allPayments.filter(
      (p) =>
        originOfUser(p.payerUserId) !== 'QA_TEST' &&
        originOfUser(p.payeeUserId) !== 'QA_TEST'
    );
    const nonQaWallets = allWallets.filter((w) => originOfUser(w.userId) !== 'QA_TEST');
    const nonQaGrants = allWelcomeGrants.filter((g) => originOfUser(g.userId) !== 'QA_TEST');
    const nonQaVirtualPayments = nonQaPayments.filter((p) => p.paymentMode === 'VIRTUAL_WALLET');
    const activeVirtualPayments = nonQaVirtualPayments.filter((p) => p.status !== 'REFUNDED');

    const totalVolume = nonQaPayments
      .filter((p) => p.status !== 'REFUNDED')
      .reduce((s, p) => s + Number(p.amount), 0);
    const totalCommission = nonQaPayments
      .filter((p) => p.status !== 'REFUNDED')
      .reduce((s, p) => s + Number(p.commissionAmount), 0);

    const virtualEconomy = {
      isVirtualSimulation: true,
      disclaimer: VIRTUAL_WALLET_DISCLAIMER_AR,
      totalWelcomeCreditsGranted: Number(
        nonQaGrants.reduce((s, g) => s + Number(g.amount), 0).toFixed(2)
      ),
      welcomeGrantsCount: nonQaGrants.length,
      totalVirtualPurchaseVolume: Number(
        activeVirtualPayments.reduce((s, p) => s + Number(p.amount), 0).toFixed(2)
      ),
      totalVirtualCommission: Number(
        activeVirtualPayments.reduce((s, p) => s + Number(p.commissionAmount), 0).toFixed(2)
      ),
      totalAvailableBalances: Number(
        nonQaWallets.reduce((s, w) => s + Number(w.availableBalance), 0).toFixed(2)
      ),
      totalHeldEarnings: Number(
        nonQaWallets.reduce((s, w) => s + Number(w.heldEarningsBalance), 0).toFixed(2)
      ),
      totalFrozenEarnings: Number(
        nonQaWallets.reduce((s, w) => s + Number(w.frozenEarningsBalance), 0).toFixed(2)
      ),
      totalReleasedEarnings: Number(
        nonQaWallets.reduce((s, w) => s + Number(w.releasedEarningsTotal), 0).toFixed(2)
      ),
      totalRefundedVolume: Number(
        nonQaWallets.reduce((s, w) => s + Number(w.totalRefunded), 0).toFixed(2)
      ),
      openDisputesCount: allDisputes.filter(
        (d) => d.status === 'OPEN' || d.status === 'UNDER_REVIEW'
      ).length,
    };

    res.json({
      stats: {
        usersCount: nonQaUsers.length,
        realUsersCount: nonQaUsers.filter((u) => originOfUser(u.id) === 'REAL').length,
        demoUsersCount: nonQaUsers.filter((u) => originOfUser(u.id) === 'DEMO').length,
        qaUsersCount: qaUsers.length,
        coursesCount: nonQaCourses.length,
        publishedCoursesCount: nonQaCourses.filter((c) => c.status === 'PUBLISHED')
          .length,
        tasksCount: nonQaTasks.length,
        openTasksCount: nonQaTasks.filter(
          (t) => t.status === 'OPEN' || t.status === 'OFFERS_RECEIVED'
        ).length,
        bookingsCount: nonQaBookings.length,
        centersCount: nonQaCenters.length,
        openReportsCount: allReports.filter((r) => r.status === 'OPEN').length,
        pendingVerificationsCount: allVerifications.filter(
          (v) => v.status === 'PENDING'
        ).length,
        openDisputesCount: virtualEconomy.openDisputesCount,
        totalVolume: Number(totalVolume.toFixed(2)),
        totalCommission: Number(totalCommission.toFixed(2)),
        virtualEconomy,
        qaBreakdown: {
          users: qaUsers.length,
          courses: allCourses.length - nonQaCourses.length,
          tasks: allTasks.length - nonQaTasks.length,
          bookings: allBookings.length - nonQaBookings.length,
          centers: allCenters.length - nonQaCenters.length,
          payments: allPayments.length - nonQaPayments.length,
        },
      },
      settings,
    });
  } catch (error) {
    console.error('Admin overview error:', error);
    res.status(500).json({ error: 'تعذر تحميل إحصائيات الإدارة.' });
  }
});

router.get('/admin/users', async (req, res) => {
  try {
    const originFilter =
      typeof req.query.origin === 'string' ? req.query.origin.toUpperCase() : '';
    const userRows = await db.select().from(users).orderBy(desc(users.createdAt));
    const roleAssignments = await db
      .select({
        userId: userRoles.userId,
        code: roles.code,
      })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id));

    const map = new Map<number, string[]>();
    for (const ra of roleAssignments) {
      const list = map.get(ra.userId) || [];
      list.push(ra.code);
      map.set(ra.userId, list);
    }

    const mapped = userRows.map((u) => ({
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      accountStatus: u.accountStatus,
      emailVerified: u.emailVerified,
      isDemo: u.isDemo,
      recordOrigin: classifyRecordOrigin(u.email, u.isDemo),
      createdAt: u.createdAt,
      roles: map.get(u.id) || [],
    }));

    const filtered =
      originFilter === 'REAL' || originFilter === 'DEMO' || originFilter === 'QA_TEST'
        ? mapped.filter((u) => u.recordOrigin === originFilter)
        : mapped;

    res.json({ users: filtered });
  } catch (error) {
    console.error('Admin users error:', error);
    res.status(500).json({ error: 'تعذر جلب المستخدمين.' });
  }
});

router.patch('/admin/users/:id/status', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({ accountStatus: z.enum(['ACTIVE', 'SUSPENDED']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'الحالة غير صالحة.' });
    }
    const [updated] = await db
      .update(users)
      .set({ accountStatus: parsed.data.accountStatus, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    res.json({ user: updated });
  } catch (error) {
    console.error('Admin user status error:', error);
    res.status(500).json({ error: 'تعذر تحديث حالة المستخدم.' });
  }
});

router.put('/admin/users/:id/roles', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      roleCodes: z.array(
        z.enum([
          'STUDENT',
          'TEACHER',
          'MENTOR',
          'EXPERT',
          'CENTER_OWNER',
          'CENTER_STAFF',
          'ADMIN',
        ])
      ).min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'الأدوار المحددة غير صالحة.' });
    }

    await db.transaction(async (tx) => {
      await tx.delete(userRoles).where(eq(userRoles.userId, id));
      for (const code of parsed.data.roleCodes) {
        const [r] = await tx
          .select()
          .from(roles)
          .where(eq(roles.code, code))
          .limit(1);
        if (r) {
          await tx.insert(userRoles).values({ userId: id, roleId: r.id });
        }
      }
    });

    res.json({ updated: true });
  } catch (error) {
    console.error('Admin user roles error:', error);
    res.status(500).json({ error: 'تعذر تحديث أدوار المستخدم.' });
  }
});

router.get('/admin/moderation', async (_req, res) => {
  try {
    const [allUsers, providersList, centersList, reportsList, paymentsList, coursesList, tasksList] =
      await Promise.all([
        db
          .select({ id: users.id, email: users.email, isDemo: users.isDemo })
          .from(users),
        db
          .select({
            userId: providerProfiles.userId,
            fullName: users.fullName,
            email: users.email,
            isDemo: users.isDemo,
            providerType: providerProfiles.providerType,
            headline: providerProfiles.headline,
            verificationStatus: providerProfiles.verificationStatus,
          })
          .from(providerProfiles)
          .innerJoin(users, eq(providerProfiles.userId, users.id)),
        db.select().from(centers).orderBy(desc(centers.createdAt)),
        db.select().from(reports).orderBy(desc(reports.createdAt)),
        db.select().from(payments).orderBy(desc(payments.createdAt)),
        db.select().from(courses).orderBy(desc(courses.createdAt)),
        db.select().from(educationalTasks).orderBy(desc(educationalTasks.createdAt)),
      ]);

    const userOriginMap = new Map<number, RecordOrigin>();
    for (const u of allUsers) {
      userOriginMap.set(u.id, classifyRecordOrigin(u.email, u.isDemo));
    }
    const originOfUser = (uid: number | null | undefined): RecordOrigin =>
      uid ? userOriginMap.get(uid) ?? 'REAL' : 'REAL';

    res.json({
      providers: providersList.map((p) => ({
        ...p,
        recordOrigin: classifyRecordOrigin(p.email, p.isDemo),
      })),
      centers: centersList.map((c) => ({
        ...c,
        recordOrigin: originOfUser(c.ownerUserId),
      })),
      reports: reportsList,
      payments: paymentsList.map((p) => ({
        ...p,
        recordOrigin:
          originOfUser(p.payerUserId) === 'QA_TEST' ||
          originOfUser(p.payeeUserId) === 'QA_TEST'
            ? 'QA_TEST'
            : originOfUser(p.payerUserId),
      })),
      courses: coursesList.map((c) => ({
        ...c,
        recordOrigin: originOfUser(c.instructorUserId),
      })),
      tasks: tasksList.map((t) => ({
        ...t,
        recordOrigin: originOfUser(t.studentUserId),
      })),
    });
  } catch (error) {
    console.error('Admin moderation error:', error);
    res.status(500).json({ error: 'تعذر جلب بيانات المراجعة.' });
  }
});

router.patch('/admin/providers/:userId/verify', async (req: AuthRequest, res) => {
  try {
    const targetUserId = Number(req.params.userId);
    const schema = z.object({
      status: z.enum(['VERIFIED', 'REJECTED', 'PENDING']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'حالة التوثيق غير صالحة.' });
    }

    const [updated] = await db
      .update(providerProfiles)
      .set({ verificationStatus: parsed.data.status })
      .where(eq(providerProfiles.userId, targetUserId))
      .returning();

    res.json({ provider: updated });
  } catch (error) {
    console.error('Verify provider error:', error);
    res.status(500).json({ error: 'تعذر تحديث توثيق مقدّم الخدمة.' });
  }
});

router.patch('/admin/centers/:id/verify', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'معرف المركز غير صالح.' });
    }
    const schema = z.object({
      status: z.enum(['VERIFIED', 'REJECTED', 'PENDING', 'UNVERIFIED']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'الحالة غير صالحة.' });
    }
    const [updated] = await db
      .update(centers)
      .set({
        verificationStatus: parsed.data.status,
        updatedAt: new Date(),
      })
      .where(eq(centers.id, id))
      .returning();
    if (!updated) {
      return res.status(404).json({ error: 'المركز التعليمي غير موجود.' });
    }
    res.json({ center: updated });
  } catch (error) {
    console.error('Verify center error:', error);
    res.status(500).json({ error: 'تعذر تحديث توثيق المركز.' });
  }
});

router.patch('/admin/reports/:id', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      status: z.enum(['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED']),
      resolutionNote: z.string().max(500).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'بيانات المراجعة غير صالحة.' });
    }

    const [updated] = await db
      .update(reports)
      .set({
        status: parsed.data.status,
        resolutionNote: parsed.data.resolutionNote?.trim() || null,
        resolvedByUserId: req.authUser!.id,
        resolvedAt: new Date(),
      })
      .where(eq(reports.id, id))
      .returning();

    res.json({ report: updated });
  } catch (error) {
    console.error('Resolve report error:', error);
    res.status(500).json({ error: 'تعذر تحديث البلاغ.' });
  }
});

router.post('/admin/taxonomy/fields', async (req, res) => {
  try {
    const schema = z.object({
      nameAr: z.string().min(2),
      nameEn: z.string().min(2),
      descriptionAr: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'اسم المجال بالعربية والإنجليزية مطلوب.' });
    }

    const slug = `${parsed.data.nameEn
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString().slice(-4)}`;

    const [created] = await db
      .insert(fields)
      .values({
        slug,
        nameAr: parsed.data.nameAr.trim(),
        nameEn: parsed.data.nameEn.trim(),
        descriptionAr: parsed.data.descriptionAr?.trim() || null,
      })
      .returning();

    res.status(201).json({ field: created });
  } catch (error) {
    console.error('Add field error:', error);
    res.status(500).json({ error: 'تعذر إضافة المجال التعليمي.' });
  }
});

router.post('/admin/taxonomy/stages', async (req, res) => {
  try {
    const schema = z.object({
      nameAr: z.string().min(2),
      nameEn: z.string().min(2),
      sortOrder: z.number().int().default(10),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'بيانات المرحلة غير مكتملة.' });
    }
    const slug = `stage-${Date.now()}`;
    const [created] = await db
      .insert(educationalStages)
      .values({
        slug,
        nameAr: parsed.data.nameAr.trim(),
        nameEn: parsed.data.nameEn.trim(),
        sortOrder: parsed.data.sortOrder,
      })
      .returning();
    res.status(201).json({ stage: created });
  } catch (error) {
    console.error('Add stage error:', error);
    res.status(500).json({ error: 'تعذر إضافة المرحلة التعليمية.' });
  }
});

router.post('/admin/taxonomy/skills', async (req, res) => {
  try {
    const schema = z.object({
      fieldId: z.number().int().positive(),
      nameAr: z.string().min(2),
      nameEn: z.string().min(2),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'بيانات المهارة غير مكتملة.' });
    }
    const [created] = await db
      .insert(skills)
      .values({
        fieldId: parsed.data.fieldId,
        slug: `skill-${Date.now()}`,
        nameAr: parsed.data.nameAr.trim(),
        nameEn: parsed.data.nameEn.trim(),
      })
      .returning();
    res.status(201).json({ skill: created });
  } catch (error) {
    console.error('Add skill error:', error);
    res.status(500).json({ error: 'تعذر إضافة المهارة.' });
  }
});

router.post('/admin/taxonomy/subjects', async (req, res) => {
  try {
    const schema = z.object({
      fieldId: z.number().int().positive(),
      stageId: z.number().int().positive().nullable().optional(),
      nameAr: z.string().min(2),
      nameEn: z.string().min(2),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'بيانات المادة غير مكتملة.' });
    }
    const [created] = await db
      .insert(subjects)
      .values({
        fieldId: parsed.data.fieldId,
        stageId: parsed.data.stageId ?? null,
        slug: `subject-${Date.now()}`,
        nameAr: parsed.data.nameAr.trim(),
        nameEn: parsed.data.nameEn.trim(),
      })
      .returning();
    res.status(201).json({ subject: created });
  } catch (error) {
    console.error('Add subject error:', error);
    res.status(500).json({ error: 'تعذر إضافة المادة.' });
  }
});

router.post('/admin/taxonomy/categories', async (req, res) => {
  try {
    const schema = z.object({
      nameAr: z.string().min(2),
      nameEn: z.string().min(2),
      descriptionAr: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'بيانات التصنيف غير مكتملة.' });
    }
    const [created] = await db
      .insert(taskCategories)
      .values({
        slug: `cat-${Date.now()}`,
        nameAr: parsed.data.nameAr.trim(),
        nameEn: parsed.data.nameEn.trim(),
        descriptionAr: parsed.data.descriptionAr?.trim() || null,
      })
      .returning();
    res.status(201).json({ category: created });
  } catch (error) {
    console.error('Add category error:', error);
    res.status(500).json({ error: 'تعذر إضافة التصنيف.' });
  }
});

router.patch('/admin/payments/:id/status', async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      status: z.enum(['PENDING_SETUP', 'PENDING', 'HELD', 'RELEASED', 'REFUNDED']),
      reason: z.string().max(400).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'الحالة المالية غير صالحة.' });
    }

    const [existing] = await db.select().from(payments).where(eq(payments.id, id)).limit(1);
    if (!existing) {
      return res.status(404).json({ error: 'المعاملة المالية غير موجودة.' });
    }

    if (existing.paymentMode === 'VIRTUAL_WALLET') {
      if (parsed.data.status === 'RELEASED') {
        const outcome = await db.transaction((tx) =>
          releasePaymentEarningsTx(tx, {
            paymentId: id,
            actorUserId: req.authUser!.id,
            reason: parsed.data.reason?.trim() || 'تحرير إداري لأرباح المعاملة',
          })
        );
        return res.json({ payment: outcome.payment });
      }
      if (parsed.data.status === 'REFUNDED') {
        const outcome = await db.transaction((tx) =>
          refundPurchaseTx(tx, {
            paymentId: id,
            actorUserId: req.authUser!.id,
            reason: parsed.data.reason?.trim() || 'استرداد إداري للمشتري',
          })
        );
        return res.json({ payment: outcome.payment });
      }
      return res.status(400).json({
        error: 'معاملات المحفظة الافتراضية تخضع لدفتر القيد المزدوج ولا يمكن تعديل حالتها يدوياً إلا بالتحرير أو الاسترداد.',
      });
    }

    const [updated] = await db
      .update(payments)
      .set({ status: parsed.data.status, updatedAt: new Date() })
      .where(eq(payments.id, id))
      .returning();
    res.json({ payment: updated });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'ALREADY_REFUNDED') {
      return res.status(409).json({ error: 'تم استرداد هذه المعاملة مسبقاً.' });
    }
    if (code === 'DISPUTE_BLOCKS_RELEASE' || code === 'DISPUTE_BLOCKS_DIRECT_REFUND') {
      return res.status(400).json({ error: 'يوجد نزاع مفتوح على هذه المعاملة؛ يجب حسمه من قسم النزاعات.' });
    }
    if (code === 'CANNOT_REFUND_RELEASED_PAYMENT') {
      return res.status(400).json({ error: 'لا يمكن استرداد معاملة تم تحرير أرباحها بالفعل.' });
    }
    console.error('Update payment status error:', error);
    res.status(500).json({ error: 'تعذر تحديث حالة المعاملة.' });
  }
});

router.put('/admin/settings', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      key: z.string().min(2),
      value: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'الإعداد غير صالح.' });
    }
    const { key, value } = parsed.data;
    if (key === 'commission_rate_percent') {
      const num = Number(value);
      if (!Number.isFinite(num) || num < 0 || num > 100) {
        return res.status(400).json({ error: 'نسبة العمولة يجب أن تكون بين 0% و 100%.' });
      }
    } else if (key === 'welcome_bonus_amount') {
      const num = Number(value);
      if (!Number.isFinite(num) || num < 0 || num > 1_000_000) {
        return res.status(400).json({ error: 'قيمة الرصيد الترحيبي غير صالحة.' });
      }
    } else if (key === 'welcome_bonus_enabled') {
      if (value !== 'true' && value !== 'false') {
        return res.status(400).json({ error: 'قيمة التفعيل يجب أن تكون true أو false.' });
      }
    } else if (key === 'escrow_release_days') {
      const num = Number(value);
      if (!Number.isInteger(num) || num < 1 || num > 90) {
        return res.status(400).json({ error: 'مهلة التحرير التلقائي يجب أن تكون بين 1 و 90 يوماً.' });
      }
    }

    const [prev] = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.key, key))
      .limit(1);

    const [updated] = await db
      .insert(platformSettings)
      .values({
        key,
        value,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value, updatedAt: new Date() },
      })
      .returning();

    if (
      [
        'commission_rate_percent',
        'welcome_bonus_amount',
        'welcome_bonus_enabled',
        'escrow_release_days',
      ].includes(key)
    ) {
      await db.insert(financialAuditLogs).values({
        actorUserId: req.authUser!.id,
        action: 'FINANCIAL_SETTING_UPDATED',
        targetType: 'PLATFORM_SETTING',
        summary: `تعديل الإعداد المالي ${key}: من "${prev?.value ?? 'غير محدد'}" إلى "${value}"`,
        detailsJson: { key, previousValue: prev?.value ?? null, newValue: value },
      });
    }

    res.json({ setting: updated });
  } catch (error) {
    console.error('Update setting error:', error);
    res.status(500).json({ error: 'تعذر حفظ الإعداد.' });
  }
});

router.get('/admin/wallet/overview', async (_req, res) => {
  try {
    const [config, allWallets, allGrants, allDisputes, allPayments, auditRows] = await Promise.all([
      getWalletFinancialConfig(db),
      db.select().from(wallets),
      db.select().from(welcomeCreditGrants),
      db.select().from(disputes),
      db.select().from(payments),
      db
        .select()
        .from(financialAuditLogs)
        .orderBy(desc(financialAuditLogs.createdAt), desc(financialAuditLogs.id))
        .limit(50),
    ]);

    const allUsers = await db
      .select({ id: users.id, email: users.email, isDemo: users.isDemo, fullName: users.fullName })
      .from(users);
    const originMap = new Map(
      allUsers.map((u) => [u.id, classifyRecordOrigin(u.email, u.isDemo)])
    );
    const nameMap = new Map(allUsers.map((u) => [u.id, u.fullName]));

    const nonQaWallets = allWallets.filter((w) => originMap.get(w.userId) !== 'QA_TEST');
    const nonQaGrants = allGrants.filter((g) => originMap.get(g.userId) !== 'QA_TEST');
    const nonQaVirtualPayments = allPayments.filter(
      (p) =>
        p.paymentMode === 'VIRTUAL_WALLET' &&
        originMap.get(p.payerUserId) !== 'QA_TEST' &&
        (!p.payeeUserId || originMap.get(p.payeeUserId) !== 'QA_TEST')
    );
    const activeVirtualPayments = nonQaVirtualPayments.filter((p) => p.status !== 'REFUNDED');

    res.json({
      isVirtualSimulation: true,
      disclaimer: VIRTUAL_WALLET_DISCLAIMER_AR,
      config,
      summary: {
        walletsCount: nonQaWallets.length,
        welcomeGrantsCount: nonQaGrants.length,
        totalWelcomeCreditsGranted: Number(
          nonQaGrants.reduce((s, g) => s + Number(g.amount), 0).toFixed(2)
        ),
        totalAvailableBalances: Number(
          nonQaWallets.reduce((s, w) => s + Number(w.availableBalance), 0).toFixed(2)
        ),
        totalHeldEarnings: Number(
          nonQaWallets.reduce((s, w) => s + Number(w.heldEarningsBalance), 0).toFixed(2)
        ),
        totalFrozenEarnings: Number(
          nonQaWallets.reduce((s, w) => s + Number(w.frozenEarningsBalance), 0).toFixed(2)
        ),
        totalReleasedEarnings: Number(
          nonQaWallets.reduce((s, w) => s + Number(w.releasedEarningsTotal), 0).toFixed(2)
        ),
        totalRefundedVolume: Number(
          nonQaWallets.reduce((s, w) => s + Number(w.totalRefunded), 0).toFixed(2)
        ),
        totalVirtualPurchaseVolume: Number(
          activeVirtualPayments.reduce((s, p) => s + Number(p.amount), 0).toFixed(2)
        ),
        totalVirtualCommission: Number(
          activeVirtualPayments.reduce((s, p) => s + Number(p.commissionAmount), 0).toFixed(2)
        ),
        openDisputesCount: allDisputes.filter(
          (d) => d.status === 'OPEN' || d.status === 'UNDER_REVIEW'
        ).length,
      },
      auditLogs: auditRows.map((a) => ({
        ...a,
        actorName: a.actorUserId ? nameMap.get(a.actorUserId) || null : 'النظام التلقائي',
      })),
    });
  } catch (error) {
    console.error('Admin wallet overview error:', error);
    res.status(500).json({ error: 'تعذر تحميل ملخص المحفظة الإدارية.' });
  }
});

router.get('/admin/wallet/transactions', async (req, res) => {
  try {
    const typeFilter = typeof req.query.type === 'string' ? req.query.type.trim() : '';
    const serviceFilter = typeof req.query.serviceType === 'string' ? req.query.serviceType.trim() : '';
    const userIdFilter = Number(req.query.userId || 0);
    const originFilter = typeof req.query.origin === 'string' ? req.query.origin.toUpperCase() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const txRows = await db
      .select()
      .from(walletTransactions)
      .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id))
      .limit(200);

    const txIds = txRows.map((t) => t.id);
    const userIds = Array.from(
      new Set(txRows.flatMap((t) => [t.userId, t.counterpartyUserId]).filter((x): x is number => Boolean(x)))
    );

    const [entryRows, userRows] = await Promise.all([
      txIds.length
        ? db.select().from(walletLedgerEntries).where(inArray(walletLedgerEntries.transactionId, txIds))
        : [],
      userIds.length
        ? db
            .select({ id: users.id, fullName: users.fullName, email: users.email, isDemo: users.isDemo })
            .from(users)
            .where(inArray(users.id, userIds))
        : [],
    ]);

    const userMap = new Map(userRows.map((u) => [u.id, u]));

    const enriched = txRows
      .map((t) => {
        const u = t.userId ? userMap.get(t.userId) : undefined;
        const cp = t.counterpartyUserId ? userMap.get(t.counterpartyUserId) : undefined;
        const recordOrigin = u
          ? classifyRecordOrigin(u.email, u.isDemo)
          : cp
            ? classifyRecordOrigin(cp.email, cp.isDemo)
            : 'REAL';
        return {
          ...t,
          userName: u?.fullName ?? null,
          userEmail: u?.email ?? null,
          counterpartyName: cp?.fullName ?? null,
          recordOrigin,
          entries: entryRows.filter((e) => e.transactionId === t.id),
        };
      })
      .filter((item) => {
        if (typeFilter && item.transactionType !== typeFilter) return false;
        if (serviceFilter && item.serviceType !== serviceFilter) return false;
        if (userIdFilter > 0 && item.userId !== userIdFilter && item.counterpartyUserId !== userIdFilter) {
          return false;
        }
        if (
          (originFilter === 'REAL' || originFilter === 'DEMO' || originFilter === 'QA_TEST') &&
          item.recordOrigin !== originFilter
        ) {
          return false;
        }
        if (q) {
          const hay = `${item.reference} ${item.reason} ${item.userName || ''} ${item.counterpartyName || ''} ${item.userEmail || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

    res.json({ transactions: enriched });
  } catch (error) {
    console.error('Admin wallet transactions error:', error);
    res.status(500).json({ error: 'تعذر جلب سجل المعاملات الافتراضية.' });
  }
});

router.get('/admin/wallet/users/:userId', async (req, res) => {
  try {
    const targetUserId = Number(req.params.userId);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ error: 'معرّف المستخدم غير صالح.' });
    }
    const [targetUser] = await db
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        accountStatus: users.accountStatus,
        isDemo: users.isDemo,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.id, targetUserId))
      .limit(1);

    if (!targetUser) {
      return res.status(404).json({ error: 'المستخدم غير موجود.' });
    }

    const summary = await getUserWalletSummaryAndLedger(targetUserId);
    res.json({
      user: {
        ...targetUser,
        recordOrigin: classifyRecordOrigin(targetUser.email, targetUser.isDemo),
      },
      ...summary,
    });
  } catch (error) {
    console.error('Admin user wallet error:', error);
    res.status(500).json({ error: 'تعذر جلب محفظة المستخدم.' });
  }
});

router.post('/admin/wallet/adjust', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      targetUserId: z.number().int().positive(),
      direction: z.enum(['CREDIT', 'DEBIT']),
      amount: z.number().positive().max(1_000_000),
      reason: z.string().min(4, 'يرجى كتابة سبب واضح للتسوية الإدارية').max(300),
      idempotencyKey: z.string().min(4).max(120).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'بيانات التسوية الإدارية غير صالحة.',
      });
    }

    const [targetUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, parsed.data.targetUserId))
      .limit(1);
    if (!targetUser) {
      return res.status(404).json({ error: 'المستخدم المستهدف غير موجود.' });
    }

    const result = await adminAdjustWalletBalance({
      adminUserId: req.authUser!.id,
      targetUserId: parsed.data.targetUserId,
      direction: parsed.data.direction,
      amount: parsed.data.amount,
      reason: parsed.data.reason,
      idempotencyKey: parsed.data.idempotencyKey || null,
    });

    res.status(result.idempotentReplay ? 200 : 201).json(result);
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'INSUFFICIENT_WALLET_BALANCE') {
      return res.status(400).json({
        error: 'الرصيد المتاح لدى المستخدم لا يكفي لتنفيذ هذا الخصم الإداري.',
      });
    }
    if (code === 'INVALID_ADJUSTMENT_AMOUNT') {
      return res.status(400).json({ error: 'مبلغ التسوية يجب أن يكون أكبر من صفر.' });
    }
    console.error('Admin adjust wallet error:', error);
    res.status(500).json({ error: 'تعذر تنفيذ التسوية المالية الإدارية.' });
  }
});

router.get('/admin/wallet/welcome-backfill/preview', async (_req, res) => {
  try {
    const preview = await previewWelcomeCreditBackfill();
    res.json(preview);
  } catch (error) {
    console.error('Welcome backfill preview error:', error);
    res.status(500).json({ error: 'تعذر معاينة المستحقين للرصيد الترحيبي.' });
  }
});

router.post('/admin/wallet/welcome-backfill/execute', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      userIds: z.array(z.number().int().positive()).optional(),
      includeDemo: z.boolean().optional(),
      includeQa: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'معاملات التنفيذ غير صالحة.' });
    }

    const outcome = await executeWelcomeCreditBackfill({
      adminUserId: req.authUser!.id,
      userIds: parsed.data.userIds,
      includeDemo: parsed.data.includeDemo,
      includeQa: parsed.data.includeQa,
    });

    res.json(outcome);
  } catch (error) {
    console.error('Welcome backfill execute error:', error);
    res.status(500).json({ error: 'تعذر تنفيذ منح الرصيد الترحيبي للحسابات المؤهلة.' });
  }
});

router.post('/admin/wallet/process-escrow-releases', async (_req, res) => {
  try {
    const outcome = await processExpiredEscrowReleases();
    res.json(outcome);
  } catch (error) {
    console.error('Process escrow releases error:', error);
    res.status(500).json({ error: 'تعذر تشغيل معالجة تحرير الأرباح المنتهية مهلتها.' });
  }
});

router.get('/admin/disputes', async (req, res) => {
  try {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const rows = await db
      .select()
      .from(disputes)
      .orderBy(desc(disputes.createdAt), desc(disputes.id));

    const filteredRows = statusFilter ? rows.filter((d) => d.status === statusFilter) : rows;
    const userIds = Array.from(
      new Set(
        filteredRows
          .flatMap((d) => [d.openedByUserId, d.againstUserId, d.resolvedByUserId])
          .filter((x): x is number => Boolean(x))
      )
    );
    const paymentIds = Array.from(new Set(filteredRows.map((d) => d.paymentId)));

    const [userRows, payRows] = await Promise.all([
      userIds.length
        ? db
            .select({ id: users.id, fullName: users.fullName, email: users.email, isDemo: users.isDemo })
            .from(users)
            .where(inArray(users.id, userIds))
        : [],
      paymentIds.length
        ? db.select().from(payments).where(inArray(payments.id, paymentIds))
        : [],
    ]);

    const userMap = new Map(userRows.map((u) => [u.id, u]));
    const payMap = new Map(payRows.map((p) => [p.id, p]));

    res.json({
      disputes: filteredRows.map((d) => {
        const opener = userMap.get(d.openedByUserId);
        const against = userMap.get(d.againstUserId);
        const resolver = d.resolvedByUserId ? userMap.get(d.resolvedByUserId) : undefined;
        return {
          ...d,
          openedByName: opener?.fullName || null,
          againstName: against?.fullName || null,
          resolvedByName: resolver?.fullName || null,
          recordOrigin: opener ? classifyRecordOrigin(opener.email, opener.isDemo) : 'REAL',
          payment: payMap.get(d.paymentId) || null,
        };
      }),
    });
  } catch (error) {
    console.error('Admin disputes error:', error);
    res.status(500).json({ error: 'تعذر جلب النزاعات المالية.' });
  }
});

router.post('/admin/disputes/:id/resolve', async (req: AuthRequest, res) => {
  try {
    const disputeId = Number(req.params.id);
    if (!Number.isInteger(disputeId) || disputeId <= 0) {
      return res.status(400).json({ error: 'معرّف النزاع غير صالح.' });
    }
    const schema = z.object({
      decision: z.enum(['RELEASE_TO_PROVIDER', 'REFUND_BUYER']),
      resolutionNote: z
        .string()
        .min(5, 'يجب إدخال ملاحظة وتبرير إداري واضح (5 أحرف على الأقل)')
        .max(1000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'بيانات حسم النزاع غير صالحة.',
      });
    }

    const updatedDispute = await resolveDispute({
      disputeId,
      adminUserId: req.authUser!.id,
      decision: parsed.data.decision,
      resolutionNote: parsed.data.resolutionNote,
    });

    res.json({
      dispute: updatedDispute,
      message:
        parsed.data.decision === 'RELEASE_TO_PROVIDER'
          ? 'تم حسم النزاع وتحرير الأرباح لمقدّم الخدمة.'
          : 'تم حسم النزاع وإعادة الرصيد بالكامل للمشتري.',
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'DISPUTE_NOT_FOUND') {
      return res.status(404).json({ error: 'النزاع غير موجود.' });
    }
    if (code === 'DISPUTE_ALREADY_RESOLVED') {
      return res.status(409).json({ error: 'تم حسم هذا النزاع مسبقاً.' });
    }
    console.error('Resolve dispute error:', error);
    res.status(500).json({ error: 'تعذر حسم النزاع المالي.' });
  }
});

export default router;
