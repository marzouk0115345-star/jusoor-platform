import crypto from 'node:crypto';
import { and, desc, eq, inArray, lte, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  bookings,
  disputes,
  earnings,
  educationalTasks,
  enrollments,
  financialAuditLogs,
  notifications,
  payments,
  platformSettings,
  roles,
  sessionEnrollments,
  taskOffers,
  taskStatusHistory,
  userRoles,
  users,
  walletLedgerEntries,
  wallets,
  walletTransactions,
  welcomeCreditGrants,
} from '../../db/schema.ts';
import {
  calculateVirtualPurchaseSplit,
  canApplyBalanceChange,
  computeReleaseEligibleAt,
  DEFAULT_COMMISSION_RATE_PERCENT,
  DEFAULT_ESCROW_HOLD_DAYS,
  DEFAULT_WELCOME_BONUS_AMOUNT,
  formatFixedUnits,
  fromMinorUnits,
  isEligibleForWelcomeCredit,
  toMinorUnits,
  verifyLedgerEntriesBalanced,
  VIRTUAL_WALLET_CURRENCY,
  type LedgerAccountCode,
  type LedgerEntrySide,
} from '../../lib/walletDomain.ts';
import { classifyRecordOrigin } from '../../lib/domain.ts';

type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface WalletFinancialConfig {
  commissionRatePercent: number;
  welcomeBonusAmount: number;
  welcomeBonusEnabled: boolean;
  escrowReleaseDays: number;
}

export interface LedgerEntryInput {
  userId?: number | null;
  walletId?: number | null;
  accountCode: LedgerAccountCode;
  entrySide: LedgerEntrySide;
  amountUnits: number;
  balanceBeforeUnits?: number | null;
  balanceAfterUnits?: number | null;
  description: string;
}

function generateTxRef(prefix: string): string {
  const rnd = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${Date.now()}-${rnd}`;
}

export async function getWalletFinancialConfig(
  exec: DbExecutor = db
): Promise<WalletFinancialConfig> {
  const rows = await exec
    .select()
    .from(platformSettings)
    .where(
      inArray(platformSettings.key, [
        'commission_rate_percent',
        'welcome_bonus_amount',
        'welcome_bonus_enabled',
        'escrow_release_days',
      ])
    );

  const map = new Map(rows.map((r) => [r.key, r.value]));
  const rawComm = Number(map.get('commission_rate_percent'));
  const rawWelcome = Number(map.get('welcome_bonus_amount'));
  const rawDays = Number(map.get('escrow_release_days'));
  const rawEnabled = map.get('welcome_bonus_enabled');

  return {
    commissionRatePercent:
      Number.isFinite(rawComm) && rawComm >= 0 && rawComm <= 100
        ? rawComm
        : DEFAULT_COMMISSION_RATE_PERCENT,
    welcomeBonusAmount:
      Number.isFinite(rawWelcome) && rawWelcome >= 0
        ? rawWelcome
        : DEFAULT_WELCOME_BONUS_AMOUNT,
    welcomeBonusEnabled: rawEnabled !== 'false',
    escrowReleaseDays:
      Number.isFinite(rawDays) && rawDays >= 1
        ? Math.floor(rawDays)
        : DEFAULT_ESCROW_HOLD_DAYS,
  };
}

/**
 * Ensures a wallet row exists for userId and acquires a row-level FOR UPDATE lock.
 * Must always be called inside a transaction when mutating balances.
 */
export async function ensureAndLockWalletTx(
  tx: DbExecutor,
  userId: number
): Promise<typeof wallets.$inferSelect> {
  await tx
    .insert(wallets)
    .values({
      userId,
      currency: VIRTUAL_WALLET_CURRENCY,
    })
    .onConflictDoNothing({ target: wallets.userId });

  const res = await tx.execute(
    sql`SELECT * FROM wallets WHERE user_id = ${userId} FOR UPDATE`
  );
  const row = res.rows[0] as Record<string, unknown> | undefined;
  if (!row) {
    throw new Error(`WALLET_LOCK_FAILED:${userId}`);
  }
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    availableBalance: String(row.available_balance ?? '0.00'),
    heldEarningsBalance: String(row.held_earnings_balance ?? '0.00'),
    frozenEarningsBalance: String(row.frozen_earnings_balance ?? '0.00'),
    releasedEarningsTotal: String(row.released_earnings_total ?? '0.00'),
    totalWelcomeCredits: String(row.total_welcome_credits ?? '0.00'),
    totalSpent: String(row.total_spent ?? '0.00'),
    totalRefunded: String(row.total_refunded ?? '0.00'),
    currency: String(row.currency ?? VIRTUAL_WALLET_CURRENCY),
    isFrozen: Boolean(row.is_frozen),
    createdAt: new Date(String(row.created_at)),
    updatedAt: new Date(String(row.updated_at)),
  };
}

/**
 * Locks two user wallets in deterministic ascending userId order to eliminate deadlocks.
 */
async function lockWalletPairTx(
  tx: DbExecutor,
  userA: number,
  userB: number
): Promise<{
  walletA: typeof wallets.$inferSelect;
  walletB: typeof wallets.$inferSelect;
}> {
  if (userA === userB) {
    const w = await ensureAndLockWalletTx(tx, userA);
    return { walletA: w, walletB: w };
  }
  const firstId = Math.min(userA, userB);
  const secondId = Math.max(userA, userB);
  const first = await ensureAndLockWalletTx(tx, firstId);
  const second = await ensureAndLockWalletTx(tx, secondId);
  return firstId === userA
    ? { walletA: first, walletB: second }
    : { walletA: second, walletB: first };
}

async function postLedgerTransactionTx(
  tx: DbExecutor,
  params: {
    reference?: string;
    idempotencyKey?: string | null;
    transactionType: string;
    serviceType?: string | null;
    entityType?: string | null;
    entityId?: number | null;
    userId?: number | null;
    counterpartyUserId?: number | null;
    paymentId?: number | null;
    grossUnits: number;
    commissionRate?: number;
    commissionUnits?: number;
    netUnits?: number;
    reversedTransactionId?: number | null;
    reason: string;
    actorUserId?: number | null;
    metadata?: Record<string, unknown>;
    entries: LedgerEntryInput[];
  }
): Promise<typeof walletTransactions.$inferSelect> {
  const formattedEntries = params.entries.map((e) => ({
    entrySide: e.entrySide,
    amount: formatFixedUnits(e.amountUnits),
  }));
  if (!verifyLedgerEntriesBalanced(formattedEntries)) {
    throw new Error('UNBALANCED_LEDGER_TRANSACTION');
  }

  const [txRow] = await tx
    .insert(walletTransactions)
    .values({
      reference: params.reference || generateTxRef('WTX'),
      idempotencyKey: params.idempotencyKey ?? null,
      transactionType: params.transactionType,
      serviceType: params.serviceType ?? null,
      entityType: params.entityType ?? null,
      entityId: params.entityId ?? null,
      userId: params.userId ?? null,
      counterpartyUserId: params.counterpartyUserId ?? null,
      paymentId: params.paymentId ?? null,
      grossAmount: formatFixedUnits(params.grossUnits),
      commissionRate: Number(params.commissionRate ?? 0).toFixed(2),
      commissionAmount: formatFixedUnits(params.commissionUnits ?? 0),
      netAmount: formatFixedUnits(params.netUnits ?? params.grossUnits),
      currency: VIRTUAL_WALLET_CURRENCY,
      status: 'POSTED',
      reversedTransactionId: params.reversedTransactionId ?? null,
      reason: params.reason,
      actorUserId: params.actorUserId ?? null,
      isVirtual: true,
      metadataJson: params.metadata ?? {},
    })
    .returning();

  await tx.insert(walletLedgerEntries).values(
    params.entries.map((entry) => ({
      transactionId: txRow.id,
      userId: entry.userId ?? null,
      walletId: entry.walletId ?? null,
      accountCode: entry.accountCode,
      entrySide: entry.entrySide,
      amount: formatFixedUnits(entry.amountUnits),
      balanceBefore:
        entry.balanceBeforeUnits !== undefined && entry.balanceBeforeUnits !== null
          ? formatFixedUnits(entry.balanceBeforeUnits)
          : null,
      balanceAfter:
        entry.balanceAfterUnits !== undefined && entry.balanceAfterUnits !== null
          ? formatFixedUnits(entry.balanceAfterUnits)
          : null,
      description: entry.description,
    }))
  );

  return txRow;
}

/**
 * Grants the virtual welcome credit strictly once per eligible user inside a DB transaction.
 * Concurrency-safe via unique constraint on welcome_credit_grants(user_id) and FOR UPDATE lock.
 */
export async function grantWelcomeCreditTx(
  tx: DbExecutor,
  params: {
    userId: number;
    grantSource?: 'REGISTRATION' | 'ADMIN_BACKFILL';
    grantedByAdminId?: number | null;
    ignoreEnabledToggle?: boolean;
  }
): Promise<{
  granted: boolean;
  alreadyGranted: boolean;
  amount: number;
  reason: string;
  wallet: typeof wallets.$inferSelect;
}> {
  const wallet = await ensureAndLockWalletTx(tx, params.userId);

  const [existingGrant] = await tx
    .select()
    .from(welcomeCreditGrants)
    .where(eq(welcomeCreditGrants.userId, params.userId))
    .limit(1);

  if (existingGrant) {
    return {
      granted: false,
      alreadyGranted: true,
      amount: Number(existingGrant.amount),
      reason: 'تم منح الرصيد الترحيبي لهذا الحساب مسبقاً.',
      wallet,
    };
  }

  const [userRow] = await tx
    .select({
      id: users.id,
      accountStatus: users.accountStatus,
      fullName: users.fullName,
    })
    .from(users)
    .where(eq(users.id, params.userId))
    .limit(1);

  if (!userRow) {
    throw new Error('USER_NOT_FOUND');
  }

  const userRoleRows = await tx
    .select({ code: roles.code })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .where(eq(userRoles.userId, params.userId));

  const config = await getWalletFinancialConfig(tx);
  const eligibility = isEligibleForWelcomeCredit({
    accountStatus: userRow.accountStatus,
    roles: userRoleRows.map((r) => r.code),
    alreadyGranted: false,
    welcomeEnabled: params.ignoreEnabledToggle ? true : config.welcomeBonusEnabled,
  });

  if (!eligibility.eligible || config.welcomeBonusAmount <= 0) {
    return {
      granted: false,
      alreadyGranted: false,
      amount: 0,
      reason:
        config.welcomeBonusAmount <= 0
          ? 'قيمة الرصيد الترحيبي تساوي صفراً.'
          : eligibility.reason,
      wallet,
    };
  }

  const grantUnits = toMinorUnits(config.welcomeBonusAmount);
  const beforeUnits = toMinorUnits(wallet.availableBalance);
  const afterUnits = beforeUnits + grantUnits;
  const totalWelcomeUnits = toMinorUnits(wallet.totalWelcomeCredits) + grantUnits;

  const [updatedWallet] = await tx
    .update(wallets)
    .set({
      availableBalance: formatFixedUnits(afterUnits),
      totalWelcomeCredits: formatFixedUnits(totalWelcomeUnits),
      updatedAt: new Date(),
    })
    .where(eq(wallets.id, wallet.id))
    .returning();

  const grantRef = `WELCOME:${params.userId}`;
  const txRow = await postLedgerTransactionTx(tx, {
    reference: `WTX-WLC-${params.userId}-${Date.now()}`,
    idempotencyKey: grantRef,
    transactionType: 'WELCOME_CREDIT',
    serviceType: 'WELCOME_BONUS',
    entityType: 'USER_WELCOME_CREDIT',
    entityId: params.userId,
    userId: params.userId,
    grossUnits: grantUnits,
    commissionRate: 0,
    commissionUnits: 0,
    netUnits: grantUnits,
    reason:
      params.grantSource === 'ADMIN_BACKFILL'
        ? 'منحة الرصيد الترحيبي الافتراضي (اعتماد إداري للحسابات السابقة)'
        : 'الرصيد الترحيبي الافتراضي عند إنشاء الحساب في منصة جسور',
    actorUserId: params.grantedByAdminId ?? params.userId,
    metadata: {
      grantSource: params.grantSource || 'REGISTRATION',
      isVirtualSimulation: true,
    },
    entries: [
      {
        userId: null,
        walletId: null,
        accountCode: 'VIRTUAL_MINT_TREASURY',
        entrySide: 'DEBIT',
        amountUnits: grantUnits,
        description: `إصدار رصيد ترحيبي افتراضي للمستخدم #${params.userId}`,
      },
      {
        userId: params.userId,
        walletId: wallet.id,
        accountCode: 'USER_AVAILABLE',
        entrySide: 'CREDIT',
        amountUnits: grantUnits,
        balanceBeforeUnits: beforeUnits,
        balanceAfterUnits: afterUnits,
        description: `إيداع رصيد ترحيبي افتراضي (${formatFixedUnits(grantUnits)} ج.م افتراضي)`,
      },
    ],
  });

  await tx.insert(welcomeCreditGrants).values({
    userId: params.userId,
    grantReference: grantRef,
    amount: formatFixedUnits(grantUnits),
    transactionId: txRow.id,
    grantSource: params.grantSource || 'REGISTRATION',
    grantedByAdminId: params.grantedByAdminId ?? null,
  });

  await tx.insert(financialAuditLogs).values({
    actorUserId: params.grantedByAdminId ?? params.userId,
    action: 'WELCOME_CREDIT_GRANTED',
    targetType: 'USER',
    targetId: params.userId,
    summary: `منح رصيد ترحيبي افتراضي بقيمة ${formatFixedUnits(grantUnits)} ج.م للحساب ${userRow.fullName}`,
    detailsJson: {
      grantSource: params.grantSource || 'REGISTRATION',
      transactionId: txRow.id,
      amount: fromMinorUnits(grantUnits),
    },
  });

  await tx.insert(notifications).values({
    userId: params.userId,
    type: 'SYSTEM',
    title: 'تم تفعيل محفظتك الافتراضية ومنحك الرصيد الترحيبي',
    body: `تمت إضافة ${fromMinorUnits(grantUnits).toLocaleString('en-US')} ج.م افتراضي كرصيد تجريبي لاستخدامه في شراء الدورات وحجز الجلسات والمهام داخل المنصة.`,
    linkUrl: '/dashboard?section=wallet',
    relatedEntityType: 'WALLET',
    relatedEntityId: wallet.id,
  });

  return {
    granted: true,
    alreadyGranted: false,
    amount: fromMinorUnits(grantUnits),
    reason: 'تم منح الرصيد الترحيبي الافتراضي بنجاح.',
    wallet: updatedWallet,
  };
}

