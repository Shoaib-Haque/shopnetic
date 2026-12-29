import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@shopnetic/db';
import { PAYOUT_MINIMUM_MINOR, type PayoutIneligibleReason } from '@shopnetic/contracts';
import { owedOffsetJournal, payoutTransferJournal } from '../ledger/journals.js';
import { postJournal } from '../ledger/ledger.js';
import { payoutEligibility } from './eligibility.js';
import { refreshOwedSince } from './owed.js';
import { loadSellerPayoutState, lockSellerPayouts, payoutWeekOf } from './state.js';

/** The Stripe calls a run needs (plan/45 PO-T13, PO-T14). Tests pass a fake (PO-T33). */
export interface PayoutGateway {
  /** Platform's available USD balance, minor units. */
  platformAvailableMinor(): Promise<bigint>;
  createTransfer(args: {
    amountMinor: bigint;
    destination: string;
    transferGroup: string;
    sellerPayoutId: string;
    idempotencyKey: string;
  }): Promise<{ id: string }>;
  /** The transfer already made for this payout (its `transfer_group`), if any. */
  findTransferByGroup(transferGroup: string): Promise<{ id: string; amountMinor: bigint } | null>;
}

/** Failure codes are Stripe error type/code or one of ours; never a message (PO-T14). */
export type PayoutFailureCode = string;
export const PLATFORM_BALANCE_LOW = 'platform_balance_low';

export interface PayoutRunLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface SentPayout {
  payoutId: string;
  sellerId: string;
  accountId: string;
  amountMinor: bigint;
  transferRef: string;
}

export interface FailedPayout {
  payoutId: string;
  sellerId: string;
  amountMinor: bigint;
  failureCode: PayoutFailureCode;
}

export interface SkippedSeller {
  sellerId: string;
  payableMinor: bigint;
  reasons: PayoutIneligibleReason[];
}

export interface PayoutRunResult {
  week: string;
  status: 'done' | 'paused' | 'skipped' | 'failed';
  sent: SentPayout[];
  failed: FailedPayout[];
  /** Sellers with ≥ $10 payable who were not paid, and why. */
  skipped: SkippedSeller[];
  /** Sellers stopped by `owed_overdue` (one admin bell each run, PO-T24). */
  owedOverdue: string[];
}

export interface PayoutRunDeps {
  prisma: PrismaClient;
  gateway: PayoutGateway;
  logger?: PayoutRunLogger;
  now?: Date;
}

const TX = { timeout: 30_000, maxWait: 5_000 } as const;
const STALE_RUNNING_MS = 3_600_000;
const AMOUNT_REASONS: ReadonlySet<PayoutIneligibleReason> = new Set([
  'below_minimum',
  'nothing_to_pay',
]);

function weekKey(week: Date): string {
  return week.toISOString().slice(0, 10);
}

function failureCodeOf(err: unknown): PayoutFailureCode {
  if (typeof err === 'object' && err !== null) {
    const e = err as { code?: unknown; rawType?: unknown; type?: unknown; name?: unknown };
    for (const v of [e.code, e.rawType, e.type, e.name]) {
      if (typeof v === 'string' && v.length > 0) return v.slice(0, 64);
    }
  }
  return 'unknown_error';
}

/**
 * Claims the week (PO-T12): a new row, or a `failed` / `paused` / stale `running` one. A `done`
 * week is never claimed again, so a second run sends nothing new (PO-T34).
 */
export async function claimPayoutRun(
  prisma: PrismaClient,
  week: Date,
  now: Date,
): Promise<boolean> {
  const stale = new Date(now.getTime() - STALE_RUNNING_MS);
  const rows = await prisma.$queryRaw<Array<{ week: Date }>>(Prisma.sql`
    INSERT INTO "payment"."payout_run" ("week", "status", "started_at")
    VALUES (${week}::date, 'running'::"payment"."PayoutRunStatus", ${now})
    ON CONFLICT ("week") DO UPDATE SET
      "status" = 'running'::"payment"."PayoutRunStatus",
      "started_at" = EXCLUDED."started_at",
      "finished_at" = NULL,
      "error_code" = NULL
    WHERE "payment"."payout_run"."status" IN ('failed', 'paused')
       OR ("payment"."payout_run"."status" = 'running' AND "payment"."payout_run"."started_at" < ${stale})
    RETURNING "week"`);
  return rows.length > 0;
}

