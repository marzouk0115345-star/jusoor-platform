import { Router } from 'express';
import { z } from 'zod';
import { eq, and, desc, asc, or, gt, sql, inArray } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  users,
  providerProfiles,
  availability,
  bookings,
  sessions,
  teachingSessions,
  payments,
  disputes,
  notifications,
  conversations,
  conversationMembers,
} from '../../db/schema.ts';
import {
  requireAuth,
  optionalAuth,
  requireRole,
  type AuthRequest,
} from '../auth.ts';
import {
  validateAvailabilitySlot,
  mapBookingStatusToSessionStatus,
} from '../../lib/domain.ts';
import { canRefundBeforeExecution } from '../../lib/walletDomain.ts';
import {
  executeServicePurchaseTx,
  findPaymentByEntityTx,
  markServiceDeliveryTx,
  refundPurchaseTx,
  releasePaymentEarningsTx,
} from '../services/walletService.ts';
import { buildInsufficientBalanceErrorPayload } from '../services/checkoutService.ts';

const router = Router();

router.get('/providers', optionalAuth, async (req: AuthRequest, res) => {
  try {
    const typeFilter =
      typeof req.query.type === 'string' ? req.query.type : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const rows = await db
      .select({
        userId: users.id,
        fullName: users.fullName,
        email: users.email,
        providerType: providerProfiles.providerType,
        headline: providerProfiles.headline,
        bio: providerProfiles.bio,
        qualifications: providerProfiles.qualifications,
        yearsExperience: providerProfiles.yearsExperience,
        hourlyRate: providerProfiles.hourlyRate,
        currency: providerProfiles.currency,
        verificationStatus: providerProfiles.verificationStatus,
        ratingAvg: providerProfiles.ratingAvg,
        reviewsCount: providerProfiles.reviewsCount,
        isAcceptingTasks: providerProfiles.isAcceptingTasks,
        isAcceptingBookings: providerProfiles.isAcceptingBookings,
      })
      .from(providerProfiles)
      .innerJoin(users, eq(providerProfiles.userId, users.id))
      .where(eq(users.accountStatus, 'ACTIVE'))
      .orderBy(desc(providerProfiles.ratingAvg));

    const filtered = rows.filter((p) => {
      if (typeFilter && p.providerType !== typeFilter) return false;
      if (
        q &&
        !p.fullName.toLowerCase().includes(q) &&
        !p.headline.toLowerCase().includes(q) &&
        !p.bio.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    const [allOpenSlots, openTeachingCounts] = await Promise.all([
      db
        .select()
        .from(availability)
        .where(eq(availability.isBooked, false))
        .orderBy(asc(availability.slotDate), asc(availability.startTime)),
      db
        .select({
          teacherUserId: teachingSessions.teacherUserId,
          count: sql<number>`count(*)::int`,
        })
        .from(teachingSessions)
        .where(
          and(
            eq(teachingSessions.status, 'OPEN'),
            gt(teachingSessions.endTime, new Date())
          )
        )
        .groupBy(teachingSessions.teacherUserId),
    ]);

    const slotsByProvider = new Map<number, typeof allOpenSlots>();
    for (const slot of allOpenSlots) {
      const list = slotsByProvider.get(slot.providerUserId) ?? [];
      list.push(slot);
      slotsByProvider.set(slot.providerUserId, list);
    }

    const teachingCountMap = new Map<number, number>(
      openTeachingCounts.map((r) => [r.teacherUserId, r.count])
    );

    const enriched = filtered.map((p) => ({
      ...p,
      availableSlots: slotsByProvider.get(p.userId) ?? [],
      openSessionsCount: teachingCountMap.get(p.userId) ?? 0,
    }));

    res.json({ providers: enriched });
  } catch (error) {
    console.error('Providers list error:', error);
    res.status(500).json({ error: 'تعذر جلب قائمة المدرّبين والخبراء.' });
  }
});

router.get('/availability/mine', requireAuth, async (req: AuthRequest, res) => {
  try {
    const slots = await db
      .select()
      .from(availability)
      .where(eq(availability.providerUserId, req.authUser!.id))
      .orderBy(asc(availability.slotDate), asc(availability.startTime));
    res.json({ slots });
  } catch (error) {
    console.error('My availability error:', error);
    res.status(500).json({ error: 'تعذر جلب أوقات التفرغ.' });
  }
});

router.post(
  '/availability',
  requireAuth,
  requireRole('TEACHER', 'MENTOR', 'EXPERT', 'ADMIN'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        dayOfWeek: z.string().min(2),
        slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة التاريخ YYYY-MM-DD مطلوبة'),
        startTime: z.string().regex(/^\d{2}:\d{2}$/, 'صيغة الوقت HH:mm مطلوبة'),
        endTime: z.string().regex(/^\d{2}:\d{2}$/, 'صيغة الوقت HH:mm مطلوبة'),
        serviceType: z
          .enum(['PRIVATE_LESSON', 'MENTORSHIP', 'CONSULTATION'])
          .default('MENTORSHIP'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message || 'بيانات الموعد غير صالحة.',
        });
      }

      const d = parsed.data;
      const slotError = validateAvailabilitySlot(d.slotDate, d.startTime, d.endTime);
      if (slotError) {
        return res.status(400).json({ error: slotError });
      }
      const [created] = await db
        .insert(availability)
        .values({
          providerUserId: req.authUser!.id,
          dayOfWeek: d.dayOfWeek,
          slotDate: d.slotDate,
          startTime: d.startTime,
          endTime: d.endTime,
          serviceType: d.serviceType,
          isBooked: false,
        })
        .returning();

      res.status(201).json({ slot: created });
    } catch (error: unknown) {
      if (
        error instanceof Error &&
        error.message.includes('availability_provider_slot_uq')
      ) {
        return res
          .status(409)
          .json({ error: 'هذا الموعد مضاف مسبقاً في جدول تفرغك.' });
      }
      console.error('Create availability error:', error);
      res.status(500).json({ error: 'تعذر إضافة وقت التفرغ.' });
    }
  }
);

