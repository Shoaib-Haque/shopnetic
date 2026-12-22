import { POINTS_EXPIRY_MONTHS, POINTS_MIN_BALANCE } from '@shopnetic/contracts';
import { Prisma, type PointsEntryKind } from '@shopnetic/db';
import { pointsJournal } from '../ledger/journals.js';
import { postJournal, type LedgerTx } from '../ledger/ledger.js';
import { PARTIAL_REFUND } from '../operations/partial-refund.js';

/**
 * Loyalty points (plan/34 section 12, C6a). 100 points = $1, so 1 point = 1 minor unit.
 *
 * Every change runs in the caller's transaction and locks the buyer's points account last, so it
 * can join any order or payment transaction. Invariant: `points_account.balance` = the sum of the
 * buyer's entries = the `remaining` of their batches.
 */

export type PointsErrorCode = 'POINTS_CHANGED' | 'POINTS_INSUFFICIENT' | 'CHECKIN_DONE';

export class PointsError extends Error {
  constructor(
    readonly code: PointsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PointsError';
  }
}

/** CP-D43: one point per whole dollar the buyer paid for the items. */
export function pointsForPaidItems(paidItemsMinor: bigint): number {
  return paidItemsMinor > 0n ? Number(paidItemsMinor / 100n) : 0;
}

export function batchExpiry(from: Date): Date {
  const out = new Date(from);
  out.setUTCMonth(out.getUTCMonth() + POINTS_EXPIRY_MONTHS);
  return out;
}

/** Creates the account when missing, then locks it. Returns the balance. */
export async function lockPointsAccount(tx: LedgerTx, accountId: string): Promise<number> {
  await tx.$executeRaw(
    Prisma.sql`INSERT INTO "promotion"."points_account" ("account_id") VALUES (${accountId}::uuid)
               ON CONFLICT ("account_id") DO NOTHING`,
  );
  const rows = await tx.$queryRaw<{ balance: number }[]>(
    Prisma.sql`SELECT "balance" FROM "promotion"."points_account"
               WHERE "account_id" = ${accountId}::uuid FOR UPDATE`,
  );
  return rows[0]?.balance ?? 0;
}

export async function changeBalance(tx: LedgerTx, accountId: string, delta: number): Promise<void> {
  await tx.pointsAccount.update({
    where: { accountId },
    data: { balance: { increment: delta } },
  });
}

interface NewBatch {
  accountId: string;
  kind: Extract<PointsEntryKind, 'earn' | 'adjust' | 'checkin'>;
  points: number;
  now: Date;
  orderId?: string | null;
  subOrderId?: string | null;
  staffAccountId?: string | null;
  reason?: string | null;
}

/** Adds a batch of new points; the account must be locked. */
export async function addBatch(tx: LedgerTx, batch: NewBatch): Promise<string> {
  const entry = await tx.pointsEntry.create({
    data: {
      accountId: batch.accountId,
      kind: batch.kind,
      points: batch.points,
      orderId: batch.orderId ?? null,
      subOrderId: batch.subOrderId ?? null,
      staffAccountId: batch.staffAccountId ?? null,
      reason: batch.reason ?? null,
      expiresAt: batchExpiry(batch.now),
      remaining: batch.points,
    },
  });
  await changeBalance(tx, batch.accountId, batch.points);
  return entry.id;
}

/**
 * Takes `points` from the batches that expire first (CP-D45) and books them on `entryId`.
 * The account must be locked and hold enough points.
 */