async function finishRun(
  prisma: PrismaClient,
  week: Date,
  status: 'done' | 'paused' | 'failed',
  skipped: SkippedSeller[],
  errorCode: string | null,
  now: Date,
): Promise<void> {
  const [sent, failed] = await Promise.all([
    prisma.sellerPayout.aggregate({
      where: { runWeek: week, method: 'stripe_transfer', status: { in: ['sent', 'reversed'] } },
      _count: { _all: true },
      _sum: { amountMinor: true },
    }),
    prisma.sellerPayout.count({ where: { runWeek: week, status: 'failed' } }),
  ]);
  await prisma.payoutRun.update({
    where: { week },
    data: {
      status,
      finishedAt: now,
      sellersPaid: sent._count._all,
      totalMinor: sent._sum.amountMinor ?? 0n,
      skipped: skipped.length,
      // Why each seller was skipped, for the admin run page (P3).
      skippedDetail: skipped.map((s) => ({
        sellerId: s.sellerId,
        payableMinor: Number(s.payableMinor),
        reasons: s.reasons,
      })),
      failed,
      errorCode,
    },
  });
}

/** Marks a row sent and posts the transfer journal, once (PO-T6, PO-T14). */
async function markSent(
  prisma: PrismaClient,
  payoutId: string,
  transferRef: string,
  now: Date,
): Promise<SentPayout | null> {
  return prisma.$transaction(async (tx) => {
    const row = await tx.sellerPayout.findUnique({ where: { id: payoutId } });
    if (!row || row.status === 'sent' || row.status === 'reversed') return null;
    await postJournal(tx, {
      ...payoutTransferJournal(row.id, row.sellerId, row.amountMinor),
      description: `Stripe transfer ${transferRef}`.slice(0, 200),
    });
    await tx.sellerPayout.update({
      where: { id: row.id },
      data: { status: 'sent', stripeTransferRef: transferRef, failureCode: null, updatedAt: now },
    });
    const seller = await tx.seller.findUnique({
      where: { id: row.sellerId },
      select: { accountId: true },
    });
    return {
      payoutId: row.id,
      sellerId: row.sellerId,
      accountId: seller?.accountId ?? '',
      amountMinor: row.amountMinor,
      transferRef,
    };
  }, TX);
}

async function markFailed(
  prisma: PrismaClient,
  payoutId: string,
  code: PayoutFailureCode,
  now: Date,
): Promise<void> {
  await prisma.sellerPayout.updateMany({
    where: { id: payoutId, status: { in: ['pending', 'failed'] } },
    data: { status: 'failed', failureCode: code, updatedAt: now },
  });
}

/**
 * Sends one open row (new, pending after a crash, or failed). A `pending` or `failed` row first
 * asks Stripe for a transfer of this payout, so a crash after Stripe never pays twice; then the
 * same idempotency key is used (PO-T14, PO-T16).
 */
async function sendRow(
  deps: Required<Pick<PayoutRunDeps, 'prisma' | 'gateway'>> & { logger?: PayoutRunLogger },
  row: { id: string; sellerId: string; amountMinor: bigint; idempotencyKey: string },
  destination: string,
  now: Date,
): Promise<{ sent: SentPayout | null; failed: FailedPayout | null }> {
  try {
    const existing = await deps.gateway.findTransferByGroup(row.id);
    const transfer =
      existing ??
      (await deps.gateway.createTransfer({
        amountMinor: row.amountMinor,
        destination,
        transferGroup: row.id,
        sellerPayoutId: row.id,
        idempotencyKey: row.idempotencyKey,
      }));
    const sent = await markSent(deps.prisma, row.id, transfer.id, now);
    deps.logger?.info(
      {
        payoutId: row.id,
        sellerId: row.sellerId,
        amountMinor: Number(row.amountMinor),
        transferRef: transfer.id,
      },
      'payout transfer sent',
    );
    return { sent, failed: null };
  } catch (err: unknown) {
    const code = failureCodeOf(err);
    await markFailed(deps.prisma, row.id, code, now);
    deps.logger?.warn(
      {
        payoutId: row.id,
        sellerId: row.sellerId,
        amountMinor: Number(row.amountMinor),
        errorCode: code,
      },
      'payout transfer failed',
    );
    return {
      sent: null,
      failed: {
        payoutId: row.id,
        sellerId: row.sellerId,
        amountMinor: row.amountMinor,
        failureCode: code,
      },
    };
  }
}