router.get('/bookings', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.authUser!.id;
    const rows = await db
      .select()
      .from(bookings)
      .where(
        or(eq(bookings.studentUserId, uid), eq(bookings.providerUserId, uid))
      )
      .orderBy(desc(bookings.createdAt));

    const enriched = await Promise.all(
      rows.map(async (b) => {
        const [[student], [provider], [sess], pay] = await Promise.all([
          db
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(eq(users.id, b.studentUserId))
            .limit(1),
          db
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(eq(users.id, b.providerUserId))
            .limit(1),
          db
            .select()
            .from(sessions)
            .where(eq(sessions.bookingId, b.id))
            .limit(1),
          findPaymentByEntityTx(db, 'BOOKING', b.id),
        ]);
        const [activeDispute] = pay
          ? await db
              .select()
              .from(disputes)
              .where(eq(disputes.paymentId, pay.id))
              .orderBy(desc(disputes.id))
              .limit(1)
          : [null];
        return {
          ...b,
          studentName: student?.fullName || 'طالب',
          providerName: provider?.fullName || 'مقدّم خدمة',
          session: sess || null,
          payment: pay || null,
          activeDispute: activeDispute || null,
        };
      })
    );

    res.json({ bookings: enriched });
  } catch (error) {
    console.error('List bookings error:', error);
    res.status(500).json({ error: 'تعذر جلب الحجوزات.' });
  }
});