export async function ensureWalletForFirebaseNewUser(userId: number): Promise<void> {
  await db.transaction(async (tx) => {
    await grantWelcomeCreditTx(tx, {
      userId,
      grantSource: 'REGISTRATION',
    });
  });
}

export interface PurchaseExecutionParams {
  buyerUserId: number;
  providerUserId: number;
  serviceType: 'COURSE_ENROLLMENT' | 'TASK_OFFER' | 'BOOKING' | 'SESSION_ENROLLMENT';
  entityType: 'COURSE_ENROLLMENT' | 'TASK_OFFER' | 'BOOKING' | 'SESSION_ENROLLMENT';
  entityId: number;
  serviceTitle: string;
  amount: number | string;
  idempotencyKey?: string | null;
  deliveryConfirmedImmediately?: boolean;
  metadata?: Record<string, unknown>;
}

export async function executeServicePurchaseTx(
  tx: DbExecutor,
  params: PurchaseExecutionParams
): Promise<{
  idempotentReplay: boolean;
  payment: typeof payments.$inferSelect | null;
  earning: typeof earnings.$inferSelect | null;
  transaction: typeof walletTransactions.$inferSelect | null;
}> {
  if (params.buyerUserId === params.providerUserId) {
    throw new Error('CANNOT_PURCHASE_SELF');
  }

  if (params.idempotencyKey) {
    const [existingPayment] = await tx
      .select()
      .from(payments)
      .where(eq(payments.idempotencyKey, params.idempotencyKey))
      .limit(1);
    if (existingPayment) {
      if (existingPayment.payerUserId !== params.buyerUserId) {
        throw new Error('IDEMPOTENCY_KEY_CONFLICT');
      }
      const [existingEarning] = await tx
        .select()
        .from(earnings)
        .where(eq(earnings.paymentId, existingPayment.id))
        .limit(1);
      const [existingTx] = existingPayment.walletTransactionId
        ? await tx
            .select()
            .from(walletTransactions)
            .where(eq(walletTransactions.id, existingPayment.walletTransactionId))
            .limit(1)
        : [null];
      return {
        idempotentReplay: true,
        payment: existingPayment,
        earning: existingEarning ?? null,
        transaction: existingTx ?? null,
      };
    }
  }

  const grossUnitsCheck = toMinorUnits(params.amount);
  if (grossUnitsCheck <= 0) {
    return {
      idempotentReplay: false,
      payment: null,
      earning: null,
      transaction: null,
    };
  }

  const config = await getWalletFinancialConfig(tx);
  const split = calculateVirtualPurchaseSplit(
    params.amount,
    config.commissionRatePercent
  );

  const { walletA: buyerWallet, walletB: providerWallet } = await lockWalletPairTx(
    tx,
    params.buyerUserId,
    params.providerUserId
  );

  if (buyerWallet.isFrozen) {
    throw new Error('BUYER_WALLET_FROZEN');
  }

  const balanceCheck = canApplyBalanceChange(
    buyerWallet.availableBalance,
    -split.gross
  );
  if (!balanceCheck.allowed) {
    throw new Error('INSUFFICIENT_WALLET_BALANCE');
  }

  const buyerBeforeUnits = toMinorUnits(buyerWallet.availableBalance);
  const buyerAfterUnits = balanceCheck.nextBalanceUnits;
  const buyerSpentAfterUnits = toMinorUnits(buyerWallet.totalSpent) + split.grossUnits;

  const providerHeldBeforeUnits = toMinorUnits(providerWallet.heldEarningsBalance);
  const providerHeldAfterUnits = providerHeldBeforeUnits + split.netUnits;

  const now = new Date();
  const deliveryConfirmedAt = params.deliveryConfirmedImmediately ? now : null;
  const releaseEligibleAt = deliveryConfirmedAt
    ? computeReleaseEligibleAt(deliveryConfirmedAt, config.escrowReleaseDays)
    : null;

  await tx
    .update(wallets)
    .set({
      availableBalance: formatFixedUnits(buyerAfterUnits),
      totalSpent: formatFixedUnits(buyerSpentAfterUnits),
      updatedAt: now,
    })
    .where(eq(wallets.id, buyerWallet.id));

  await tx
    .update(wallets)
    .set({
      heldEarningsBalance: formatFixedUnits(providerHeldAfterUnits),
      updatedAt: now,
    })
    .where(eq(wallets.id, providerWallet.id));

  const payRefPrefix =
    params.serviceType === 'COURSE_ENROLLMENT'
      ? 'JSR-CRS'
      : params.serviceType === 'TASK_OFFER'
        ? 'JSR-TSK'
        : params.serviceType === 'SESSION_ENROLLMENT'
          ? 'JSR-SES'
          : 'JSR-BKG';

  const [payRow] = await tx
    .insert(payments)
    .values({
      payerUserId: params.buyerUserId,
      payeeUserId: params.providerUserId,
      entityType: params.entityType,
      entityId: params.entityId,
      serviceTitle: params.serviceTitle,
      amount: formatFixedUnits(split.grossUnits),
      commissionRate: split.commissionRate.toFixed(2),
      commissionAmount: formatFixedUnits(split.commissionUnits),
      netAmount: formatFixedUnits(split.netUnits),
      currency: VIRTUAL_WALLET_CURRENCY,
      paymentMode: 'VIRTUAL_WALLET',
      status: 'HELD',
      paymentReference: generateTxRef(`${payRefPrefix}-${params.entityId}`),
      idempotencyKey: params.idempotencyKey ?? null,
      deliveryConfirmedAt,
      releaseEligibleAt,
      isVirtualSimulation: true,
    })
    .returning();

  const [earningRow] = await tx
    .insert(earnings)
    .values({
      providerUserId: params.providerUserId,
      paymentId: payRow.id,
      grossAmount: formatFixedUnits(split.grossUnits),
      commissionRate: split.commissionRate.toFixed(2),
      commissionAmount: formatFixedUnits(split.commissionUnits),
      netAmount: formatFixedUnits(split.netUnits),
      status: 'HELD',
      releaseEligibleAt,
    })
    .returning();

  const entries: LedgerEntryInput[] = [
    {
      userId: params.buyerUserId,
      walletId: buyerWallet.id,
      accountCode: 'USER_AVAILABLE',
      entrySide: 'DEBIT',
      amountUnits: split.grossUnits,
      balanceBeforeUnits: buyerBeforeUnits,
      balanceAfterUnits: buyerAfterUnits,
      description: `خصم شراء افتراضي: ${params.serviceTitle}`,
    },
  ];
  if (split.netUnits > 0) {
    entries.push({
      userId: params.providerUserId,
      walletId: providerWallet.id,
      accountCode: 'PROVIDER_HELD',
      entrySide: 'CREDIT',
      amountUnits: split.netUnits,
      balanceBeforeUnits: providerHeldBeforeUnits,
      balanceAfterUnits: providerHeldAfterUnits,
      description: `أرباح معلّقة بالضمان لمقدّم الخدمة (${100 - split.commissionRate}%): ${params.serviceTitle}`,
    });
  }
  if (split.commissionUnits > 0) {
    entries.push({
      userId: null,
      walletId: null,
      accountCode: 'PLATFORM_VIRTUAL_COMMISSION',
      entrySide: 'CREDIT',
      amountUnits: split.commissionUnits,
      description: `عمولة المنصة الافتراضية (${split.commissionRate}%): ${params.serviceTitle}`,
    });
  }

  const txRow = await postLedgerTransactionTx(tx, {
    idempotencyKey: params.idempotencyKey ? `TX:${params.idempotencyKey}` : null,
    transactionType: 'PURCHASE',
    serviceType: params.serviceType,
    entityType: params.entityType,
    entityId: params.entityId,
    userId: params.buyerUserId,
    counterpartyUserId: params.providerUserId,
    paymentId: payRow.id,
    grossUnits: split.grossUnits,
    commissionRate: split.commissionRate,
    commissionUnits: split.commissionUnits,
    netUnits: split.netUnits,
    reason: `دفع افتراضي مقابل: ${params.serviceTitle}`,
    actorUserId: params.buyerUserId,
    metadata: {
      ...(params.metadata || {}),
      serviceTitle: params.serviceTitle,
      isVirtualSimulation: true,
    },
    entries,
  });

  const [updatedPay] = await tx
    .update(payments)
    .set({ walletTransactionId: txRow.id, updatedAt: now })
    .where(eq(payments.id, payRow.id))
    .returning();

  await tx.insert(notifications).values([
    {
      userId: params.buyerUserId,
      type: 'SYSTEM',
      title: 'تم خصم قيمة الخدمة من محفظتك الافتراضية',
      body: `تم حجز ${fromMinorUnits(split.grossUnits)} ج.م افتراضي في الضمان مقابل "${params.serviceTitle}".`,
      linkUrl: '/dashboard?section=wallet',
      relatedEntityType: 'WALLET',
      relatedEntityId: buyerWallet.id,
    },
    {
      userId: params.providerUserId,
      type: 'SYSTEM',
      title: 'رصيد أرباح معلّق جديد في الضمان',
      body: `أُضيف ${fromMinorUnits(split.netUnits)} ج.م افتراضي إلى أرباحك المعلّقة مقابل "${params.serviceTitle}" (بعد خصم عمولة المنصة الافتراضية ${split.commissionRate}%).`,
      linkUrl: '/dashboard?section=wallet',
      relatedEntityType: 'WALLET',
      relatedEntityId: providerWallet.id,
    },
  ]);

  return {
    idempotentReplay: false,
    payment: updatedPay,
    earning: earningRow,
    transaction: txRow,
  };
}

