import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { ensureBoxes } from '../boxes/boxes.js';
import { planBoxes } from '../boxes/plan-boxes.js';
import type { LedgerTx } from '../ledger/ledger.js';
import { syncOrderStatus } from './parcel.js';
import type { RefundCall } from './refund.js';
import { beginReturnRefund } from './return-refund.js';
import { PaymentError } from './types.js';

const ACCEPTED = new Set(['resellable', 'damaged']);
const DAY_MS = 86_400_000;

export type AcceptedReturnOutcome =
  | { kind: 'replacement'; subOrderId: string }
  | { kind: 'refund'; call: RefundCall | null; replacementUnavailable: boolean };

/**
 * What follows the acceptance of a return (plan/47 RT-T8, RT5), in the transaction that accepted
 * it (status `accepted`, lines inspected, return row locked):
 * - `replace`: a new parcel priced 0 for the accepted lines, same order and seller, stock taken
 *   now, status `confirmed` (RT-D8, RT-P9); the return becomes `replacement_sent`.
 * - out of stock by now, or `refund`: the refund of the accepted lines (RT3, RT4).
 */
export async function settleAcceptedReturn(
  tx: LedgerTx,
  returnId: string,
  now: Date = new Date(),
): Promise<AcceptedReturnOutcome> {
  const ret = await tx.returnRequest.findUniqueOrThrow({
    where: { id: returnId },
    include: {
      lines: { include: { orderLine: true } },
      subOrder: {
        select: {
          handlingDays: true,
          sellerNameSnapshot: true,
          replacementOfReturnId: true,
          way: true,
          zoneId: true,
          zoneName: true,
          daysMin: true,
          daysMax: true,
        },
      },
    },
  });
  if (ret.status !== 'accepted') {
    throw new PaymentError('INVALID_STATE', `Return is ${ret.status}, not accepted`);
  }
  let replacementUnavailable = false;
  // RT-D9: one replacement per item; a replacement parcel comes back for a refund only.
  if (ret.resolution === 'replace' && ret.subOrder.replacementOfReturnId === null) {
    const lines = ret.lines.filter(
      (l) => l.inspection !== null && ACCEPTED.has(l.inspection) && l.refundItemsMinor === null,
    );
    const subOrderId = lines.length > 0 ? await createReplacementParcel(tx, ret, lines, now) : null;
    if (subOrderId) return { kind: 'replacement', subOrderId };
    replacementUnavailable = lines.length > 0;
    if (replacementUnavailable) {
      await tx.returnEvent.create({
        data: {
          returnId,
          type: 'return.replacement_unavailable',
          payload: { reason: 'out_of_stock' },
          actorType: 'system',
        },
      });
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: returnId,
          eventType: DomainEvent.RETURN_REPLACEMENT_SENT,
          payload: {
            orderId: ret.orderId,
            subOrderId: ret.subOrderId,
            returnId,
            returnNumber: ret.returnNumber,
            unavailable: true,
          },
        },
      });
    }
  }
  const call = await beginReturnRefund(tx, returnId);
  return { kind: 'refund', call, replacementUnavailable };
}

/**
 * plan/47 RT5 (review fix): the replacement parcel did not reach the buyer (cancelled before
 * pickup, sent back after failed attempts, or refunded through a "not received" dispute). The
 * return goes back to `accepted` and its accepted lines are refunded from the original parcel, as
 * when the item is out of stock. Runs in the caller's transaction. `null`: no return waits on
 * this parcel any more, or the refund is not a card call (wallet, paid at once). A card call that
 * is never run is picked up by the settle sweeper.
 */
export async function failReplacementParcel(
  tx: LedgerTx,
  subOrderId: string,
  reason: 'cancelled' | 'not_delivered',
): Promise<RefundCall | null> {
  const ret = await tx.returnRequest.findFirst({
    where: { replacementSubOrderId: subOrderId, status: 'replacement_sent' },
    select: { id: true, orderId: true, subOrderId: true, returnNumber: true },
  });
  if (!ret) return null;
  // The units were not replaced after all: the refund counts them (`replacementSubOrderId` is what
  // marks lines as replaced). The parcel keeps `replacementOfReturnId`; the event keeps its id.
  await tx.returnRequest.update({
    where: { id: ret.id },
    data: { status: 'accepted', closedAt: null, replacementSubOrderId: null },
  });
  await tx.returnEvent.create({
    data: {
      returnId: ret.id,
      type: 'return.replacement_failed',
      payload: { subOrderId, reason },
      actorType: 'system',
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'return_request',
      aggregateId: ret.id,
      eventType: DomainEvent.RETURN_REPLACEMENT_SENT,
      payload: {
        orderId: ret.orderId,
        subOrderId: ret.subOrderId,
        returnId: ret.id,
        returnNumber: ret.returnNumber,
        failed: true,
        failReason: reason,
      },
    },
  });
  return beginReturnRefund(tx, ret.id);
}

type ReturnWithLines = Prisma.ReturnRequestGetPayload<{
  include: {
    lines: { include: { orderLine: true } };
    subOrder: {
      select: {
        handlingDays: true;
        sellerNameSnapshot: true;
        replacementOfReturnId: true;
        way: true;
        zoneId: true;
        zoneName: true;
        daysMin: true;
        daysMax: true;
      };
    };
  };
}>;