router.post('/bookings', requireAuth, async (req: AuthRequest, res) => {
  let requiredBookingPrice = 0;
  try {
    const schema = z.object({
      availabilityId: z.number().int().positive(),
      topic: z.string().min(4, 'موضوع الجلسة مطلوب'),
      notes: z.string().max(1000).optional(),
      idempotencyKey: z.string().trim().min(4).max(120).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'بيانات الحجز غير مكتملة.',
      });
    }

    const { availabilityId, topic, notes, idempotencyKey } = parsed.data;

    const bookingResult = await db.transaction(async (tx) => {
      if (idempotencyKey) {
        const [existingPay] = await tx
          .select()
          .from(payments)
          .where(eq(payments.idempotencyKey, idempotencyKey))
          .limit(1);
        if (existingPay) {
          if (existingPay.payerUserId !== req.authUser!.id) {
            throw new Error('IDEMPOTENCY_KEY_CONFLICT');
          }
          const [existingBooking] = await tx
            .select()
            .from(bookings)
            .where(eq(bookings.id, existingPay.entityId))
            .limit(1);
          const [existingSess] = existingBooking
            ? await tx
                .select()
                .from(sessions)
                .where(eq(sessions.bookingId, existingBooking.id))
                .limit(1)
            : [null];
          if (existingBooking) {
            return {
              booking: existingBooking,
              session: existingSess || null,
              payment: existingPay,
              idempotentReplay: true,
            };
          }
        }
      }

      // Atomic slot lock to prevent double booking
      const claimedSlots = await tx
        .update(availability)
        .set({ isBooked: true })
        .where(
          and(eq(availability.id, availabilityId), eq(availability.isBooked, false))
        )
        .returning();

      if (claimedSlots.length === 0) {
        throw new Error('SLOT_UNAVAILABLE');
      }
      const slot = claimedSlots[0];
      if (slot.providerUserId === req.authUser!.id) {
        throw new Error('CANNOT_BOOK_SELF');
      }

      const [providerUser] = await tx
        .select({ accountStatus: users.accountStatus })
        .from(users)
        .where(eq(users.id, slot.providerUserId))
        .limit(1);
      if (!providerUser || providerUser.accountStatus !== 'ACTIVE') {
        throw new Error('SLOT_UNAVAILABLE');
      }

      const [pp] = await tx
        .select()
        .from(providerProfiles)
        .where(eq(providerProfiles.userId, slot.providerUserId))
        .limit(1);

      const priceNum = pp ? Number(pp.hourlyRate) : 30;
      requiredBookingPrice = priceNum;

      const [newBooking] = await tx
        .insert(bookings)
        .values({
          studentUserId: req.authUser!.id,
          providerUserId: slot.providerUserId,
          availabilityId: slot.id,
          serviceType: slot.serviceType,
          topic: topic.trim(),
          notes: notes?.trim() || null,
          scheduledStart: `${slot.slotDate} ${slot.startTime}`,
          scheduledEnd: `${slot.slotDate} ${slot.endTime}`,
          price: priceNum.toFixed(2),
          currency: 'EGP',
          status: 'PENDING',
          isDemo: false,
        })
        .returning();

      const [sess] = await tx
        .insert(sessions)
        .values({
          bookingId: newBooking.id,
          meetingLink: `https://meet.jusoor.example/room-${newBooking.id}`,
          status: 'SCHEDULED',
        })
        .returning();

      const purchase = await executeServicePurchaseTx(tx, {
        buyerUserId: req.authUser!.id,
        providerUserId: slot.providerUserId,
        serviceType: 'BOOKING',
        entityType: 'BOOKING',
        entityId: newBooking.id,
        serviceTitle: `حجز جلسة (${slot.serviceType}): ${topic.trim()}`,
        amount: priceNum,
        idempotencyKey: idempotencyKey || null,
        metadata: {
          availabilityId: slot.id,
          scheduledStart: `${slot.slotDate} ${slot.startTime}`,
        },
      });

      await tx.insert(notifications).values({
        userId: slot.providerUserId,
        type: 'BOOKING',
        title: 'طلب حجز جلسة جديد',
        body: `حجز ${req.authUser!.fullName} جلسة (${slot.serviceType}) بتاريخ ${slot.slotDate} الساعة ${slot.startTime}.`,
        linkUrl: `/providers?focus=bookings&bookingId=${newBooking.id}`,
        relatedEntityType: 'BOOKING',
        relatedEntityId: newBooking.id,
        senderUserId: req.authUser!.id,
        bookingId: newBooking.id,
      });

      return {
        booking: newBooking,
        session: sess,
        payment: purchase.payment,
        idempotentReplay: purchase.idempotentReplay,
      };
    });

    res.status(bookingResult.idempotentReplay ? 200 : 201).json(bookingResult);
  } catch (error: unknown) {
    if (error instanceof Error) {
      if (error.message === 'SLOT_UNAVAILABLE') {
        return res.status(409).json({
          error: 'عذراً، هذا الموعد غير متاح أو تم حجزه للتو.',
          code: 'SLOT_UNAVAILABLE',
        });
      }
      if (error.message === 'CANNOT_BOOK_SELF' || error.message === 'CANNOT_PURCHASE_SELF') {
        return res.status(400).json({
          error: 'لا يمكنك حجز موعد مع نفسك.',
          code: 'CANNOT_PURCHASE_SELF',
        });
      }
      if (error.message === 'INSUFFICIENT_WALLET_BALANCE') {
        const payload = await buildInsufficientBalanceErrorPayload(
          req.authUser!.id,
          requiredBookingPrice,
          'الرصيد المتاح في محفظتك الافتراضية غير كافٍ لإتمام هذا الحجز.'
        );
        return res.status(400).json(payload);
      }
      if (error.message === 'BUYER_WALLET_FROZEN') {
        return res.status(403).json({
          error: 'محفظتك الافتراضية مجمّدة حالياً.',
          code: 'BUYER_WALLET_FROZEN',
        });
      }
      if (error.message === 'IDEMPOTENCY_KEY_CONFLICT') {
        return res.status(409).json({
          error: 'مفتاح منع التكرار مستخدم لعملية أخرى.',
          code: 'IDEMPOTENCY_KEY_CONFLICT',
        });
      }
    }
    console.error('Create booking error:', error);
    res.status(500).json({ error: 'تعذر إتمام الحجز.' });
  }
});

