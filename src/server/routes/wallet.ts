import { Router } from 'express';
import { z } from 'zod';
import { desc, eq, inArray, or } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  disputes,
  payments,
  users,
  walletLedgerEntries,
  walletTransactions,
} from '../../db/schema.ts';
import { requireAuth, type AuthRequest } from '../auth.ts';
import {
  getUserWalletSummaryAndLedger,
  openDispute,
} from '../services/walletService.ts';
import {
  VIRTUAL_WALLET_BADGE_AR,
  VIRTUAL_WALLET_CURRENCY,
  VIRTUAL_WALLET_DISCLAIMER_AR,
  VIRTUAL_WALLET_SHORT_DISCLAIMER_AR,
} from '../../lib/walletDomain.ts';

const router = Router();

router.get('/wallet', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const data = await getUserWalletSummaryAndLedger(userId);
    res.json({
      ...data,
      currency: VIRTUAL_WALLET_CURRENCY,
      disclaimer: VIRTUAL_WALLET_DISCLAIMER_AR,
      shortDisclaimer: VIRTUAL_WALLET_SHORT_DISCLAIMER_AR,
      virtualBadge: VIRTUAL_WALLET_BADGE_AR,
    });
  } catch (error) {
    console.error('Wallet fetch error:', error);
    res.status(500).json({ error: 'تعذر تحميل بيانات المحفظة الافتراضية.' });
  }
});

router.get('/wallet/transactions/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const txId = Number(req.params.id);
    if (!Number.isInteger(txId) || txId <= 0) {
      return res.status(400).json({ error: 'معرّف المعاملة غير صالح.' });
    }
    const [txRow] = await db
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.id, txId))
      .limit(1);
    if (!txRow) {
      return res.status(404).json({ error: 'المعاملة غير موجودة.' });
    }
    const isAdmin = req.authUser!.roles.includes('ADMIN');
    if (
      !isAdmin &&
      txRow.userId !== req.authUser!.id &&
      txRow.counterpartyUserId !== req.authUser!.id
    ) {
      return res.status(403).json({ error: 'غير مصرح بعرض تفاصيل هذه المعاملة.' });
    }

    const entries = await db
      .select()
      .from(walletLedgerEntries)
      .where(eq(walletLedgerEntries.transactionId, txRow.id));

    const [paymentRow] = txRow.paymentId
      ? await db.select().from(payments).where(eq(payments.id, txRow.paymentId)).limit(1)
      : [null];

    res.json({
      transaction: { ...txRow, entries },
      payment: paymentRow ?? null,
      disclaimer: VIRTUAL_WALLET_DISCLAIMER_AR,
    });
  } catch (error) {
    console.error('Wallet transaction detail error:', error);
    res.status(500).json({ error: 'تعذر جلب تفاصيل المعاملة.' });
  }
});

router.get('/disputes/mine', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.authUser!.id;
    const rows = await db
      .select()
      .from(disputes)
      .where(or(eq(disputes.openedByUserId, uid), eq(disputes.againstUserId, uid)))
      .orderBy(desc(disputes.createdAt), desc(disputes.id));

    const userIds = Array.from(
      new Set(rows.flatMap((d) => [d.openedByUserId, d.againstUserId]))
    );
    const paymentIds = Array.from(new Set(rows.map((d) => d.paymentId)));

    const [userRows, payRows] = await Promise.all([
      userIds.length
        ? db
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(inArray(users.id, userIds))
        : [],
      paymentIds.length
        ? db
            .select({
              id: payments.id,
              paymentReference: payments.paymentReference,
              serviceTitle: payments.serviceTitle,
              amount: payments.amount,
              netAmount: payments.netAmount,
              status: payments.status,
            })
            .from(payments)
            .where(inArray(payments.id, paymentIds))
        : [],
    ]);

    const nameMap = new Map(userRows.map((u) => [u.id, u.fullName]));
    const payMap = new Map(payRows.map((p) => [p.id, p]));

    res.json({
      disputes: rows.map((d) => ({
        ...d,
        openedByName: nameMap.get(d.openedByUserId) || null,
        againstName: nameMap.get(d.againstUserId) || null,
        payment: payMap.get(d.paymentId) || null,
      })),
    });
  } catch (error) {
    console.error('Disputes mine error:', error);
    res.status(500).json({ error: 'تعذر جلب قائمة النزاعات.' });
  }
});

router.post('/disputes', requireAuth, async (req: AuthRequest, res) => {
  try {
    const schema = z
      .object({
        paymentId: z.number().int().positive().optional(),
        serviceType: z
          .enum(['COURSE_ENROLLMENT', 'TASK_OFFER', 'BOOKING', 'SESSION_ENROLLMENT'])
          .optional(),
        entityId: z.number().int().positive().optional(),
        reason: z.string().min(4, 'يرجى كتابة سبب واضح للنزاع (4 أحرف على الأقل)').max(200),
        details: z.string().min(8, 'يرجى توضيح تفاصيل النزاع (8 أحرف على الأقل)').max(3000),
      })
      .refine((v) => Boolean(v.paymentId || (v.serviceType && v.entityId)), {
        message: 'يجب تحديد المعاملة أو الخدمة محل النزاع.',
      });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'بيانات فتح النزاع غير مكتملة.',
      });
    }

    const dispute = await openDispute({
      openerUserId: req.authUser!.id,
      isAdmin: req.authUser!.roles.includes('ADMIN'),
      paymentId: parsed.data.paymentId,
      serviceType: parsed.data.serviceType,
      entityId: parsed.data.entityId,
      reason: parsed.data.reason,
      details: parsed.data.details,
    });

    res.status(201).json({
      dispute,
      message: 'تم فتح النزاع وتجميد الأرباح المعلّقة لحين المراجعة الإدارية.',
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'PAYMENT_NOT_FOUND') {
      return res.status(404).json({ error: 'المعاملة المالية المرتبطة غير موجودة.' });
    }
    if (code === 'FORBIDDEN_DISPUTE') {
      return res.status(403).json({ error: 'غير مصرح لك بفتح نزاع على هذه المعاملة.' });
    }
    if (code === 'PAYMENT_NOT_DISPUTABLE') {
      return res.status(400).json({
        error: 'لا يمكن فتح نزاع على معاملة محرّرة بالفعل أو مستردة أو غير نشطة.',
      });
    }
    if (code === 'DISPUTE_ALREADY_OPEN') {
      return res.status(409).json({ error: 'يوجد نزاع مفتوح بالفعل على هذه المعاملة.' });
    }
    console.error('Open dispute error:', error);
    res.status(500).json({ error: 'تعذر فتح النزاع المالي.' });
  }
});

export default router;