/** Every seller that has a `seller_available` account, the oldest last payout first (PO-T13). */
async function candidateSellers(prisma: PrismaClient): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ seller_id: string }>>(Prisma.sql`
    SELECT s."id"::text AS seller_id
    FROM "ledger"."account" a
    JOIN "seller"."seller" s ON s."id"::text = substring(a."code" from 18)
    LEFT JOIN LATERAL (
      SELECT max(p."created_at") AS last_paid
      FROM "payment"."seller_payout" p
      WHERE p."seller_id" = s."id" AND p."status" IN ('sent', 'reversed')
    ) lp ON true
    WHERE a."code" LIKE 'seller_available:%'
    ORDER BY lp.last_paid ASC NULLS FIRST, s."id" ASC`);
  return rows.map((r) => r.seller_id);
}

interface Budget {
  remaining: bigint;
}

type OpenRow = Parameters<typeof sendRow>[1] & { status: string };

/**
 * A refund or chargeback after the row was written may have taken money it promised. The row then
 * gets the amount the balance still covers and a new key (Stripe refuses an old key with another
 * amount), or waits when that is less than the minimum. `gone`: another run closed the row.
 */
async function coverRow(
  deps: PayoutRunDeps & { gateway: PayoutGateway },
  row: OpenRow,
  now: Date,
): Promise<{ row: OpenRow } | { wait: PayoutIneligibleReason; payableMinor: bigint } | 'gone'> {
  // Already transferred before a crash: only the journal is missing, whatever the balance is now.
  if ((await deps.gateway.findTransferByGroup(row.id)) !== null) return { row };
  return deps.prisma.$transaction(async (tx) => {
    await lockSellerPayouts(tx, row.sellerId);
    const current = await tx.sellerPayout.findUnique({ where: { id: row.id } });
    if (!current || (current.status !== 'pending' && current.status !== 'failed')) return 'gone';
    const state = await loadSellerPayoutState(tx, row.sellerId, now);
    if (!state) return 'gone';
    // Every open row is already taken off here, so below 0 means the rows promise too much.
    const { payableMinor } = payoutEligibility(state.eligibility);
    if (payableMinor >= 0n) return { row: current };
    const amountMinor = current.amountMinor + payableMinor;
    if (amountMinor < BigInt(PAYOUT_MINIMUM_MINOR)) {
      const wait = amountMinor <= 0n ? 'nothing_to_pay' : 'below_minimum';
      return { wait, payableMinor: amountMinor };
    }
    const lowered = await tx.sellerPayout.update({
      where: { id: row.id },
      data: { amountMinor, idempotencyKey: `payout:${row.id}:${amountMinor}`, updatedAt: now },
    });
    deps.logger?.warn(
      {
        payoutId: row.id,
        sellerId: row.sellerId,
        fromMinor: Number(current.amountMinor),
        amountMinor: Number(amountMinor),
      },
      'payout lowered to what the balance still covers',
    );
    return { row: lowered };
  }, TX);
}

