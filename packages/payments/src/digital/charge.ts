import { prepareCapture, runCapture } from '../operations/capture.js';
import { inTransaction, lockParcel } from '../operations/common.js';
import { partPaymentOf, payWalletOnly } from '../operations/part-payment.js';
import type { PaymentActor, PaymentContext, PaymentOutcome } from '../operations/types.js';

/**
 * plan/51 DG-T10: charges a digital part right after placement and releases it in the same
 * transaction (DG-T11): a part paid wholly with the wallet gets its paid moment at once, a card part
 * is captured. `skipped`: not a digital part, already charged, no longer
 * open, or waiting for the payment check. A capture without
 * an answer stays `pending` for the settle job, which releases it when it succeeds.
 */
export async function chargeDigitalPart(
  ctx: PaymentContext,
  subOrderId: string,
  actor: PaymentActor,
): Promise<PaymentOutcome | { status: 'skipped' }> {
  const step = await inTransaction(ctx.prisma, async (tx) => {
    const locked = await lockParcel(tx, subOrderId);
    const part = await tx.subOrder.findUniqueOrThrow({
      where: { id: subOrderId },
      select: { kind: true },
    });
    if (part.kind !== 'digital' || (locked.status !== 'pending' && locked.status !== 'confirmed')) {
      return { outcome: { status: 'skipped' as const } };
    }
    // plan/55 FR-T7: charged after the approval, by the API or by the digital charge job.
    if (locked.isHeld) return { outcome: { status: 'skipped' as const } };
    const capture = await tx.paymentCapture.findUnique({
      where: { subOrderId },
      select: { status: true },
    });
    const pay = partPaymentOf(locked, capture?.status);
    if (pay === 'nothing' || pay === 'cod') return { outcome: { status: 'skipped' as const } };
    if (pay === 'wallet_only') {
      await payWalletOnly(tx, locked, null, actor);
      return { outcome: { status: 'succeeded' as const } };
    }
    return prepareCapture(tx, subOrderId);
  });
  return 'outcome' in step ? step.outcome : runCapture(ctx, step.call, actor);
}