export async function findPaymentByEntityTx(
  tx: DbExecutor,
  entityType: 'COURSE_ENROLLMENT' | 'TASK_OFFER' | 'BOOKING' | 'SESSION_ENROLLMENT',
  entityId: number
): Promise<typeof payments.$inferSelect | null> {
  const [row] = await tx
    .select()
    .from(payments)
    .where(and(eq(payments.entityType, entityType), eq(payments.entityId, entityId)))
    .orderBy(desc(payments.id))
    .limit(1);
  return row ?? null;
}

export async function markServiceDeliveryTx(
  tx: DbExecutor,
  params: {
    paymentId?: number;
    entityType?: 'COURSE_ENROLLMENT' | 'TASK_OFFER' | 'BOOKING' | 'SESSION_ENROLLMENT';
    entityId?: number;
    now?: Date;
  }
): Promise<typeof payments.$inferSelect | null> {
  const now = params.now ?? new Date();
  const paymentRow = params.paymentId
    ? (await tx.select().from(payments).where(eq(payments.id, params.paymentId)).limit(1))[0]
    : params.entityType && params.entityId
      ? await findPaymentByEntityTx(tx, params.entityType, params.entityId)
      : null;

  if (!paymentRow || paymentRow.status !== 'HELD') {
    return paymentRow ?? null;
  }

  const config = await getWalletFinancialConfig(tx);
  const deliveryAt = paymentRow.deliveryConfirmedAt ?? now;
  const releaseEligibleAt =
    paymentRow.releaseEligibleAt ?? computeReleaseEligibleAt(deliveryAt, config.escrowReleaseDays);

  const [updated] = await tx
    .update(payments)
    .set({
      deliveryConfirmedAt: deliveryAt,
      releaseEligibleAt,
      updatedAt: now,
    })
    .where(eq(payments.id, paymentRow.id))
    .returning();

  await tx
    .update(earnings)
    .set({ releaseEligibleAt })
    .where(and(eq(earnings.paymentId, paymentRow.id), eq(earnings.status, 'HELD')));

  return updated;
}

