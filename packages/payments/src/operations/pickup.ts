import { prepareCapture, runCapture } from './capture.js';
import { inTransaction, lockParcel } from './common.js';
import { assertPartNotHeld } from './order-hold.js';
import { markPickedUp } from './parcel.js';
import { partPaymentOf, payWalletOnly } from './part-payment.js';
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
    // Also for cash on delivery and a box that only moves: no money function guards those.
    assertPartNotHeld(locked);
    const capture = await tx.paymentCapture.findUnique({
      where: { subOrderId },
      select: { status: true },
    });
    // plan/50 SH-T38: one rule decides what is paid. A replacement parcel (plan/47 RT5) and a box
    // that leaves after the part was charged only move.
    const payment = partPaymentOf(locked, capture?.status);
    if (payment === 'card') return prepareCapture(tx, subOrderId, parcelId);
    await markPickedUp(tx, locked, parcelId);
    // plan/47 RT4: a card parcel paid wholly with the wallet has no hold; its wallet money is
    // paid at this moment.
    if (payment === 'wallet_only') await payWalletOnly(tx, locked, parcelId, actor);
    return { outcome: done };
  });
  return 'outcome' in step1 ? step1.outcome : runCapture(ctx, step1.call, actor);
}
