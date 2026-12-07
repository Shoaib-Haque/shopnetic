import { Prisma } from '@shopnetic/db';
import { reserveHoldJournal, reserveReleaseJournal } from '../ledger/journals.js';
import { postJournal, type LedgerTx } from '../ledger/ledger.js';

const DAY_MS = 86_400_000;

/** Reserve share of a release, rounded down in the seller's favour (plan/45 PO-T3). */
export function reserveAmount(releasedMinor: bigint, percent: number): bigint {
  if (releasedMinor <= 0n || percent <= 0) return 0n;
  return (releasedMinor * BigInt(percent)) / 100n;
}

export interface HeldReserve {
  holdId: string;
  amountMinor: bigint;
  releaseAt: Date;
}

/**
 * Called in the escrow-release transaction right after the release journal (PO-T3): when the
 * seller has a reserve setting, hold that share and post `reserve_hold`. At most one slice per
 * parcel; a repeat does nothing. The setting at release time counts; later changes do not touch
 * slices already held.
 */
export async function holdReserveOnRelease(
  tx: LedgerTx,
  args: { sellerId: string; subOrderId: string; releasedMinor: bigint; now: Date },
): Promise<HeldReserve | null> {
  const setting = await tx.sellerPayoutSetting.findUnique({
    where: { sellerId: args.sellerId },
    select: { reservePercent: true, reserveDays: true },
  });
  if (!setting || setting.reservePercent <= 0 || setting.reserveDays === null) return null;
  const amountMinor = reserveAmount(args.releasedMinor, setting.reservePercent);
  if (amountMinor <= 0n) return null;

  const existing = await tx.reserveHold.findUnique({
    where: { subOrderId: args.subOrderId },
    select: { id: true },
  });
  if (existing) return null;

  const releaseAt = new Date(args.now.getTime() + setting.reserveDays * DAY_MS);
  const hold = await tx.reserveHold.create({
    data: {
      sellerId: args.sellerId,
      subOrderId: args.subOrderId,
      amountMinor,
      releaseAt,
    },
    select: { id: true },
  });
  await postJournal(tx, reserveHoldJournal(hold.id, args.sellerId, amountMinor));
  return { holdId: hold.id, amountMinor, releaseAt };
}

/**
 * Moves one due slice back to available (PO-T4). Locks the row; `false` when it is not due or was
 * already released (a parallel run got it first).
 */
export async function releaseReserveHold(
  tx: LedgerTx,
  holdId: string,
  now: Date,
): Promise<boolean> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "payment"."reserve_hold" WHERE "id" = ${holdId}::uuid FOR UPDATE`,
  );
  const hold = await tx.reserveHold.findUnique({ where: { id: holdId } });
  if (!hold || hold.releasedAt !== null || hold.releaseAt > now) return false;
  await postJournal(tx, reserveReleaseJournal(hold.id, hold.sellerId, hold.amountMinor));
  await tx.reserveHold.update({ where: { id: hold.id }, data: { releasedAt: now } });
  return true;
}