/** Open rows first: earlier failures and crashed sends (PO-T16). */
async function retryOpenRows(
  deps: PayoutRunDeps & { gateway: PayoutGateway },
  budget: Budget,
  result: PayoutRunResult,
  now: Date,
  onlyWeek?: Date,
): Promise<void> {
  const open = await deps.prisma.sellerPayout.findMany({
    where: {
      method: 'stripe_transfer',
      status: { in: ['pending', 'failed'] },
      ...(onlyWeek ? { runWeek: onlyWeek } : {}),
    },
    orderBy: { createdAt: 'asc' },
  });
  for (const openRow of open) {
    let row: OpenRow = openRow;
    const state = await deps.prisma.$transaction(
      (tx) => loadSellerPayoutState(tx, row.sellerId, now),
      TX,
    );
    if (!state || !state.stripeAccountRef) {
      result.skipped.push({
        sellerId: row.sellerId,
        payableMinor: row.amountMinor,
        reasons: ['stripe_not_ready'],
      });
      continue;
    }
    // Only the stop reasons count here; the amount is checked by `coverRow`.
    const reasons = payoutEligibility(state.eligibility).reasons.filter(
      (r) => !AMOUNT_REASONS.has(r),
    );
    if (reasons.length > 0) {
      result.skipped.push({ sellerId: row.sellerId, payableMinor: row.amountMinor, reasons });
      continue;
    }
    try {
      const covered = await coverRow(deps, row, now);
      if (covered === 'gone') continue;
      if ('wait' in covered) {
        const { wait, payableMinor } = covered;
        result.skipped.push({ sellerId: row.sellerId, payableMinor, reasons: [wait] });
        continue;
      }
      row = covered.row;
    } catch (err: unknown) {
      const failureCode = failureCodeOf(err);
      await markFailed(deps.prisma, row.id, failureCode, now);
      result.failed.push({
        payoutId: row.id,
        sellerId: row.sellerId,
        amountMinor: row.amountMinor,
        failureCode,
      });
      continue;
    }
    if (row.status === 'failed' && row.amountMinor > budget.remaining) {
      await markFailed(deps.prisma, row.id, PLATFORM_BALANCE_LOW, now);
      result.failed.push({
        payoutId: row.id,
        sellerId: row.sellerId,
        amountMinor: row.amountMinor,
        failureCode: PLATFORM_BALANCE_LOW,
      });
      continue;
    }
    const r = await sendRow({ ...deps, gateway: deps.gateway }, row, state.stripeAccountRef, now);
    if (r.sent) {
      result.sent.push(r.sent);
      budget.remaining -= row.amountMinor;
    }
    if (r.failed) result.failed.push(r.failed);
  }
}

/**
 * Pays one seller in this run (PO-T14): in one transaction, under the seller lock, re-check
 * eligibility, settle what they owe (owed offset) and write a `pending` row; then call Stripe.
 */
async function paySeller(
  deps: PayoutRunDeps & { gateway: PayoutGateway },
  sellerId: string,
  week: Date,
  budget: Budget,
  result: PayoutRunResult,
  now: Date,
): Promise<void> {
  const prepared = await deps.prisma.$transaction(async (tx) => {
    await lockSellerPayouts(tx, sellerId);
    const state = await loadSellerPayoutState(tx, sellerId, now);
    if (!state) return null;
    const e = payoutEligibility(state.eligibility);
    if (!e.eligible || !state.stripeAccountRef) {
      return { kind: 'skip' as const, e, state };
    }
    const already = await tx.sellerPayout.findFirst({
      where: { runWeek: week, sellerId, method: 'stripe_transfer' },
      select: { id: true },
    });
    if (already) return null;

    const payoutId = randomUUID();
    const amountMinor = e.payableMinor;
    const lowBalance = amountMinor > budget.remaining;
    await tx.sellerPayout.create({
      data: {
        id: payoutId,
        runWeek: week,
        sellerId,
        method: 'stripe_transfer',
        amountMinor,
        status: lowBalance ? 'failed' : 'pending',
        failureCode: lowBalance ? PLATFORM_BALANCE_LOW : null,
        idempotencyKey: `payout:${payoutId}`,
      },
    });
    // Owed money is settled first (PO-T5): eligible means owed ≤ available, so all of it.
    const owed = state.balances.owedMinor;
    if (owed > 0n) {
      await postJournal(tx, owedOffsetJournal(payoutId, sellerId, owed));
      await refreshOwedSince(tx, sellerId, now);
    }
    return {
      kind: 'pay' as const,
      row: { id: payoutId, sellerId, amountMinor, idempotencyKey: `payout:${payoutId}` },
      destination: state.stripeAccountRef,
      lowBalance,
    };
  }, TX);

  if (!prepared) return;
  if (prepared.kind === 'skip') {
    if (prepared.e.reasons.includes('owed_overdue')) result.owedOverdue.push(sellerId);
    const onlyAmount = prepared.e.reasons.every((r) => AMOUNT_REASONS.has(r));
    if (!onlyAmount) {
      result.skipped.push({
        sellerId,
        payableMinor: prepared.e.payableMinor,
        reasons: prepared.e.reasons,
      });
    }
    return;
  }
  if (prepared.lowBalance) {
    result.failed.push({
      payoutId: prepared.row.id,
      sellerId,
      amountMinor: prepared.row.amountMinor,
      failureCode: PLATFORM_BALANCE_LOW,
    });
    return;
  }
  const r = await sendRow(
    { ...deps, gateway: deps.gateway },
    prepared.row,
    prepared.destination,
    now,
  );
  if (r.sent) {
    result.sent.push(r.sent);
    budget.remaining -= prepared.row.amountMinor;
  }
  if (r.failed) result.failed.push(r.failed);
}

