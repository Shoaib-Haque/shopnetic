import { prepareCapture, runCapture } from './capture.js';
import { commissionJournal, saleJournal } from '../ledger/journals.js';
import { DomainEvent } from '@shopnetic/events';
import { inTransaction, lockParcel, postAll, recordResult } from './common.js';
import { markPickedUp } from './parcel.js';
import {
  PaymentError,
  type PaymentActor,
  type PaymentContext,
  type PaymentOutcome,
} from './types.js';

/** Which seller part a box belongs to. It never changes, so it is read before the lock. */
async function subOrderOf(ctx: PaymentContext, parcelId: string): Promise<string> {
  const box = await ctx.prisma.parcel.findUnique({
    where: { id: parcelId },
    select: { subOrderId: true },
  });
  if (!box) throw new PaymentError('NOT_FOUND', `Box ${parcelId} not found`);
  return box.subOrderId;
}

export interface PickupRequest {
  staffAccountId: string;
  /** What staff read on the box. */
  parcelCode: string;
}

/**
 * Staff pick up a box they have taken. The first box of a seller part to leave captures the card for
 * the whole part, in the transaction that marks it picked up (plan/42 OL-D5, plan/50 SH-T15); a
 * later box only moves. `pending`: the bank did not answer; the settle job finishes it. Meanwhile
 * the other boxes of the part get `PAYMENT_PENDING`. Cash on delivery moves no money here.
 */
export async function requestPickup(
  ctx: PaymentContext,
  parcelId: string,
  request: PickupRequest,
): Promise<PaymentOutcome> {
  const actor: PaymentActor = { type: 'staff', accountId: request.staffAccountId };
  const subOrderId = await subOrderOf(ctx, parcelId);
  const step1 = await inTransaction(ctx.prisma, async (tx) => {
    const locked = await lockParcel(tx, subOrderId);
    const parcel = await tx.parcel.findUnique({
      where: { id: parcelId },
      select: { assignedTo: true, parcelCode: true, status: true },
    });
    // Under the lock: nobody else can take or release it between this check and the capture.
    if (!parcel || parcel.assignedTo !== request.staffAccountId) {
      throw new PaymentError('NOT_ASSIGNED', 'The parcel is not assigned to this staff member');
    }
    const done: PaymentOutcome = { status: 'succeeded' };
    // The answer to the first request was lost.
    if (parcel.status === 'picked_up') return { outcome: done };
    if (parcel.status !== 'packed') {
      throw new PaymentError('INVALID_STATE', `The parcel is ${parcel.status}`);
    }
    if (parcel.parcelCode === null || parcel.parcelCode !== request.parcelCode) {
      throw new PaymentError('CODE_INVALID', 'Wrong parcel code');
    }
    const capture = await tx.paymentCapture.findUnique({
      where: { subOrderId },
      select: { status: true },
    });
    // plan/47 RT5 (RT-P9): a replacement parcel was never paid; it is only picked up. The same for
    // a box that leaves after the one that charged the card.
    if (locked.isReplacement || capture?.status === 'succeeded') {
      await markPickedUp(tx, locked, parcelId);
      return { outcome: done };
    }
    // plan/47 RT4: a card parcel paid wholly with the wallet has no hold; its wallet money is
    // paid at this moment.
    const walletOnly =
      locked.isCard &&
      locked.walletPaidMinor > 0n &&
      locked.walletPaidMinor === locked.amounts.totalMinor;
    if (locked.isCard && !walletOnly) return prepareCapture(tx, subOrderId, parcelId);
    await markPickedUp(tx, locked, parcelId);
    if (walletOnly) {
      // A capture of 0 on the card marks the paid moment, so invoices, tax records and reports
      // see this parcel like any card parcel. No authorization: nothing here ever calls Stripe.
      await tx.paymentCapture.create({
        data: {
          subOrderId,
          parcelId,
          amountMinor: 0n,
          status: 'succeeded',
          succeededAt: new Date(),
          idempotencyKey: `wallet-capture:${subOrderId}`,
        },
      });
      await postAll(tx, [
        saleJournal(locked.parcel, locked.amounts, locked.walletPaidMinor),
        commissionJournal(locked.parcel, locked.amounts, locked.commissionMinor),
      ]);
      await recordResult(tx, locked, actor, {
        name: DomainEvent.PAYMENT_CAPTURED,
        type: 'payment_captured',
        amountMinor: 0n,
        walletMinor: locked.walletPaidMinor,
      });
    }
    return { outcome: done };
  });
  return 'outcome' in step1 ? step1.outcome : runCapture(ctx, step1.call, actor);
}
