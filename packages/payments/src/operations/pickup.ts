import { prepareCapture, runCapture } from './capture.js';
import { inTransaction, lockParcel } from './common.js';
import { markPickedUp } from './parcel.js';
import {
  PaymentError,
  type PaymentActor,
  type PaymentContext,
  type PaymentOutcome,
} from './types.js';

export interface PickupRequest {
  staffAccountId: string;
  /** What staff read on the box. */
  parcelCode: string;
}

/**
 * Staff pick up a parcel they have taken: the card is captured and the parcel becomes picked_up in
 * one transaction (plan/42 OL-D5). `pending`: the bank did not answer; the settle job finishes it.
 * Cash on delivery moves no money here.
 */
export async function requestPickup(
  ctx: PaymentContext,
  subOrderId: string,
  request: PickupRequest,
): Promise<PaymentOutcome> {
  const actor: PaymentActor = { type: 'staff', accountId: request.staffAccountId };
  const step1 = await inTransaction(ctx.prisma, async (tx) => {
    const locked = await lockParcel(tx, subOrderId);
    const parcel = await tx.parcel.findUnique({
      where: { subOrderId },
      select: { assignedTo: true, parcelCode: true },
    });
    // Under the lock: nobody else can take or release it between this check and the capture.
    if (!parcel || parcel.assignedTo !== request.staffAccountId) {
      throw new PaymentError('NOT_ASSIGNED', 'The parcel is not assigned to this staff member');
    }
    const done: PaymentOutcome = { status: 'succeeded' };
    // The answer to the first request was lost.
    if (locked.status === 'picked_up') return { outcome: done };
    if (locked.status !== 'packed') {
      throw new PaymentError('INVALID_STATE', `The parcel is ${locked.status}`);
    }
    if (parcel.parcelCode === null || parcel.parcelCode !== request.parcelCode) {
      throw new PaymentError('CODE_INVALID', 'Wrong parcel code');
    }
    if (locked.isCard) return prepareCapture(tx, subOrderId);
    await markPickedUp(tx, locked);
    return { outcome: done };
  });
  return 'outcome' in step1 ? step1.outcome : runCapture(ctx, step1.call, actor);
}