export async function releasePaymentEarningsTx(
  tx: DbExecutor,
  params: {
    paymentId?: number;
    entityType?: 'COURSE_ENROLLMENT' | 'TASK_OFFER' | 'BOOKING' | 'SESSION_ENROLLMENT';
    entityId?: number;
    actorUserId: number | null;
    reason: string;
    autoReleased?: boolean;
    allowWhenDisputeResolved?: boolean;
    now?: Date;
  }
): Promise<{
  released: boolean;
  alreadyReleased: boolean;
  payment: typeof payments.$inferSelect | null;
}> {
  const now = params.now ?? new Date();
  let paymentId = params.paymentId;

  if (!paymentId && params.entityType && params.entityId) {
    const found = await findPaymentByEntityTx(tx, params.entityType, params.entityId);
    if (!found) {
      return { released: false, alreadyReleased: false, payment: null };
    }
    paymentId = found.id;
  }
  if (!paymentId) {
    return { released: false, alreadyReleased: false, payment: null };
  }

  const payRes = await tx.execute(
    sql`SELECT * FROM payments WHERE id = ${paymentId} FOR UPDATE`
  );
  const rawPay = payRes.rows[0] as Record<string, unknown> | undefined;
  if (!rawPay) {
    return { released: false, alreadyReleased: false, payment: null };
  }

  const payStatus = String(rawPay.status);
  if (payStatus === 'RELEASED') {
    const [existingPay] = await tx.select().from(payments).where(eq(payments.id, paymentId)).limit(1);
    return { released: false, alreadyReleased: true, payment: existingPay ?? null };
  }

  if (payStatus === 'PENDING_SETUP' || payStatus === 'REFUNDED' || payStatus === 'FAILED') {
    const [existingPay] = await tx.select().from(payments).where(eq(payments.id, paymentId)).limit(1);
    return { released: false, alreadyReleased: false, payment: existingPay ?? null };
  }

  if (!params.allowWhenDisputeResolved) {
    const [openDispute] = await tx
      .select({ id: disputes.id })
      .from(disputes)
      .where(
        and(
          eq(disputes.paymentId, paymentId),
          inArray(disputes.status, ['OPEN', 'UNDER_REVIEW'])
        )
      )
      .limit(1);
    if (openDispute || payStatus === 'FROZEN') {
      throw new Error('DISPUTE_BLOCKS_RELEASE');
    }
  }

  const earnRes = await tx.execute(
    sql`SELECT * FROM earnings WHERE payment_id = ${paymentId} FOR UPDATE`
  );
  const rawEarn = earnRes.rows[0] as Record<string, unknown> | undefined;
  if (!rawEarn) {
    throw new Error('EARNING_RECORD_NOT_FOUND');
  }

  const providerUserId = Number(rawEarn.provider_user_id);
  const netUnits = toMinorUnits(String(rawEarn.net_amount));
  const providerWallet = await ensureAndLockWalletTx(tx, providerUserId);

  const fromFrozen = payStatus === 'FROZEN';
  const sourceAccount: LedgerAccountCode = fromFrozen ? 'PROVIDER_FROZEN' : 'PROVIDER_HELD';
  const sourceBeforeUnits = toMinorUnits(
    fromFrozen ? providerWallet.frozenEarningsBalance : providerWallet.heldEarningsBalance
  );
  const sourceAfterUnits = Math.max(0, sourceBeforeUnits - netUnits);

  const availBeforeUnits = toMinorUnits(providerWallet.availableBalance);
  const availAfterUnits = availBeforeUnits + netUnits;
  const releasedTotalAfterUnits = toMinorUnits(providerWallet.releasedEarningsTotal) + netUnits;

  await tx
    .update(wallets)
    .set({
      ...(fromFrozen
        ? { frozenEarningsBalance: formatFixedUnits(sourceAfterUnits) }
        : { heldEarningsBalance: formatFixedUnits(sourceAfterUnits) }),
      availableBalance: formatFixedUnits(availAfterUnits),
      releasedEarningsTotal: formatFixedUnits(releasedTotalAfterUnits),
      updatedAt: now,
    })
    .where(eq(wallets.id, providerWallet.id));

  const [updatedPay] = await tx
    .update(payments)
    .set({
      status: 'RELEASED',
      deliveryConfirmedAt: rawPay.delivery_confirmed_at
        ? new Date(String(rawPay.delivery_confirmed_at))
        : now,
      releasedAt: now,
      autoReleased: Boolean(params.autoReleased),
      updatedAt: now,
    })
    .where(eq(payments.id, paymentId))
    .returning();

  await tx
    .update(earnings)
    .set({
      status: 'RELEASED',
      releasedAt: now,
      releaseReason: params.reason,
    })
    .where(eq(earnings.id, Number(rawEarn.id)));

  if (netUnits > 0) {
    await postLedgerTransactionTx(tx, {
      idempotencyKey: `REL:${paymentId}`,
      transactionType: 'EARNING_RELEASE',
      serviceType: String(rawPay.entity_type),
      entityType: String(rawPay.entity_type),
      entityId: Number(rawPay.entity_id),
      userId: providerUserId,
      counterpartyUserId: Number(rawPay.payer_user_id),
      paymentId,
      grossUnits: netUnits,
      commissionRate: Number(rawPay.commission_rate ?? 0),
      commissionUnits: 0,
      netUnits,
      reason: params.reason,
      actorUserId: params.actorUserId,
      metadata: {
        autoReleased: Boolean(params.autoReleased),
        fromFrozen,
        serviceTitle: rawPay.service_title || null,
      },
      entries: [
        {
          userId: providerUserId,
          walletId: providerWallet.id,
          accountCode: sourceAccount,
          entrySide: 'DEBIT',
          amountUnits: netUnits,
          balanceBeforeUnits: sourceBeforeUnits,
          balanceAfterUnits: sourceAfterUnits,
          description: `تحرير صافي أرباح من الضمان: ${String(rawPay.service_title || '')}`,
        },
        {
          userId: providerUserId,
          walletId: providerWallet.id,
          accountCode: 'USER_AVAILABLE',
          entrySide: 'CREDIT',
          amountUnits: netUnits,
          balanceBeforeUnits: availBeforeUnits,
          balanceAfterUnits: availAfterUnits,
          description: `إضافة صافي الأرباح المتاحة للمحفظة: ${String(rawPay.service_title || '')}`,
        },
      ],
    });
  }

  await tx.insert(notifications).values({
    userId: providerUserId,
    type: 'SYSTEM',
    title: params.autoReleased
      ? 'تحرير تلقائي للأرباح بعد مهلة المراجعة'
      : 'تم تحرير أرباحك إلى الرصيد المتاح',
    body: `أُضيف ${fromMinorUnits(netUnits)} ج.م افتراضي إلى رصيدك المتاح مقابل "${String(rawPay.service_title || 'خدمة تعليمية')}".`,
    linkUrl: '/dashboard?section=wallet',
    relatedEntityType: 'WALLET',
    relatedEntityId: providerWallet.id,
  });

  return {
    released: true,
    alreadyReleased: false,
    payment: updatedPay,
  };
}