router.patch('/bookings/:id/status', requireAuth, async (req: AuthRequest, res) => {
  try {
    const bookingId = Number(req.params.id);
    const schema = z.object({
      status: z.enum(['CONFIRMED', 'COMPLETED', 'CANCELLED', 'RESCHEDULED']),
      cancellationReason: z.string().max(300).optional(),
      newAvailabilityId: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'بيانات التحديث غير صالحة.' });
    }

    const [bookingRow] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1);
    if (!bookingRow) {
      return res.status(404).json({ error: 'الحجز غير موجود.' });
    }

    const uid = req.authUser!.id;
    const isAdmin = req.authUser!.roles.includes('ADMIN');
    const isStudent = bookingRow.studentUserId === uid;
    const isProvider = bookingRow.providerUserId === uid;
    const isParticipant = isStudent || isProvider || isAdmin;

    if (!isParticipant) {
      return res.status(403).json({ error: 'غير مصرح بإدارة هذا الحجز.' });
    }

    if (
      parsed.data.status === 'CONFIRMED' &&
      !isProvider &&
      !isAdmin
    ) {
      return res
        .status(403)
        .json({ error: 'فقط مقدّم الخدمة يمكنه تأكيد الحجز.' });
    }

    const result = await db.transaction(async (tx) => {
      const now = new Date();

      if (parsed.data.status === 'CANCELLED') {
        if (bookingRow.status === 'CANCELLED') {
          throw new Error('ALREADY_CANCELLED');
        }
        const refundCheck = canRefundBeforeExecution({
          serviceType: 'BOOKING',
          serviceStatus: bookingRow.status,
          sessionStartTime: bookingRow.scheduledStart,
          now,
        });
        if (!refundCheck.allowed && refundCheck.requiresDispute && !isAdmin) {
          throw new Error(`REQUIRES_DISPUTE:${refundCheck.reason}`);
        }
        if (!refundCheck.allowed && !isAdmin) {
          throw new Error(`RULE:${refundCheck.reason}`);
        }

        if (bookingRow.availabilityId) {
          await tx
            .update(availability)
            .set({ isBooked: false })
            .where(eq(availability.id, bookingRow.availabilityId));
        }

        const [row] = await tx
          .update(bookings)
          .set({
            status: 'CANCELLED',
            cancellationReason: parsed.data.cancellationReason || null,
            updatedAt: now,
          })
          .where(eq(bookings.id, bookingId))
          .returning();

        await tx
          .update(sessions)
          .set({ status: 'CANCELLED' })
          .where(eq(sessions.bookingId, bookingId));

        const refundRes = await refundPurchaseTx(tx, {
          entityType: 'BOOKING',
          entityId: bookingId,
          actorUserId: uid,
          reason:
            parsed.data.cancellationReason || 'استرداد كامل لإلغاء الحجز قبل موعد الجلسة',
          now,
        });

        const recipientId = isStudent ? bookingRow.providerUserId : bookingRow.studentUserId;
        if (recipientId && recipientId !== uid) {
          await tx.insert(notifications).values({
            userId: recipientId,
            type: 'APPOINTMENT_CANCELLED',
            title: 'تم إلغاء حجز الجلسة',
            body: `تغيرت حالة جلسة "${row.topic}" (${row.scheduledStart}) إلى ملغى.`,
            linkUrl: `/providers?focus=bookings&bookingId=${bookingId}`,
            relatedEntityType: 'BOOKING',
            relatedEntityId: bookingId,
            senderUserId: uid,
            bookingId,
          });
        }

        return {
          booking: row,
          payment: refundRes.payment,
          refunded: refundRes.refunded,
        };
      }

      if (parsed.data.status === 'COMPLETED') {
        if (bookingRow.status === 'CANCELLED') {
          throw new Error('RULE:لا يمكن إنهاء حجز ملغى.');
        }

        // Provider alone cannot unilaterally release escrow; marks delivered & starts 7-day window
        if (isProvider && !isStudent && !isAdmin) {
          const nextStatus =
            bookingRow.status === 'PENDING' ? 'CONFIRMED' : bookingRow.status;
          const [row] = await tx
            .update(bookings)
            .set({
              status: nextStatus,
              providerMarkedDelivered: true,
              deliveredAt: bookingRow.deliveredAt ?? now,
              updatedAt: now,
            })
            .where(eq(bookings.id, bookingId))
            .returning();

          const pay = await markServiceDeliveryTx(tx, {
            entityType: 'BOOKING',
            entityId: bookingId,
            now,
          });

          await tx.insert(notifications).values({
            userId: bookingRow.studentUserId,
            type: 'BOOKING',
            title: 'يرجى تأكيد إتمام الجلسة المحجوزة',
            body: `أفاد مقدّم الخدمة بإتمام جلسة "${row.topic}". يمكنك تأكيد الإتمام الآن لتحرير مستحقاته أو سيتم التحرير تلقائياً بعد 7 أيام ما لم يُفتح نزاع.`,
            linkUrl: `/providers?focus=bookings&bookingId=${bookingId}`,
            relatedEntityType: 'BOOKING',
            relatedEntityId: bookingId,
            senderUserId: uid,
            bookingId,
          });

          return {
            booking: row,
            payment: pay,
            deliveryMarked: true,
            requiresStudentConfirmation: true,
          };
        }

        // Student or Admin confirmation releases held earnings immediately
        const [row] = await tx
          .update(bookings)
          .set({
            status: 'COMPLETED',
            providerMarkedDelivered: true,
            deliveredAt: bookingRow.deliveredAt ?? now,
            completedAt: bookingRow.completedAt ?? now,
            updatedAt: now,
          })
          .where(eq(bookings.id, bookingId))
          .returning();

        await tx
          .update(sessions)
          .set({ status: 'COMPLETED', endedAt: now })
          .where(eq(sessions.bookingId, bookingId));

        const rel = await releasePaymentEarningsTx(tx, {
          entityType: 'BOOKING',
          entityId: bookingId,
          actorUserId: uid,
          reason: isAdmin
            ? 'اعتماد إداري لإتمام الجلسة وتحرير الأرباح'
            : 'تأكيد الطالب إتمام الجلسة المحجوزة',
          now,
        });

        const recipientId = isStudent ? bookingRow.providerUserId : bookingRow.studentUserId;
        if (recipientId && recipientId !== uid) {
          await tx.insert(notifications).values({
            userId: recipientId,
            type: 'BOOKING',
            title: 'اكتملت الجلسة المحجوزة وتم تأكيدها',
            body: `تم تأكيد إتمام جلسة "${row.topic}" (${row.scheduledStart}).`,
            linkUrl: `/providers?focus=bookings&bookingId=${bookingId}`,
            relatedEntityType: 'BOOKING',
            relatedEntityId: bookingId,
            senderUserId: uid,
            bookingId,
          });
        }

        return {
          booking: row,
          payment: rel.payment,
          earningsReleased: rel.released,
        };
      }

      let schedulePatch: Partial<typeof bookings.$inferInsert> = {};
      if (
        parsed.data.status === 'RESCHEDULED' &&
        parsed.data.newAvailabilityId
      ) {
        const claimed = await tx
          .update(availability)
          .set({ isBooked: true })
          .where(
            and(
              eq(availability.id, parsed.data.newAvailabilityId),
              eq(availability.isBooked, false),
              eq(availability.providerUserId, bookingRow.providerUserId)
            )
          )
          .returning();
        if (claimed.length === 0) {
          throw new Error('NEW_SLOT_UNAVAILABLE');
        }
        if (bookingRow.availabilityId) {
          await tx
            .update(availability)
            .set({ isBooked: false })
            .where(eq(availability.id, bookingRow.availabilityId));
        }
        schedulePatch = {
          availabilityId: claimed[0].id,
          scheduledStart: `${claimed[0].slotDate} ${claimed[0].startTime}`,
          scheduledEnd: `${claimed[0].slotDate} ${claimed[0].endTime}`,
        };
      }

      const [row] = await tx
        .update(bookings)
        .set({
          status: parsed.data.status,
          cancellationReason: parsed.data.cancellationReason || null,
          ...schedulePatch,
          updatedAt: now,
        })
        .where(eq(bookings.id, bookingId))
        .returning();

      const nextSessionStatus = mapBookingStatusToSessionStatus(parsed.data.status);
      await tx
        .update(sessions)
        .set({ status: nextSessionStatus })
        .where(eq(sessions.bookingId, bookingId));

      const recipientId = isStudent ? bookingRow.providerUserId : bookingRow.studentUserId;
      if (recipientId && recipientId !== uid) {
        const statusTypeMap: Record<string, string> = {
          CONFIRMED: 'APPOINTMENT_CONFIRMED',
          RESCHEDULED: 'BOOKING',
        };
        const statusTitleMap: Record<string, string> = {
          CONFIRMED: 'تم تأكيد حجز الجلسة',
          RESCHEDULED: 'تم إعادة جدولة الحجز',
        };
        await tx.insert(notifications).values({
          userId: recipientId,
          type: statusTypeMap[parsed.data.status] || 'BOOKING',
          title: statusTitleMap[parsed.data.status] || 'تحديث حالة الحجز',
          body: `تغيرت حالة جلسة "${row.topic}" (${row.scheduledStart}).`,
          linkUrl: `/providers?focus=bookings&bookingId=${bookingId}`,
          relatedEntityType: 'BOOKING',
          relatedEntityId: bookingId,
          senderUserId: uid,
          bookingId,
        });
      }

      return { booking: row };
    });

    res.json(result);
  } catch (error: unknown) {
    if (error instanceof Error) {
      if (error.message === 'NEW_SLOT_UNAVAILABLE') {
        return res.status(409).json({ error: 'الموعد الجديد المختار غير متاح.' });
      }
      if (error.message === 'ALREADY_CANCELLED' || error.message === 'ALREADY_REFUNDED') {
        return res.status(409).json({ error: 'تم إلغاء هذا الحجز واسترداده مسبقاً.' });
      }
      if (error.message === 'DISPUTE_BLOCKS_RELEASE') {
        return res.status(409).json({
          error: 'يوجد نزاع مفتوح يمنع تحرير الأرباح حتى تحسمه الإدارة.',
        });
      }
      if (error.message === 'DISPUTE_BLOCKS_DIRECT_REFUND') {
        return res.status(409).json({
          error: 'هذا الحجز قيد نزاع مجمّد ولا يمكن استرداده مباشرة؛ يتم الحسم عبر الإدارة.',
          requiresDispute: true,
        });
      }
      if (error.message === 'CANNOT_REFUND_RELEASED_PAYMENT') {
        return res.status(409).json({
          error: 'تم تحرير مستحقات هذا الحجز بالفعل ولا يمكن الاسترداد المباشر.',
          requiresDispute: true,
        });
      }
      if (error.message.startsWith('REQUIRES_DISPUTE:')) {
        return res.status(400).json({
          error: error.message.slice('REQUIRES_DISPUTE:'.length),
          requiresDispute: true,
        });
      }
      if (error.message.startsWith('RULE:')) {
        return res.status(400).json({ error: error.message.slice(5) });
      }
    }
    console.error('Update booking status error:', error);
    res.status(500).json({ error: 'تعذر تحديث حالة الحجز.' });
  }
});

