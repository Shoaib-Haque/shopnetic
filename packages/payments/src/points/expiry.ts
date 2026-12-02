import { pointsJournal } from '../ledger/journals.js';
import { postJournal, type LedgerTx } from '../ledger/ledger.js';
import { changeBalance, lockPointsAccount } from './points.js';

/**
 * Points expiry (plan/34 C6b EX1, EX2, CP-D45, CP-D54). A batch's unused points expire on its
 * date; the money goes back to promotion expense (Dr points_liability, Cr promotion_expense).
 */

/**
 * Expires what is left of one batch whose date has passed. Safe to run again: a batch with
 * nothing left (or not yet due) does nothing. Returns the points expired.
 */
export async function expireBatch(
  tx: LedgerTx,
  batchId: string,
  now: Date = new Date(),
): Promise<number> {
  const head = await tx.pointsEntry.findUnique({
    where: { id: batchId },
    select: { accountId: true },
  });
  if (!head) return 0;
  await lockPointsAccount(tx, head.accountId);
  const batch = await tx.pointsEntry.findUniqueOrThrow({
    where: { id: batchId },
    select: { remaining: true, expiresAt: true, orderId: true },
  });
  const left = batch.remaining ?? 0;
  if (left <= 0 || !batch.expiresAt || batch.expiresAt > now) return 0;
  await writeExpiry(tx, head.accountId, batchId, left, batch.orderId);
  return left;
}

/**
 * BM-D10: anonymize expires everything the buyer still has, due or not, one `expire` entry and
 * one `points_expire` journal per batch, so the ledger stays balanced. Returns the points expired.
 */
export async function expireAllPoints(tx: LedgerTx, accountId: string): Promise<number> {
  await lockPointsAccount(tx, accountId);
  const batches = await tx.pointsEntry.findMany({
    where: { accountId, remaining: { gt: 0 } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, remaining: true, orderId: true },
  });
  let total = 0;
  for (const b of batches) {
    const left = b.remaining ?? 0;
    if (left <= 0) continue;
    await writeExpiry(tx, accountId, b.id, left, b.orderId);
    total += left;
  }
  return total;
}

async function writeExpiry(
  tx: LedgerTx,
  accountId: string,
  batchId: string,
  left: number,
  orderId: string | null,
): Promise<void> {
  const entry = await tx.pointsEntry.create({
    data: { accountId, kind: 'expire', points: -left, orderId },
  });
  await tx.pointsEntry.update({ where: { id: batchId }, data: { remaining: 0 } });
  await tx.pointsAllocation.create({ data: { entryId: entry.id, batchId, points: left } });
  await changeBalance(tx, accountId, -left);
  await postJournal(tx, pointsJournal('points_expire', entry.id, BigInt(-left)));
}

export interface ExpiringPoints {
  points: number;
  expiresAt: Date;
}

/**
 * EX2: the next date some points expire within `days`, and how many expire on or before that
 * date's day. `null` when none do.
 */
export async function pointsExpiringSoon(
  db: Pick<LedgerTx, 'pointsEntry'>,
  accountId: string,
  days: number,
  now: Date = new Date(),
): Promise<ExpiringPoints | null> {
  const until = new Date(now.getTime() + days * 86_400_000);
  const first = await db.pointsEntry.findFirst({
    where: { accountId, remaining: { gt: 0 }, expiresAt: { gt: now, lte: until } },
    orderBy: { expiresAt: 'asc' },
    select: { expiresAt: true },
  });
  if (!first?.expiresAt) return null;
  const endOfThatDay = new Date(first.expiresAt);
  endOfThatDay.setUTCHours(23, 59, 59, 999);
  const sum = await db.pointsEntry.aggregate({
    where: { accountId, remaining: { gt: 0 }, expiresAt: { gt: now, lte: endOfThatDay } },
    _sum: { remaining: true },
  });
  const points = sum._sum.remaining ?? 0;
  return points > 0 ? { points, expiresAt: first.expiresAt } : null;
}