export async function refundPurchaseTx(
  tx: DbExecutor,
  params: {
    paymentId?: number;
    entityType?: 'COURSE_ENROLLMENT' | 'TASK_OFFER' | 'BOOKING' | 'SESSION_ENROLLMENT';
    entityId?: number;
    actorUserId: number | null;
    reason: string;
    allowWhenFrozenDispute?: boolean;
    now?: Date;
  }
): Promise<{
  refunded: boolean;
  alreadyRefunded: boolean;
  payment: typeof payments.$inferSelect | null;
}> {
  const now = params.now ?? new Date();
  let paymentId = params.paymentId;

  if (!paymentId && params.entityType && params.entityId) {
    const found = await findPaymentByEntityTx(tx, params.entityType, params.entityId);
    if (!found) {
      return { refunded: false, alreadyRefunded: false, payment: null };
    }
    paymentId = found.id;
  }
  if (!paymentId) {
    return { refunded: false, alreadyRefunded: false, payment: null };
  }

  const payRes = await tx.execute(
    sql`SELECT * FROM payments WHERE id = ${paymentId} FOR UPDATE`
  );
  const rawPay = payRes.rows[0] as Record<string, unknown> | undefined;
  if (!rawPay) {
    return { refunded: false, alreadyRefunded: false, payment: null };
  }

  const payStatus = String(rawPay.status);
  if (payStatus === 'REFUNDED') {
    throw new Error('ALREADY_REFUNDED');
  }
  if (payStatus === 'PENDING_SETUP') {
    const [existingPay] = await tx.select().from(payments).where(eq(payments.id, paymentId)).limit(1);
    return { refunded: false, alreadyRefunded: false, payment: existingPay ?? null };
  }
  if (payStatus === 'RELEASED') {
    throw new Error('CANNOT_REFUND_RELEASED_PAYMENT');
  }
  if (payStatus === 'FROZEN' && !params.allowWhenFrozenDispute) {
    throw new Error('DISPUTE_BLOCKS_DIRECT_REFUND');
  }

  const earnRes = await tx.execute(
    sql`SELECT * FROM earnings WHERE payment_id = ${paymentId} FOR UPDATE`
  );
  const rawEarn = earnRes.rows[0] as Record<string, unknown> | undefined;

  const buyerUserId = Number(rawPay.payer_user_id);
  const providerUserId = Number(rawPay.payee_user_id);
  const grossUnits = toMinorUnits(String(rawPay.amount));
  const commissionUnits = toMinorUnits(String(rawPay.commission_amount ?? '0'));
  const netUnits = toMinorUnits(String(rawPay.net_amount));

  const { walletA: buyerWallet, walletB: providerWallet } = await lockWalletPairTx(
    tx,
    buyerUserId,
    providerUserId
  );

  const buyerBeforeUnits = toMinorUnits(buyerWallet.availableBalance);
  const buyerAfterUnits = buyerBeforeUnits + grossUnits;
  const buyerRefundedTotalUnits = toMinorUnits(buyerWallet.totalRefunded) + grossUnits;

  const fromFrozen = payStatus === 'FROZEN';
  const sourceAccount: LedgerAccountCode = fromFrozen ? 'PROVIDER_FROZEN' : 'PROVIDER_HELD';
  const providerSourceBeforeUnits = toMinorUnits(
    fromFrozen ? providerWallet.frozenEarningsBalance : providerWallet.heldEarningsBalance
  );
  const providerSourceAfterUnits = Math.max(0, providerSourceBeforeUnits - netUnits);

  await tx
    .update(wallets)
    .set({
      availableBalance: formatFixedUnits(buyerAfterUnits),
      totalRefunded: formatFixedUnits(buyerRefundedTotalUnits),
      updatedAt: now,
    })
    .where(eq(wallets.id, buyerWallet.id));

  await tx
    .update(wallets)
    .set({
      ...(fromFrozen
        ? { frozenEarningsBalance: formatFixedUnits(providerSourceAfterUnits) }
        : { heldEarningsBalance: formatFixedUnits(providerSourceAfterUnits) }),
      updatedAt: now,
    })
    .where(eq(wallets.id, providerWallet.id));

  const [updatedPay] = await tx
    .update(payments)
    .set({
      status: 'REFUNDED',
      refundedAt: now,
      refundReason: params.reason,
      updatedAt: now,
    })
    .where(eq(payments.id, paymentId))
    .returning();

  if (rawEarn) {
    await tx
      .update(earnings)
      .set({
        status: 'REFUNDED',
        reversedAt: now,
        releaseReason: params.reason,
      })
      .where(eq(earnings.id, Number(rawEarn.id)));
  }

  const entries: LedgerEntryInput[] = [];
  if (netUnits > 0) {
    entries.push({
      userId: providerUserId,
      walletId: providerWallet.id,
      accountCode: sourceAccount,
      entrySide: 'DEBIT',
      amountUnits: netUnits,
      balanceBeforeUnits: providerSourceBeforeUnits,
      balanceAfterUnits: providerSourceAfterUnits,
      description: `عكس أرباح معلّقة عند الاسترداد: ${String(rawPay.service_title || '')}`,
    });
  }
  if (commissionUnits > 0) {
    entries.push({
      userId: null,
      walletId: null,
      accountCode: 'PLATFORM_VIRTUAL_COMMISSION',
      entrySide: 'DEBIT',
      amountUnits: commissionUnits,
      description: `عكس عمولة المنصة الافتراضية عند الاسترداد: ${String(rawPay.service_title || '')}`,
    });
  }
  entries.push({
    userId: buyerUserId,
    walletId: buyerWallet.id,
    accountCode: 'USER_AVAILABLE',
    entrySide: 'CREDIT',
    amountUnits: grossUnits,
    balanceBeforeUnits: buyerBeforeUnits,
    balanceAfterUnits: buyerAfterUnits,
    description: `استرداد كامل للمشتري: ${String(rawPay.service_title || '')}`,
  });

  await postLedgerTransactionTx(tx, {
    idempotencyKey: `RFD:${paymentId}`,
    transactionType: 'REFUND',
    serviceType: String(rawPay.entity_type),
    entityType: String(rawPay.entity_type),
    entityId: Number(rawPay.entity_id),
    userId: buyerUserId,
    counterpartyUserId: providerUserId,
    paymentId,
    grossUnits,
    commissionRate: Number(rawPay.commission_rate ?? 0),
    commissionUnits,
    netUnits,
    reversedTransactionId: rawPay.wallet_transaction_id
      ? Number(rawPay.wallet_transaction_id)
      : null,
    reason: params.reason,
    actorUserId: params.actorUserId,
    metadata: {
      fromFrozen,
      serviceTitle: rawPay.service_title || null,
    },
    entries,
  });

  await tx.insert(notifications).values([
    {
      userId: buyerUserId,
      type: 'SYSTEM',
      title: 'تم استرداد الرصيد الافتراضي إلى محفظتك',
      body: `تم رد ${fromMinorUnits(grossUnits)} ج.م افتراضي إلى رصيدك المتاح (${params.reason}).`,
      linkUrl: '/dashboard?section=wallet',
      relatedEntityType: 'WALLET',
      relatedEntityId: buyerWallet.id,
    },
    {
      userId: providerUserId,
      type: 'SYSTEM',
      title: 'إشعار استرداد معاملة معلّقة',
      body: `تم إلغاء وعكس الأرباح المعلّقة (${fromMinorUnits(netUnits)} ج.م افتراضي) الخاصة بـ "${String(rawPay.service_title || 'خدمة')}".`,
      linkUrl: '/dashboard?section=wallet',
      relatedEntityType: 'WALLET',
      relatedEntityId: providerWallet.id,
    },
  ]);

  return {
    refunded: true,
    alreadyRefunded: false,
    payment: updatedPay,
  };
}

export async function processExpiredEscrowReleases(
  nowOverride?: Date
): Promise<{ releasedCount: number; checkedCount: number }> {
  const now = nowOverride ?? new Date();
  const candidates = await db
    .select({ id: payments.id })
    .from(payments)
    .where(
      and(
        eq(payments.status, 'HELD'),
        eq(payments.paymentMode, 'VIRTUAL_WALLET'),
        lte(payments.releaseEligibleAt, now)
      )
    )
    .limit(100);

  let releasedCount = 0;
  for (const cand of candidates) {
    try {
      const outcome = await db.transaction(async (tx) =>
        releasePaymentEarningsTx(tx, {
          paymentId: cand.id,
          actorUserId: null,
          reason: 'تحرير تلقائي للأرباح بعد انتهاء مهلة المراجعة (7 أيام)',
          autoReleased: true,
          now,
        })
      );
      if (outcome.released) releasedCount += 1;
    } catch (err) {
      if (err instanceof Error && err.message === 'DISPUTE_BLOCKS_RELEASE') {
        continue;
      }
      console.error('Auto-release payment error:', cand.id, err);
    }
  }

  return { releasedCount, checkedCount: candidates.length };
}