router.post('/bookings/:id/conversation', requireAuth, async (req: AuthRequest, res) => {
  try {
    const bookingId = Number(req.params.id);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({ error: 'معرف الحجز غير صالح.' });
    }

    const [bookingRow] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1);

    if (!bookingRow) {
      return res.status(404).json({ error: 'الحجز غير موجود.' });
    }

    const callerId = req.authUser!.id;
    const isAdmin = req.authUser!.roles.includes('ADMIN');
    if (
      callerId !== bookingRow.studentUserId &&
      callerId !== bookingRow.providerUserId &&
      !isAdmin
    ) {
      return res.status(403).json({
        error: 'غير مصرح لك بفتح محادثة لهذا الحجز.',
      });
    }

    const existingConvs = await db
      .select()
      .from(conversations)
      .where(eq(conversations.bookingId, bookingId))
      .orderBy(desc(conversations.updatedAt), desc(conversations.id));

    if (existingConvs.length > 0) {
      const memberRows = await db
        .select({
          conversationId: conversationMembers.conversationId,
          userId: conversationMembers.userId,
        })
        .from(conversationMembers)
        .where(
          inArray(
            conversationMembers.conversationId,
            existingConvs.map((c) => c.id)
          )
        );
      for (const candidate of existingConvs) {
        const ids = memberRows
          .filter((m) => m.conversationId === candidate.id)
          .map((m) => m.userId);
        if (
          ids.includes(bookingRow.studentUserId) &&
          ids.includes(bookingRow.providerUserId)
        ) {
          return res.json({ conversation: candidate, reused: true });
        }
      }
    }

    const created = await db.transaction(async (tx) => {
      const [conv] = await tx
        .insert(conversations)
        .values({
          subject: `جلسة: ${bookingRow.topic}`,
          bookingId,
        })
        .returning();

      const now = new Date();
      await tx.insert(conversationMembers).values([
        {
          conversationId: conv.id,
          userId: bookingRow.studentUserId,
          lastReadAt: callerId === bookingRow.studentUserId ? now : null,
        },
        {
          conversationId: conv.id,
          userId: bookingRow.providerUserId,
          lastReadAt: callerId === bookingRow.providerUserId ? now : null,
        },
      ]);

      return conv;
    });

    res.status(201).json({ conversation: created, reused: false });
  } catch (error) {
    console.error('Open booking conversation error:', error);
    res.status(500).json({ error: 'تعذر فتح محادثة الحجز.' });
  }
});

export default router;