async function takeOldestFirst(
  tx: LedgerTx,
  accountId: string,
  entryId: string,
  points: number,
  now: Date,
): Promise<void> {
  const batches = await tx.pointsEntry.findMany({
    where: { accountId, remaining: { gt: 0 }, expiresAt: { gt: now } },
    orderBy: [{ expiresAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, remaining: true },
  });
  let left = points;
  for (const b of batches) {
    if (left === 0) break;
    const take = Math.min(left, b.remaining ?? 0);
    if (take <= 0) continue;
    await tx.pointsEntry.update({
      where: { id: b.id },
      data: { remaining: { decrement: take } },
    });
    await tx.pointsAllocation.create({ data: { entryId, batchId: b.id, points: take } });
    left -= take;
  }
  if (left > 0) {
    throw new PointsError('POINTS_INSUFFICIENT', 'Not enough unexpired points');
  }
}

/**
 * Items the buyer paid and keeps at the moment points are given: without boxes that never arrived
 * and without items returned before (plan/50 SH3: the first box can come back while the last one is
 * on its way). `earnedAt`: `null` = now.
 */
async function keptPaidItems(
  tx: LedgerTx,
  subOrderId: string,
  paid: { itemsSubtotalMinor: bigint; platformDiscountMinor: bigint; sellerDiscountMinor: bigint },
  earnedAt: Date | null,
): Promise<bigint> {
  const gone = await tx.paymentRefund.aggregate({
    where: {
      subOrderId,
      OR: [
        // Counted from the moment it is written: the bank only decides when the money arrives.
        { parcelId: { not: null } },
        // plan/51 DG-T46: like a box, a refund of digital units counts once written.
        { digital: true },
        {
          returnId: { not: null },
          status: 'succeeded',
          ...(earnedAt === null ? {} : { succeededAt: { lte: earnedAt } }),
        },
      ],
    },
    _sum: { itemsMinor: true },
  });
  const items = paid.itemsSubtotalMinor - paid.platformDiscountMinor - paid.sellerDiscountMinor;
  const kept = items - (gone._sum.itemsMinor ?? 0n);
  return kept > 0n ? kept : 0n;
}

/**
 * LP2: points for a delivered parcel, once (unique per sub-order). Items paid = items − all item
 * discounts (points included). No points for shipping or tax. Returns the points given.
 */
export async function earnPointsForParcel(
  tx: LedgerTx,
  subOrderId: string,
  now: Date = new Date(),
): Promise<number> {
  const done = await tx.pointsEntry.findUnique({
    where: { kind_subOrderId: { kind: 'earn', subOrderId } },
    select: { points: true },
  });
  if (done) return 0;
  const sub = await tx.subOrder.findUnique({
    where: { id: subOrderId },
    select: {
      orderId: true,
      itemsSubtotalMinor: true,
      platformDiscountMinor: true,
      sellerDiscountMinor: true,
      order: { select: { accountId: true } },
    },
  });
  if (!sub) return 0;
  const points = pointsForPaidItems(await keptPaidItems(tx, subOrderId, sub, null));
  if (points === 0) return 0;
  const accountId = sub.order.accountId;
  await lockPointsAccount(tx, accountId);
  const entryId = await addBatch(tx, {
    accountId,
    kind: 'earn',
    points,
    now,
    orderId: sub.orderId,
    subOrderId,
  });
  await postJournal(tx, pointsJournal('points_earn', entryId, BigInt(points)));
  return points;
}

/**
 * LP3, CP-D48: a refunded delivered parcel loses what is left of its points; the balance never
 * goes below 0. Returns the points taken back.
 */
export async function reverseEarnedPoints(tx: LedgerTx, subOrderId: string): Promise<number> {
  const earn = await tx.pointsEntry.findUnique({
    where: { kind_subOrderId: { kind: 'earn', subOrderId } },
  });
  if (!earn) return 0;
  await lockPointsAccount(tx, earn.accountId);
  const already = await tx.pointsEntry.findUnique({
    where: { kind_subOrderId: { kind: 'earn_reversed', subOrderId } },
    select: { id: true },
  });
  if (already) return 0;
  const batch = await tx.pointsEntry.findUniqueOrThrow({
    where: { id: earn.id },
    select: { remaining: true },
  });
  const left = batch.remaining ?? 0;
  if (left === 0) return 0;
  const entry = await tx.pointsEntry.create({
    data: {
      accountId: earn.accountId,
      kind: 'earn_reversed',
      points: -left,
      orderId: earn.orderId,
      subOrderId,
    },
  });
  await tx.pointsEntry.update({ where: { id: earn.id }, data: { remaining: 0 } });
  await tx.pointsAllocation.create({ data: { entryId: entry.id, batchId: earn.id, points: left } });
  await changeBalance(tx, earn.accountId, -left);
  await postJournal(tx, pointsJournal('points_earn_reversal', entry.id, BigInt(-left)));
  return left;
}

export interface ParcelPoints {
  subOrderId: string;
  points: number;
}

/**
 * LP4: commits the points of a new order, one spend per parcel, under the account lock.
 * `PointsError('POINTS_CHANGED')` when the balance no longer covers them. No journal: the
 * points leave the liability when the parcel is paid (sale journal).
 */
export async function spendPointsAtPlacement(
  tx: LedgerTx,
  accountId: string,
  orderId: string,
  parcels: ParcelPoints[],
  now: Date = new Date(),
): Promise<void> {
  const used = parcels.filter((p) => p.points > 0);
  const total = used.reduce((s, p) => s + p.points, 0);
  if (total === 0) return;
  const balance = await lockPointsAccount(tx, accountId);
  if (balance < total || balance < POINTS_MIN_BALANCE) {
    throw new PointsError('POINTS_CHANGED', 'The points balance changed');
  }
  try {
    for (const p of used) {
      const entry = await tx.pointsEntry.create({
        data: {
          accountId,
          kind: 'spend',
          points: -p.points,
          orderId,
          subOrderId: p.subOrderId,
        },
      });
      await takeOldestFirst(tx, accountId, entry.id, p.points, now);
      await changeBalance(tx, accountId, -p.points);
    }
  } catch (err) {
    // Expired batches not yet swept can make the balance look bigger than what is usable.
    if (err instanceof PointsError) throw new PointsError('POINTS_CHANGED', err.message);
    throw err;
  }
}

/**
 * LP5, CP-D49: the points used on a cancelled, returned or refunded parcel go back to the
 * batches they came from, with their dates. Once per parcel. Returns the points given back.
 */
export async function returnSpentPoints(tx: LedgerTx, subOrderId: string): Promise<number> {
  const spend = await tx.pointsEntry.findUnique({
    where: { kind_subOrderId: { kind: 'spend', subOrderId } },
    include: { allocations: true },
  });
  if (!spend) return 0;
  await lockPointsAccount(tx, spend.accountId);
  const already = await tx.pointsEntry.findUnique({
    where: { kind_subOrderId: { kind: 'spend_reversed', subOrderId } },
    select: { id: true },
  });
  if (already) return 0;
  const points = -spend.points;
  await tx.pointsEntry.create({
    data: {
      accountId: spend.accountId,
      kind: 'spend_reversed',
      points,
      orderId: spend.orderId,
      subOrderId,
    },
  });
  for (const a of spend.allocations) {
    await tx.pointsEntry.update({
      where: { id: a.batchId },
      data: { remaining: { increment: a.points } },
    });
  }
  await changeBalance(tx, spend.accountId, points);
  return points;
}

export interface PointsAdjustment {
  accountId: string;
  /** Signed, not 0. */
  points: number;
  staffAccountId: string;
  reason: string;
}

/**
 * LP8: a manual change by staff. Adding makes a new batch; removing takes the oldest points
 * first and never more than the balance. Returns the entry id.
 */
export async function adjustPoints(
  tx: LedgerTx,
  input: PointsAdjustment,
  now: Date = new Date(),
): Promise<string> {
  if (!Number.isInteger(input.points) || input.points === 0) {
    throw new PointsError('POINTS_INSUFFICIENT', 'An adjustment needs a whole number of points');
  }
  const balance = await lockPointsAccount(tx, input.accountId);
  let entryId: string;
  if (input.points > 0) {
    entryId = await addBatch(tx, {
      accountId: input.accountId,
      kind: 'adjust',
      points: input.points,
      now,
      staffAccountId: input.staffAccountId,
      reason: input.reason,
    });
  } else {
    const take = -input.points;
    if (take > balance) {
      throw new PointsError('POINTS_INSUFFICIENT', 'The buyer does not have that many points');
    }
    const entry = await tx.pointsEntry.create({
      data: {
        accountId: input.accountId,
        kind: 'adjust',
        points: input.points,
        staffAccountId: input.staffAccountId,
        reason: input.reason,
      },
    });
    entryId = entry.id;
    await takeOldestFirst(tx, input.accountId, entryId, take, now);
    await changeBalance(tx, input.accountId, input.points);
  }
  await postJournal(tx, pointsJournal('points_adjust', entryId, BigInt(input.points)));
  return entryId;
}

/** Usable balance: points in batches that have not expired (expired ones wait for the sweep). */
export async function usablePoints(
  db: Pick<LedgerTx, 'pointsEntry'>,
  accountId: string,
  now: Date = new Date(),
): Promise<number> {
  const sum = await db.pointsEntry.aggregate({
    where: { accountId, remaining: { gt: 0 }, expiresAt: { gt: now } },
    _sum: { remaining: true },
  });
  return sum._sum.remaining ?? 0;
}

// ─── Return refunds (plan/47 RT-T11) ────────────────────────────────────────
// Rows carry `refund_id` and no `sub_order_id`, so several returns of one parcel each get one.

async function partialRefundIds(tx: LedgerTx, subOrderId: string): Promise<string[]> {
  const rows = await tx.paymentRefund.findMany({
    where: { subOrderId, ...PARTIAL_REFUND },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * Gives back `points` of the points spent on the parcel for one return refund. They go back to
 * the batches the spend took them from, in allocation order, after what earlier returns gave
 * back. Never more than was spent. Returns the points given back.
 */
export async function returnSpentPointsForRefund(
  tx: LedgerTx,
  subOrderId: string,
  refundId: string,
  points: number,
): Promise<number> {
  if (points <= 0) return 0;
  const spend = await tx.pointsEntry.findUnique({
    where: { kind_subOrderId: { kind: 'spend', subOrderId } },
    include: { allocations: { orderBy: { id: 'asc' } } },
  });
  if (!spend) return 0;
  await lockPointsAccount(tx, spend.accountId);
  const done = await tx.pointsEntry.findUnique({
    where: { kind_refundId: { kind: 'spend_reversed', refundId } },
    select: { id: true },
  });
  if (done) return 0;
  const whole = await tx.pointsEntry.findUnique({
    where: { kind_subOrderId: { kind: 'spend_reversed', subOrderId } },
    select: { id: true },
  });
  if (whole) return 0;
  const earlier = await tx.pointsEntry.aggregate({
    where: { kind: 'spend_reversed', refundId: { in: await partialRefundIds(tx, subOrderId) } },
    _sum: { points: true },
  });
  const spent = -spend.points;
  let skip = earlier._sum.points ?? 0;
  const give = Math.min(points, spent - skip);
  if (give <= 0) return 0;
  await tx.pointsEntry.create({
    data: {
      accountId: spend.accountId,
      kind: 'spend_reversed',
      points: give,
      orderId: spend.orderId,
      refundId,
    },
  });
  let left = give;
  for (const a of spend.allocations) {
    if (left === 0) break;
    const room = a.points - Math.min(skip, a.points);
    skip = Math.max(0, skip - a.points);
    const put = Math.min(room, left);
    if (put <= 0) continue;
    await tx.pointsEntry.update({
      where: { id: a.batchId },
      data: { remaining: { increment: put } },
    });
    left -= put;
  }
  await changeBalance(tx, spend.accountId, give);
  return give;
}

/**
 * Takes back the points the parcel earned in the share of the returned items (CP-D48: only what
 * is left of that batch, so the balance never goes below 0). The share is cumulative over the
 * returns since the points were given, out of the items the points were given for.
 */
export async function reverseEarnedPointsForRefund(
  tx: LedgerTx,
  subOrderId: string,
  refundId: string,
): Promise<number> {
  const earn = await tx.pointsEntry.findUnique({
    where: { kind_subOrderId: { kind: 'earn', subOrderId } },
  });
  if (!earn) return 0;
  const sub = await tx.subOrder.findUniqueOrThrow({
    where: { id: subOrderId },
    select: { itemsSubtotalMinor: true, platformDiscountMinor: true, sellerDiscountMinor: true },
  });
  const base = await keptPaidItems(tx, subOrderId, sub, earn.createdAt);
  if (base <= 0n) return 0;
  await lockPointsAccount(tx, earn.accountId);
  const done = await tx.pointsEntry.findUnique({
    where: { kind_refundId: { kind: 'earn_reversed', refundId } },
    select: { id: true },
  });
  if (done) return 0;
  const whole = await tx.pointsEntry.findUnique({
    where: { kind_subOrderId: { kind: 'earn_reversed', subOrderId } },
    select: { id: true },
  });
  if (whole) return 0;
  const earlier = await tx.pointsEntry.aggregate({
    where: { kind: 'earn_reversed', refundId: { in: await partialRefundIds(tx, subOrderId) } },
    _sum: { points: true },
  });
  const returned = await tx.paymentRefund.aggregate({
    where: {
      subOrderId,
      returnId: { not: null },
      status: 'succeeded',
      succeededAt: { gt: earn.createdAt },
    },
    _sum: { itemsMinor: true },
  });
  const returnedMinor = returned._sum.itemsMinor ?? 0n;
  const cumulative = returnedMinor >= base ? base : returnedMinor;
  const target = Number((BigInt(earn.points) * cumulative) / base);
  const want = target + (earlier._sum.points ?? 0);
  const batch = await tx.pointsEntry.findUniqueOrThrow({
    where: { id: earn.id },
    select: { remaining: true },
  });
  const take = Math.min(want, batch.remaining ?? 0);
  if (take <= 0) return 0;
  const entry = await tx.pointsEntry.create({
    data: {
      accountId: earn.accountId,
      kind: 'earn_reversed',
      points: -take,
      orderId: earn.orderId,
      refundId,
    },
  });
  await tx.pointsEntry.update({ where: { id: earn.id }, data: { remaining: { decrement: take } } });
  await tx.pointsAllocation.create({ data: { entryId: entry.id, batchId: earn.id, points: take } });
  await changeBalance(tx, earn.accountId, -take);
  await postJournal(tx, pointsJournal('points_earn_reversal', entry.id, BigInt(-take)));
  return take;
}