export async function openDispute(params: {
  openerUserId: number;
  isAdmin: boolean;
  paymentId?: number;
  serviceType?: 'COURSE_ENROLLMENT' | 'TASK_OFFER' | 'BOOKING' | 'SESSION_ENROLLMENT';
  entityId?: number;
  reason: string;
  details: string;
}) {
  return db.transaction(async (tx) => {
    let targetPayment: typeof payments.$inferSelect | undefined;

    if (params.paymentId) {
      const [p] = await tx
        .select()
        .from(payments)
        .where(eq(payments.id, params.paymentId))
        .limit(1);
      targetPayment = p;
    } else if (params.serviceType && params.entityId) {
      const [p] = await tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.entityType, params.serviceType),
            eq(payments.entityId, params.entityId)
          )
        )
        .orderBy(desc(payments.id))
        .limit(1);
      targetPayment = p;
    }

    if (!targetPayment) {
      throw new Error('PAYMENT_NOT_FOUND');
    }

    const isBuyer = targetPayment.payerUserId === params.openerUserId;
    const isProvider = targetPayment.payeeUserId === params.openerUserId;
    if (!isBuyer && !isProvider && !params.isAdmin) {
      throw new Error('FORBIDDEN_DISPUTE');
    }

    const payRes = await tx.execute(
      sql`SELECT * FROM payments WHERE id = ${targetPayment.id} FOR UPDATE`
    );
    const lockedPay = payRes.rows[0] as Record<string, unknown>;
    const payStatus = String(lockedPay.status);

    if (payStatus === 'REFUNDED' || payStatus === 'RELEASED' || payStatus === 'PENDING_SETUP') {
      throw new Error('PAYMENT_NOT_DISPUTABLE');
    }

    const [existingOpen] = await tx
      .select()
      .from(disputes)
      .where(
        and(
          eq(disputes.paymentId, targetPayment.id),
          inArray(disputes.status, ['OPEN', 'UNDER_REVIEW'])
        )
      )
      .limit(1);

    if (existingOpen) {
      throw new Error('DISPUTE_ALREADY_OPEN');
    }

    const earnRes = await tx.execute(
      sql`SELECT * FROM earnings WHERE payment_id = ${targetPayment.id} FOR UPDATE`
    );
    const lockedEarn = earnRes.rows[0] as Record<string, unknown> | undefined;

    const providerUserId = Number(targetPayment.payeeUserId);
    const netUnits = toMinorUnits(String(lockedEarn?.net_amount ?? targetPayment.netAmount));
    const providerWallet = await ensureAndLockWalletTx(tx, providerUserId);

    const heldBeforeUnits = toMinorUnits(providerWallet.heldEarningsBalance);
    const heldAfterUnits = Math.max(0, heldBeforeUnits - netUnits);
    const frozenBeforeUnits = toMinorUnits(providerWallet.frozenEarningsBalance);
    const frozenAfterUnits = frozenBeforeUnits + netUnits;
    const now = new Date();

    await tx
      .update(wallets)
      .set({
        heldEarningsBalance: formatFixedUnits(heldAfterUnits),
        frozenEarningsBalance: formatFixedUnits(frozenAfterUnits),
        updatedAt: now,
      })
      .where(eq(wallets.id, providerWallet.id));

    await tx
      .update(payments)
      .set({ status: 'FROZEN', updatedAt: now })
      .where(eq(payments.id, targetPayment.id));

    if (lockedEarn) {
      await tx
        .update(earnings)
        .set({
          status: 'FROZEN',
          frozenAt: now,
          frozenReason: params.reason.trim(),
        })
        .where(eq(earnings.id, Number(lockedEarn.id)));
    }

    if (netUnits > 0) {
      await postLedgerTransactionTx(tx, {
        idempotencyKey: `FRZ:${targetPayment.id}:${Date.now()}`,
        transactionType: 'DISPUTE_FREEZE',
        serviceType: targetPayment.entityType,
        entityType: targetPayment.entityType,
        entityId: targetPayment.entityId,
        userId: providerUserId,
        counterpartyUserId: targetPayment.payerUserId,
        paymentId: targetPayment.id,
        grossUnits: netUnits,
        commissionRate: Number(targetPayment.commissionRate ?? 0),
        commissionUnits: 0,
        netUnits,
        reason: `تجميد أرباح بسبب فتح نزاع: ${params.reason.trim()}`,
        actorUserId: params.openerUserId,
        entries: [
          {
            userId: providerUserId,
            walletId: providerWallet.id,
            accountCode: 'PROVIDER_HELD',
            entrySide: 'DEBIT',
            amountUnits: netUnits,
            balanceBeforeUnits: heldBeforeUnits,
            balanceAfterUnits: heldAfterUnits,
            description: `سحب مؤقت من الأرباح المعلّقة لحين البت في النزاع`,
          },
          {
            userId: providerUserId,
            walletId: providerWallet.id,
            accountCode: 'PROVIDER_FROZEN',
            entrySide: 'CREDIT',
            amountUnits: netUnits,
            balanceBeforeUnits: frozenBeforeUnits,
            balanceAfterUnits: frozenAfterUnits,
            description: `تجميد أرباح تحت المراجعة الإدارية`,
          },
        ],
      });
    }

    const againstUserId = isBuyer ? providerUserId : targetPayment.payerUserId;
    const [createdDispute] = await tx
      .insert(disputes)
      .values({
        paymentId: targetPayment.id,
        earningId: lockedEarn ? Number(lockedEarn.id) : null,
        serviceType: targetPayment.entityType,
        entityId: targetPayment.entityId,
        openedByUserId: params.openerUserId,
        againstUserId,
        reason: params.reason.trim(),
        details: params.details.trim(),
        status: 'OPEN',
        frozenAmount: formatFixedUnits(netUnits),
      })
      .returning();

    if (targetPayment.entityType === 'TASK_OFFER') {
      const [offer] = await tx
        .select({ taskId: taskOffers.taskId })
        .from(taskOffers)
        .where(eq(taskOffers.id, targetPayment.entityId))
        .limit(1);
      if (offer) {
        const [task] = await tx
          .select()
          .from(educationalTasks)
          .where(eq(educationalTasks.id, offer.taskId))
          .limit(1);
        if (task && task.status !== 'DISPUTED' && task.status !== 'COMPLETED' && task.status !== 'CANCELLED') {
          await tx
            .update(educationalTasks)
            .set({ status: 'DISPUTED', updatedAt: now })
            .where(eq(educationalTasks.id, task.id));
          await tx.insert(taskStatusHistory).values({
            taskId: task.id,
            offerId: targetPayment.entityId,
            changedByUserId: params.openerUserId,
            fromStatus: task.status,
            toStatus: 'DISPUTED',
            note: `تم فتح نزاع مالي: ${params.reason.trim()}`,
          });
        }
      }
    }

    await tx.insert(financialAuditLogs).values({
      actorUserId: params.openerUserId,
      action: 'DISPUTE_OPENED',
      targetType: 'DISPUTE',
      targetId: createdDispute.id,
      summary: `فتح نزاع على المعاملة ${targetPayment.paymentReference} وتجميد ${fromMinorUnits(netUnits)} ج.م افتراضي`,
      detailsJson: {
        paymentId: targetPayment.id,
        serviceType: targetPayment.entityType,
        entityId: targetPayment.entityId,
        reason: params.reason.trim(),
      },
    });

    const adminRows = await tx
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(roles.code, 'ADMIN'));

    const notifyTargets = new Set<number>([
      againstUserId,
      ...adminRows.map((a) => a.userId),
    ]);
    notifyTargets.delete(params.openerUserId);

    if (notifyTargets.size > 0) {
      await tx.insert(notifications).values(
        Array.from(notifyTargets).map((uid) => ({
          userId: uid,
          type: 'SYSTEM',
          title: 'تنبيه: فتح نزاع مالي وتجميد الأرباح',
          body: `تم فتح نزاع حول "${targetPayment!.serviceTitle || 'خدمة تعليمية'}" وتم تجميد الأرباح المعلّقة لحين المراجعة الإدارية.`,
          linkUrl: uid === againstUserId ? '/dashboard?section=wallet' : '/admin',
          relatedEntityType: 'DISPUTE',
          relatedEntityId: createdDispute.id,
        }))
      );
    }

    return createdDispute;
  });
}