/**
 * The weekly run (PO-T12 – PO-T16). Safe to call again: a `done` week is skipped; open rows are
 * retried with their own idempotency key. The pause switch stops all transfers (status `paused`).
 */
export async function runPayoutWeek(
  deps: PayoutRunDeps & { week?: Date },
): Promise<PayoutRunResult> {
  const now = deps.now ?? new Date();
  const week = deps.week ?? payoutWeekOf(now);
  const result: PayoutRunResult = {
    week: weekKey(week),
    status: 'skipped',
    sent: [],
    failed: [],
    skipped: [],
    owedOverdue: [],
  };
  if (!(await claimPayoutRun(deps.prisma, week, now))) {
    deps.logger?.info({ week: result.week }, 'payout run already done or running');
    return result;
  }

  try {
    const control = await deps.prisma.payoutControl.findUnique({ where: { id: 1 } });
    if (control?.paused) {
      await finishRun(deps.prisma, week, 'paused', [], null, now);
      result.status = 'paused';
      deps.logger?.info({ week: result.week }, 'payout run paused');
      return result;
    }

    const budget: Budget = { remaining: await deps.gateway.platformAvailableMinor() };
    await retryOpenRows(deps, budget, result, now);
    for (const sellerId of await candidateSellers(deps.prisma)) {
      await paySeller(deps, sellerId, week, budget, result, now);
    }
    await finishRun(deps.prisma, week, 'done', result.skipped, null, now);
    result.status = 'done';
    deps.logger?.info(
      {
        week: result.week,
        sent: result.sent.length,
        failed: result.failed.length,
        skipped: result.skipped.length,
      },
      'payout run done',
    );
    return result;
  } catch (err: unknown) {
    const code = failureCodeOf(err);
    await finishRun(deps.prisma, week, 'failed', result.skipped, code, now).catch(() => {});
    result.status = 'failed';
    deps.logger?.warn({ week: result.week, errorCode: code }, 'payout run failed');
    throw err;
  }
}

/** Admin "Retry failed" and the CLI (PO-T16): the open rows of one week, nothing new. */
export async function retryFailedPayouts(
  deps: PayoutRunDeps & { week: Date },
): Promise<PayoutRunResult> {
  const now = deps.now ?? new Date();
  const result: PayoutRunResult = {
    week: weekKey(deps.week),
    status: 'done',
    sent: [],
    failed: [],
    skipped: [],
    owedOverdue: [],
  };
  const control = await deps.prisma.payoutControl.findUnique({ where: { id: 1 } });
  if (control?.paused) {
    result.status = 'paused';
    return result;
  }
  const budget: Budget = { remaining: await deps.gateway.platformAvailableMinor() };
  await retryOpenRows(deps, budget, result, now, deps.week);
  const failed = await deps.prisma.sellerPayout.count({
    where: { runWeek: deps.week, status: 'failed' },
  });
  const sent = await deps.prisma.sellerPayout.aggregate({
    where: { runWeek: deps.week, method: 'stripe_transfer', status: { in: ['sent', 'reversed'] } },
    _count: { _all: true },
    _sum: { amountMinor: true },
  });
  await deps.prisma.payoutRun.updateMany({
    where: { week: deps.week, status: { not: 'running' } },
    data: { failed, sellersPaid: sent._count._all, totalMinor: sent._sum.amountMinor ?? 0n },
  });
  return result;
}
