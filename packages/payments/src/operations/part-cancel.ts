import { cancelPathOf, type ActorType } from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { closeLabelsForCancel } from '../carrier/labels.js';
import type { LedgerTx } from '../ledger/ledger.js';
import { isPartCaptured } from './part-payment.js';
import { beginRefund, type RefundCall } from './refund.js';
import { PaymentError } from './types.js';
import { beginVoid, type VoidCall } from './void.js';

/** What is left to do after the commit of a cancellation. */
export type PartCancelCall =
  | { kind: 'void'; call: VoidCall }
  | { kind: 'refund'; call: RefundCall };

/**
 * Money and labels of a whole seller part that is being cancelled, in the caller's transaction
 * (plan/50 SH-T45, SH-T47). The path comes from `cancelPathOf`: a part that was not charged gives
 * its hold back (`beginVoid`); one that was charged although nothing has left (a carrier label) is
 * refunded whole with shipping and tax (`beginRefund` `full`). Open labels are closed or voided.
 * The caller checked `canTransition` and moves the boxes. After the commit run the returned call.
 */
export async function beginPartCancel(
  tx: LedgerTx,
  subOrderId: string,
  by: ActorType,
): Promise<PartCancelCall | null> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${subOrderId}::uuid FOR UPDATE`,
  );
  const path = cancelPathOf(await isPartCaptured(tx, subOrderId), by);
  if (path === null) {
    throw new PaymentError(
      'PAID_NO_CANCEL',
      'The order was charged; it can no longer be cancelled',
    );
  }
  await closeLabelsForCancel(tx, subOrderId);
  if (path === 'void') {
    const call = await beginVoid(tx, subOrderId);
    return call ? { kind: 'void', call } : null;
  }
  const call = await beginRefund(tx, subOrderId, 'full');
  return call ? { kind: 'refund', call } : null;
}