export async function resolveDispute(params: {
  disputeId: number;
  adminUserId: number;
  decision: 'RELEASE_TO_PROVIDER' | 'REFUND_BUYER';
  resolutionNote: string;
}) {
  return db.transaction(async (tx) => {
    const dispRes = await tx.execute(
      sql`SELECT * FROM disputes WHERE id = ${params.disputeId} FOR UPDATE`
    );
    const rawDisp = dispRes.rows[0] as Record<string, unknown> | undefined;
    if (!rawDisp) {
      throw new Error('DISPUTE_NOT_FOUND');
    }
    const dispStatus = String(rawDisp.status);
    if (dispStatus !== 'OPEN' && dispStatus !== 'UNDER_REVIEW') {
      throw new Error('DISPUTE_ALREADY_RESOLVED');
    }

    const paymentId = Number(rawDisp.payment_id);
    const [payRow] = await tx
      .select()
      .from(payments)
      .where(eq(payments.id, paymentId))
      .limit(1);
    if (!payRow) {
      throw new Error('PAYMENT_NOT_FOUND');
    }

    const now = new Date();
    let finalDisputeStatus: string;

    if (params.decision === 'RELEASE_TO_PROVIDER') {
      finalDisputeStatus = 'RESOLVED_RELEASE_PROVIDER';
      await releasePaymentEarningsTx(tx, {
        paymentId,
        actorUserId: params.adminUserId,
        reason: `قرار إداري بحسم النزاع وتحرير الأرباح: ${params.resolutionNote.trim()}`,
        allowWhenDisputeResolved: true,
        now,
      });

      if (payRow.entityType === 'TASK_OFFER') {
        const [offer] = await tx
          .select({ taskId: taskOffers.taskId })
          .from(taskOffers)
          .where(eq(taskOffers.id, payRow.entityId))
          .limit(1);
        if (offer) {
          await tx
            .update(educationalTasks)
            .set({ status: 'COMPLETED', updatedAt: now })
            .where(eq(educationalTasks.id, offer.taskId));
          await tx.insert(taskStatusHistory).values({
            taskId: offer.taskId,
            offerId: payRow.entityId,
            changedByUserId: params.adminUserId,
            fromStatus: 'DISPUTED',
            toStatus: 'COMPLETED',
            note: `قرار الإدارة بحسم النزاع لصالح مقدّم الخدمة: ${params.resolutionNote.trim()}`,
          });
        }
      }
    } else {
      finalDisputeStatus = 'RESOLVED_REFUND_BUYER';
      await refundPurchaseTx(tx, {
        paymentId,
        actorUserId: params.adminUserId,
        reason: `قرار إداري بحسم النزاع واسترداد المشتري: ${params.resolutionNote.trim()}`,
        allowWhenFrozenDispute: true,
        now,
      });

      if (payRow.entityType === 'TASK_OFFER') {
        const [offer] = await tx
          .select({ taskId: taskOffers.taskId })
          .from(taskOffers)
          .where(eq(taskOffers.id, payRow.entityId))
          .limit(1);
        if (offer) {
          await tx
            .update(educationalTasks)
            .set({ status: 'CANCELLED', updatedAt: now })
            .where(eq(educationalTasks.id, offer.taskId));
          await tx.insert(taskStatusHistory).values({
            taskId: offer.taskId,
            offerId: payRow.entityId,
            changedByUserId: params.adminUserId,
            fromStatus: 'DISPUTED',
            toStatus: 'CANCELLED',
            note: `قرار الإدارة باسترداد الرصيد للمشتري: ${params.resolutionNote.trim()}`,
          });
        }
      } else if (payRow.entityType === 'COURSE_ENROLLMENT') {
        await tx
          .update(enrollments)
          .set({ status: 'CANCELLED' })
          .where(eq(enrollments.id, payRow.entityId));
      } else if (payRow.entityType === 'BOOKING') {
        await tx
          .update(bookings)
          .set({
            status: 'CANCELLED',
            cancellationReason: params.resolutionNote.trim(),
            updatedAt: now,
          })
          .where(eq(bookings.id, payRow.entityId));
      } else if (payRow.entityType === 'SESSION_ENROLLMENT') {
        await tx
          .update(sessionEnrollments)
          .set({
            status: 'CANCELLED',
            cancelledAt: now,
            cancellationReason: params.resolutionNote.trim(),
            updatedAt: now,
          })
          .where(eq(sessionEnrollments.id, payRow.entityId));
      }
    }

    const [updatedDispute] = await tx
      .update(disputes)
      .set({
        status: finalDisputeStatus,
        resolutionNote: params.resolutionNote.trim(),
        resolvedByUserId: params.adminUserId,
        resolvedAt: now,
        updatedAt: now,
      })
      .where(eq(disputes.id, params.disputeId))
      .returning();

    await tx.insert(financialAuditLogs).values({
      actorUserId: params.adminUserId,
      action: 'DISPUTE_RESOLVED',
      targetType: 'DISPUTE',
      targetId: params.disputeId,
      summary: `حسم النزاع #${params.disputeId} (${finalDisputeStatus}): ${params.resolutionNote.trim()}`,
      detailsJson: {
        paymentId,
        decision: params.decision,
      },
    });

    await tx.insert(notifications).values([
      {
        userId: payRow.payerUserId,
        type: 'SYSTEM',
        title: 'تم حسم النزاع المالي من قِبل الإدارة',
        body:
          params.decision === 'REFUND_BUYER'
            ? `تم البت في النزاع واسترداد ${payRow.amount} ج.م افتراضي إلى محفظتك.`
            : `تم البت في النزاع وتحرير المستحقات لمقدّم الخدمة. الملاحظة: ${params.resolutionNote.trim()}`,
        linkUrl: '/dashboard?section=wallet',
        relatedEntityType: 'DISPUTE',
        relatedEntityId: params.disputeId,
      },
      ...(payRow.payeeUserId
        ? [
            {
              userId: payRow.payeeUserId,
              type: 'SYSTEM',
              title: 'تم حسم النزاع المالي من قِبل الإدارة',
              body:
                params.decision === 'RELEASE_TO_PROVIDER'
                  ? `تم البت في النزاع لصالحك وتحرير ${payRow.netAmount} ج.م افتراضي إلى رصيدك المتاح.`
                  : `تم البت في النزاع باسترداد المبلغ للمشتري. الملاحظة: ${params.resolutionNote.trim()}`,
              linkUrl: '/dashboard?section=wallet',
              relatedEntityType: 'DISPUTE',
              relatedEntityId: params.disputeId,
            },
          ]
        : []),
    ]);

    return updatedDispute;
  });
}

export async function adminAdjustWalletBalance(params: {
  adminUserId: number;
  targetUserId: number;
  direction: 'CREDIT' | 'DEBIT';
  amount: number;
  reason: string;
  idempotencyKey?: string | null;
}) {
  return db.transaction(async (tx) => {
    if (params.idempotencyKey) {
      const [existingTx] = await tx
        .select()
        .from(walletTransactions)
        .where(eq(walletTransactions.idempotencyKey, params.idempotencyKey))
        .limit(1);
      if (existingTx) {
        const wallet = await ensureAndLockWalletTx(tx, params.targetUserId);
        return { idempotentReplay: true, transaction: existingTx, wallet };
      }
    }

    const amountUnits = toMinorUnits(params.amount);
    if (amountUnits <= 0) {
      throw new Error('INVALID_ADJUSTMENT_AMOUNT');
    }

    const wallet = await ensureAndLockWalletTx(tx, params.targetUserId);
    const beforeUnits = toMinorUnits(wallet.availableBalance);
    const deltaUnits = params.direction === 'CREDIT' ? amountUnits : -amountUnits;
    const afterUnits = beforeUnits + deltaUnits;
    if (afterUnits < 0) {
      throw new Error('INSUFFICIENT_WALLET_BALANCE');
    }

    const now = new Date();
    const [updatedWallet] = await tx
      .update(wallets)
      .set({
        availableBalance: formatFixedUnits(afterUnits),
        updatedAt: now,
      })
      .where(eq(wallets.id, wallet.id))
      .returning();

    const entries: LedgerEntryInput[] =
      params.direction === 'CREDIT'
        ? [
            {
              userId: null,
              walletId: null,
              accountCode: 'VIRTUAL_MINT_TREASURY',
              entrySide: 'DEBIT',
              amountUnits,
              description: `تسوية إدارية موجبة للمستخدم #${params.targetUserId}`,
            },
            {
              userId: params.targetUserId,
              walletId: wallet.id,
              accountCode: 'USER_AVAILABLE',
              entrySide: 'CREDIT',
              amountUnits,
              balanceBeforeUnits: beforeUnits,
              balanceAfterUnits: afterUnits,
              description: `إضافة إدارية افتراضية: ${params.reason.trim()}`,
            },
          ]
        : [
            {
              userId: params.targetUserId,
              walletId: wallet.id,
              accountCode: 'USER_AVAILABLE',
              entrySide: 'DEBIT',
              amountUnits,
              balanceBeforeUnits: beforeUnits,
              balanceAfterUnits: afterUnits,
              description: `خصم إداري افتراضي: ${params.reason.trim()}`,
            },
            {
              userId: null,
              walletId: null,
              accountCode: 'VIRTUAL_MINT_TREASURY',
              entrySide: 'CREDIT',
              amountUnits,
              description: `تسوية إدارية سالبة من المستخدم #${params.targetUserId}`,
            },
          ];

    const txRow = await postLedgerTransactionTx(tx, {
      idempotencyKey: params.idempotencyKey ?? null,
      transactionType: 'ADMIN_ADJUSTMENT',
      serviceType: 'ADMIN_ADJUSTMENT',
      entityType: 'USER_WALLET',
      entityId: wallet.id,
      userId: params.targetUserId,
      grossUnits: amountUnits,
      commissionRate: 0,
      commissionUnits: 0,
      netUnits: amountUnits,
      reason: params.reason.trim(),
      actorUserId: params.adminUserId,
      metadata: {
        direction: params.direction,
        isVirtualSimulation: true,
      },
      entries,
    });

    await tx.insert(financialAuditLogs).values({
      actorUserId: params.adminUserId,
      action: 'ADMIN_WALLET_ADJUSTMENT',
      targetType: 'WALLET',
      targetId: wallet.id,
      summary: `تعديل إداري (${params.direction === 'CREDIT' ? '+' : '-'}${formatFixedUnits(amountUnits)} ج.م) للمستخدم #${params.targetUserId}: ${params.reason.trim()}`,
      detailsJson: {
        targetUserId: params.targetUserId,
        direction: params.direction,
        amount: fromMinorUnits(amountUnits),
        transactionId: txRow.id,
      },
    });

    await tx.insert(notifications).values({
      userId: params.targetUserId,
      type: 'SYSTEM',
      title: 'تحديث إداري على رصيد محفظتك الافتراضية',
      body:
        params.direction === 'CREDIT'
          ? `تمت إضافة ${fromMinorUnits(amountUnits)} ج.م افتراضي إلى محفظتك (${params.reason.trim()}).`
          : `تم خصم ${fromMinorUnits(amountUnits)} ج.م افتراضي من محفظتك (${params.reason.trim()}).`,
      linkUrl: '/dashboard?section=wallet',
      relatedEntityType: 'WALLET',
      relatedEntityId: wallet.id,
    });

    return {
      idempotentReplay: false,
      transaction: txRow,
      wallet: updatedWallet,
    };
  });
}