/** `null`: an offer is gone or has too few units now (RT-P9: refund instead). */
async function createReplacementParcel(
  tx: LedgerTx,
  ret: ReturnWithLines,
  lines: ReturnWithLines['lines'],
  now: Date,
): Promise<string | null> {
  const need = new Map<string, number>();
  for (const l of lines) {
    need.set(l.orderLine.offerId, (need.get(l.orderLine.offerId) ?? 0) + l.qty);
  }
  const offerIds = [...need.keys()].sort();
  const offers = await tx.offer.findMany({
    where: { id: { in: offerIds } },
    select: { id: true, status: true, deletedAt: true },
  });
  if (offers.length !== offerIds.length) return null;
  if (offers.some((o) => o.deletedAt !== null || o.status !== 'active')) return null;

  // Stock rows in id order, locked, so two acceptances cannot take the same units.
  await tx.$queryRaw(Prisma.sql`
    SELECT "id" FROM "inventory"."stock"
    WHERE "offer_id" IN (${Prisma.join(offerIds.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY "id"
    FOR UPDATE`);
  const stocks = await tx.stock.findMany({
    where: { offerId: { in: offerIds } },
    select: {
      id: true,
      offerId: true,
      warehouseId: true,
      onHand: true,
      reserved: true,
      warehouse: { select: { isDefault: true } },
    },
  });
  // The same plan as at checkout (plan/50 SH-P5): as few boxes as possible.
  const plan = planBoxes(
    [...need].map(([offerId, qty]) => ({ lineId: offerId, offerId, qty })),
    stocks.map((s) => ({
      stockId: s.id,
      offerId: s.offerId,
      warehouseId: s.warehouseId,
      isDefaultWarehouse: s.warehouse.isDefault,
      available: s.onHand - s.reserved,
    })),
  );
  if (!plan.ok) return null;
  const takes = plan.boxes.flatMap((b) => b.items);

  for (const t of [...takes].sort((a, b) => a.stockId.localeCompare(b.stockId))) {
    await tx.stock.update({ where: { id: t.stockId }, data: { onHand: { decrement: t.qty } } });
    await tx.stockReservation.create({
      data: {
        sessionId: ret.id,
        stockId: t.stockId,
        offerId: t.offerId,
        qty: t.qty,
        status: 'committed',
        expiresAt: now,
      },
    });
    await tx.inventoryOutbox.create({
      data: {
        aggregateType: 'stock',
        aggregateId: t.stockId,
        eventType: 'stock.updated',
        payload: { stockId: t.stockId, offerId: t.offerId, reason: 'return_replacement' },
      },
    });
  }

  const handlingDays = ret.subOrder.handlingDays;
  const sub = await tx.subOrder.create({
    data: {
      orderId: ret.orderId,
      sellerId: ret.sellerId,
      sellerNameSnapshot: ret.subOrder.sellerNameSnapshot,
      status: 'confirmed',
      itemsSubtotalMinor: 0n,
      shippingMinor: 0n,
      taxMinor: 0n,
      totalMinor: 0n,
      handlingDays,
      shipBy: new Date(now.getTime() + handlingDays * DAY_MS),
      confirmedAt: now,
      commissionBps: 0,
      commissionMinor: 0n,
      replacementOfReturnId: ret.id,
      // plan/50 SH-T72: the replacement goes the way of the part it replaces (by carrier in a
      // carrier zone, its label paid by Shopnetic: nothing to charge on a $0 parcel).
      way: ret.subOrder.way,
      zoneId: ret.subOrder.zoneId,
      zoneName: ret.subOrder.zoneName,
      daysMin: ret.subOrder.daysMin,
      daysMax: ret.subOrder.daysMax,
      lines: {
        create: lines.map((l) => ({
          offerId: l.orderLine.offerId,
          variantId: l.orderLine.variantId,
          productId: l.orderLine.productId,
          titleSnapshot: l.orderLine.titleSnapshot ?? Prisma.JsonNull,
          mediaKey: l.orderLine.mediaKey,
          qty: l.qty,
          unitPriceMinor: 0n,
          lineTotalMinor: 0n,
          taxMinor: 0n,
          taxCode: l.orderLine.taxCode,
          // RT-D9: a faulty replacement comes back for a refund only (seller-fault reasons).
          changedMindReturnable: false,
          replacementOfLineId: l.orderLineId,
        })),
      },
    },
    select: { id: true },
  });
  await ensureBoxes(tx, sub.id);

  await tx.returnRequest.update({
    where: { id: ret.id },
    data: { status: 'replacement_sent', replacementSubOrderId: sub.id, closedAt: null },
  });
  // The replaced units are settled; a later return of them is a return of the replacement.
  await tx.returnLine.updateMany({
    where: { id: { in: lines.map((l) => l.id) } },
    data: { isOpen: false },
  });
  await syncOrderStatus(tx, ret.orderId);
  await tx.orderEvent.create({
    data: {
      orderId: ret.orderId,
      subOrderId: sub.id,
      type: 'replacement_created',
      payload: { returnId: ret.id, returnNumber: ret.returnNumber },
      actorType: 'system',
    },
  });
  await tx.returnEvent.create({
    data: {
      returnId: ret.id,
      type: 'return.replacement_sent',
      payload: { subOrderId: sub.id },
      actorType: 'system',
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'return_request',
      aggregateId: ret.id,
      eventType: DomainEvent.RETURN_REPLACEMENT_SENT,
      payload: {
        orderId: ret.orderId,
        subOrderId: ret.subOrderId,
        replacementSubOrderId: sub.id,
        returnId: ret.id,
        returnNumber: ret.returnNumber,
      },
    },
  });
  return sub.id;
}
