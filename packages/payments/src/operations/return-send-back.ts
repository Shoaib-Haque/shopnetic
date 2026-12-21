import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import type { LedgerTx } from '../ledger/ledger.js';
import { PaymentError } from './types.js';

/** Statuses a return with rejected lines can be sent back from (plan/47 section 4, RT5). */
export const SEND_BACK_FROM = ['rejected', 'refunded', 'replacement_sent', 'under_review'] as const;

/**
 * The rejected items of a return go back to the buyer (plan/47 RT-D12, RT-P10): when the buyer did
 * not ask Shopnetic to review in 7 days (sweeper), or staff upheld the rejection. The return
 * itself becomes the send-back task (`sending_back`, direction `to_buyer`) in the delivery pool.
 * The buyer's code is made when the driver has the items from the seller. `false`: nothing to do.
 */
export async function startSendBack(
  tx: LedgerTx,
  returnId: string,
  cause: 'not_escalated' | 'upheld',
  actor: { type: 'system' | 'staff'; accountId: string | null },
): Promise<boolean> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${returnId}::uuid FOR UPDATE`,
  );
  const ret = await tx.returnRequest.findUniqueOrThrow({
    where: { id: returnId },
    include: { lines: { select: { inspection: true, isOpen: true } } },
  });
  if (ret.status === 'sending_back' || ret.status === 'closed') return false;
  if (!(SEND_BACK_FROM as readonly string[]).includes(ret.status)) {
    throw new PaymentError('INVALID_STATE', `Return is ${ret.status}; nothing to send back`);
  }
  const rejected = ret.lines.filter((l) => l.inspection === 'rejected' && l.isOpen);
  if (rejected.length === 0) return false;

  await tx.returnRequest.update({
    where: { id: returnId },
    data: {
      status: 'sending_back',
      assignedTo: null,
      assignedAt: null,
      codeTries: 0,
      returnCodeHash: null,
      sendBackPickedUpAt: null,
      escalationDeadlineAt: null,
    },
  });
  await tx.returnEvent.create({
    data: {
      returnId,
      type: 'return.sending_back',
      payload: { cause, items: rejected.length },
      actorType: actor.type,
      actorAccountId: actor.accountId,
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'return_request',
      aggregateId: returnId,
      eventType: DomainEvent.RETURN_SENDING_BACK,
      payload: {
        orderId: ret.orderId,
        subOrderId: ret.subOrderId,
        returnId,
        returnNumber: ret.returnNumber,
        cause,
        // plan/50 SH-T73: a carrier return goes back with the seller's label, not a driver.
        ...(ret.way === 'carrier' ? { byCarrier: true } : {}),
      },
    },
  });
  return true;
}
