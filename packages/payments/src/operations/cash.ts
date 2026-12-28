import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { cashHandinJournal, codSaleJournal, commissionJournal } from '../ledger/journals.js';
import { postJournal, type LedgerTx } from '../ledger/ledger.js';
import { lockParcel, postAll, recordResult } from './common.js';
import { assertPartNotHeld } from './order-hold.js';
import { PaymentError } from './types.js';

/**
 * The cash a cash-on-delivery parcel takes at the door: its total less the wallet part paid at
 * placement (plan/47 RT4). 0 when the wallet paid it all: the parcel is then delivered with the
 * buyer's code, like a card parcel.
 */
export function cashDueMinor(parcel: { totalMinor: bigint; walletPaidMinor: bigint }): bigint {
  const due = parcel.totalMinor - parcel.walletPaidMinor;
  return due > 0n ? due : 0n;
}

/**
 * The exact cash of one parcel, in the transaction that delivers it (plan/42 section 3). Money that
 * cannot be posted is not taken: the delivery then fails as a whole.
 */
export async function collectCash(
  tx: LedgerTx,
  subOrderId: string,
  staffAccountId: string,
): Promise<void> {
  const locked = await lockParcel(tx, subOrderId);
  if (locked.isCard || locked.isReplacement || locked.status !== 'picked_up') {
    throw new PaymentError('INVALID_STATE', 'This parcel is not paid in cash now');
  }
  assertPartNotHeld(locked);
  // plan/47 RT4: the wallet part was paid at placement; the door takes the rest.
  const totalMinor = cashDueMinor({
    totalMinor: locked.amounts.totalMinor,
    walletPaidMinor: locked.walletPaidMinor,
  });
  if (totalMinor > 0n) {
    await tx.cashCollection.create({
      data: { subOrderId, staffAccountId, amountMinor: totalMinor, currency: locked.currency },
    });
  }
  await postAll(tx, [
    codSaleJournal(locked.parcel, locked.amounts, staffAccountId, locked.walletPaidMinor),
    commissionJournal(locked.parcel, locked.amounts, locked.commissionMinor),
  ]);
  await recordResult(
    tx,
    locked,
    { type: 'staff', accountId: staffAccountId },
    {
      name: DomainEvent.PAYMENT_CASH_COLLECTED,
      type: 'payment_cash_collected',
      amountMinor: totalMinor,
    },
  );
}

export interface CashHandinRequest {
  /** Chosen by the caller: the same request twice is one hand-in. */
  id: string;
  staffAccountId: string;
  confirmedBy: string;
  /** What the office saw on screen; another amount is refused. */
  expectedMinor: bigint;
  receivedMinor: bigint;
  note: string | null;
}

/** All cash a staff member has, counted by somebody else. `false`: it was already recorded. */
export async function receiveCash(tx: LedgerTx, request: CashHandinRequest): Promise<boolean> {
  const { id, staffAccountId, confirmedBy, expectedMinor, receivedMinor, note } = request;
  if (staffAccountId === confirmedBy) {
    throw new PaymentError('OWN_CASH', 'Nobody can confirm their own cash');
  }
  // Two hand-ins of one person wait here; a delivery meanwhile belongs to the next one.
  const open = await tx.$queryRaw<{ id: string; amount_minor: bigint }[]>(
    Prisma.sql`SELECT "id", "amount_minor" FROM "payment"."cash_collection"
      WHERE "staff_account_id" = ${staffAccountId}::uuid AND "handin_id" IS NULL
      ORDER BY "id" FOR UPDATE`,
  );
  const done = await tx.cashHandin.findUnique({ where: { id } });
  if (done) {
    if (
      done.staffAccountId === staffAccountId &&
      done.confirmedBy === confirmedBy &&
      done.expectedMinor === expectedMinor &&
      done.receivedMinor === receivedMinor &&
      done.note === note
    ) {
      return false;
    }
    throw new PaymentError('CASH_CHANGED', 'This hand-in was recorded with other values');
  }
  const total = open.reduce((sum, c) => sum + c.amount_minor, 0n);
  if (total === 0n || total !== expectedMinor) {
    throw new PaymentError('CASH_CHANGED', 'The amount of this staff member has changed');
  }
  await tx.cashHandin.create({
    data: {
      id,
      staffAccountId,
      expectedMinor,
      receivedMinor,
      differenceMinor: receivedMinor - expectedMinor,
      note,
      confirmedBy,
    },
  });
  await tx.cashCollection.updateMany({
    where: { id: { in: open.map((c) => c.id) } },
    data: { handinId: id },
  });
  await postJournal(tx, cashHandinJournal(id, staffAccountId, expectedMinor, receivedMinor));
  return true;
}