export async function getUserWalletSummaryAndLedger(userId: number) {
  await db
    .insert(wallets)
    .values({ userId, currency: VIRTUAL_WALLET_CURRENCY })
    .onConflictDoNothing({ target: wallets.userId });

  const [
    [walletRow],
    [welcomeGrantRow],
    txRows,
    myPaymentsRows,
    myEarningsRows,
    myDisputesRows,
    config,
  ] = await Promise.all([
    db.select().from(wallets).where(eq(wallets.userId, userId)).limit(1),
    db
      .select()
      .from(welcomeCreditGrants)
      .where(eq(welcomeCreditGrants.userId, userId))
      .limit(1),
    db
      .select()
      .from(walletTransactions)
      .where(
        or(
          eq(walletTransactions.userId, userId),
          eq(walletTransactions.counterpartyUserId, userId)
        )
      )
      .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id))
      .limit(100),
    db
      .select()
      .from(payments)
      .where(or(eq(payments.payerUserId, userId), eq(payments.payeeUserId, userId)))
      .orderBy(desc(payments.createdAt), desc(payments.id))
      .limit(100),
    db
      .select()
      .from(earnings)
      .where(eq(earnings.providerUserId, userId))
      .orderBy(desc(earnings.createdAt), desc(earnings.id))
      .limit(100),
    db
      .select()
      .from(disputes)
      .where(or(eq(disputes.openedByUserId, userId), eq(disputes.againstUserId, userId)))
      .orderBy(desc(disputes.createdAt), desc(disputes.id))
      .limit(50),
    getWalletFinancialConfig(db),
  ]);

  const txIds = txRows.map((t) => t.id);
  const ledgerRows =
    txIds.length > 0
      ? await db
          .select()
          .from(walletLedgerEntries)
          .where(inArray(walletLedgerEntries.transactionId, txIds))
      : [];

  const participantIds = Array.from(
    new Set(
      [
        ...txRows.flatMap((t) => [t.userId, t.counterpartyUserId]),
        ...myPaymentsRows.flatMap((p) => [p.payerUserId, p.payeeUserId]),
      ].filter((id): id is number => Boolean(id))
    )
  );
  const participantUsers =
    participantIds.length > 0
      ? await db
          .select({ id: users.id, fullName: users.fullName })
          .from(users)
          .where(inArray(users.id, participantIds))
      : [];
  const nameMap = new Map(participantUsers.map((u) => [u.id, u.fullName]));

  return {
    wallet: walletRow,
    welcomeGrant: welcomeGrantRow ?? null,
    config,
    transactions: txRows.map((t) => ({
      ...t,
      userName: t.userId ? nameMap.get(t.userId) || null : null,
      counterpartyName: t.counterpartyUserId
        ? nameMap.get(t.counterpartyUserId) || null
        : null,
      entries: ledgerRows.filter((e) => e.transactionId === t.id),
    })),
    payments: myPaymentsRows.map((p) => ({
      ...p,
      payerName: nameMap.get(p.payerUserId) || null,
      payeeName: p.payeeUserId ? nameMap.get(p.payeeUserId) || null : null,
    })),
    earnings: myEarningsRows,
    disputes: myDisputesRows,
  };
}

export async function previewWelcomeCreditBackfill() {
  const [allUsers, roleJoinRows, grants, walletRows, config] = await Promise.all([
    db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        accountStatus: users.accountStatus,
        isDemo: users.isDemo,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt)),
    db
      .select({ userId: userRoles.userId, code: roles.code })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id)),
    db.select().from(welcomeCreditGrants),
    db.select().from(wallets),
    getWalletFinancialConfig(db),
  ]);

  const rolesByUser = new Map<number, string[]>();
  for (const r of roleJoinRows) {
    const arr = rolesByUser.get(r.userId) ?? [];
    arr.push(r.code);
    rolesByUser.set(r.userId, arr);
  }
  const grantByUser = new Map(grants.map((g) => [g.userId, g]));
  const walletByUser = new Map(walletRows.map((w) => [w.userId, w]));

  const items = allUsers.map((u) => {
    const uRoles = rolesByUser.get(u.id) ?? [];
    const grant = grantByUser.get(u.id);
    const wallet = walletByUser.get(u.id);
    const origin = classifyRecordOrigin(u.email, u.isDemo);
    const elig = isEligibleForWelcomeCredit({
      accountStatus: u.accountStatus,
      roles: uRoles,
      alreadyGranted: Boolean(grant),
      welcomeEnabled: config.welcomeBonusEnabled,
    });
    return {
      userId: u.id,
      fullName: u.fullName,
      email: u.email,
      accountStatus: u.accountStatus,
      recordOrigin: origin,
      roles: uRoles,
      alreadyGranted: Boolean(grant),
      grantedAmount: grant ? Number(grant.amount) : 0,
      grantedAt: grant?.createdAt ?? null,
      availableBalance: wallet ? Number(wallet.availableBalance) : 0,
      eligible: elig.eligible,
      eligibilityReason: elig.reason,
    };
  });

  const eligibleRealCount = items.filter((i) => i.eligible && i.recordOrigin === 'REAL').length;
  const eligibleDemoCount = items.filter((i) => i.eligible && i.recordOrigin === 'DEMO').length;
  const eligibleQaCount = items.filter((i) => i.eligible && i.recordOrigin === 'QA_TEST').length;

  return {
    welcomeBonusAmount: config.welcomeBonusAmount,
    welcomeBonusEnabled: config.welcomeBonusEnabled,
    totalExistingUsers: items.length,
    eligibleCount: items.filter((i) => i.eligible).length,
    alreadyGrantedCount: items.filter((i) => i.alreadyGranted).length,
    realEligibleCount: eligibleRealCount,
    demoEligibleCount: eligibleDemoCount,
    eligibleRealCount,
    eligibleDemoCount,
    eligibleQaCount,
    users: items,
  };
}

export async function executeWelcomeCreditBackfill(params: {
  adminUserId: number;
  userIds?: number[];
  includeDemo?: boolean;
  includeQa?: boolean;
}) {
  const preview = await previewWelcomeCreditBackfill();
  const targetCandidates = preview.users.filter((u) => {
    if (!u.eligible) return false;
    if (params.userIds && params.userIds.length > 0) {
      return params.userIds.includes(u.userId);
    }
    if (!params.includeDemo && u.recordOrigin === 'DEMO') return false;
    if (!params.includeQa && u.recordOrigin === 'QA_TEST') return false;
    return true;
  });

  let grantedCount = 0;
  let skippedCount = 0;
  const grantedUserIds: number[] = [];

  for (const cand of targetCandidates) {
    const res = await db.transaction(async (tx) =>
      grantWelcomeCreditTx(tx, {
        userId: cand.userId,
        grantSource: 'ADMIN_BACKFILL',
        grantedByAdminId: params.adminUserId,
        ignoreEnabledToggle: false,
      })
    );
    if (res.granted) {
      grantedCount += 1;
      grantedUserIds.push(cand.userId);
    } else {
      skippedCount += 1;
    }
  }

  return {
    grantedCount,
    skippedCount,
    grantedUserIds,
    amountPerUser: preview.welcomeBonusAmount,
    totalCreditedAmount: Number((grantedCount * preview.welcomeBonusAmount).toFixed(2)),
  };
}
