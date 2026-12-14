import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import type { LedgerTx } from '../ledger/ledger.js';
import type { RefundCall } from './refund.js';
import { beginReturnRefund } from './return-refund.js';
import { startSendBack } from './return-send-back.js';
import { PaymentError } from './types.js';

export type EscalationDecision = 'refund' | 'uphold';

/**
 * Staff decide an escalated return (plan/47 RT-D11, RT-P10, RT-T17), in the transaction that
 * resolves its dispute case. Final.
 * - `refund`: the rejected lines count as accepted (damaged: the seller keeps them) and are
 *   refunded. A return with nothing refunded yet is refunded as seller-fault (the seller pays the
 *   pickup); after a partial refund the rest is a second refund, its pickup fee already settled.
 * - `uphold`: the rejected items go back to the buyer (RT-D12).
 * Returns the card refund to pay after the commit, if any.
 */
export async function decideReturnEscalation(
  tx: LedgerTx,
  returnId: string,
  decision: EscalationDecision,
  staffAccountId: string,
): Promise<RefundCall | null> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${returnId}::uuid FOR UPDATE`,
  );
  const ret = await tx.returnRequest.findUniqueOrThrow({
    where: { id: returnId },
    include: { lines: { select: { id: true, inspection: true, isOpen: true } } },
  });
  if (ret.status !== 'under_review') {
    throw new PaymentError('INVALID_STATE', `Return is ${ret.status}, not under review`);
  }
  const rejected = ret.lines.filter((l) => l.inspection === 'rejected' && l.isOpen);
  if (rejected.length === 0) {
    throw new PaymentError('INVALID_STATE', 'The return has no rejected items');
  }

  let call: RefundCall | null = null;
  if (decision === 'uphold') {
    await startSendBack(tx, returnId, 'upheld', { type: 'staff', accountId: staffAccountId });
  } else {
    const earlier = await tx.paymentRefund.count({
      where: { returnId, status: { in: ['succeeded', 'pending'] } },
    });
    await tx.returnLine.updateMany({
      where: { id: { in: rejected.map((l) => l.id) } },
      data: { inspection: 'damaged' },
    });
    await tx.returnRequest.update({
      where: { id: returnId },
      data: {
        status: 'accepted',
        escalationDeadlineAt: null,
        // A second refund gets its own row; the first stays linked by `payment.refund.return_id`.
        refundId: null,
        ...(earlier === 0 ? { reasonKind: 'seller_fault', pickupFeePayer: 'seller' } : {}),
      },
    });
    call = await beginReturnRefund(tx, returnId);
  }

  await tx.returnEvent.create({
    data: {
      returnId,
      type: 'return.escalation_decided',
      payload: { decision, items: rejected.length },
      actorType: 'staff',
      actorAccountId: staffAccountId,
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'return_request',
      aggregateId: returnId,
      eventType: DomainEvent.RETURN_ESCALATION_DECIDED,
      payload: {
        orderId: ret.orderId,
        subOrderId: ret.subOrderId,
        returnId,
        returnNumber: ret.returnNumber,
        decision,
      },
    },
  });
  return call;
}
