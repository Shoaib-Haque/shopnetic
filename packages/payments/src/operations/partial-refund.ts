import type { Prisma } from '@shopnetic/db';
import type { LedgerTx } from '../ledger/ledger.js';

/**
 * Four kinds of refunds of a seller part: the whole part (none of the others), a return (plan/47),
 * one box (plan/50 SH3) and some units of a digital part (plan/51 DG-T46). The last three give back
 * a part of it, per order line.
 */

/** `payment.refund.reason` of a box refund. */
export const BOX_REFUND_REASON = 'box';
/** `payment.refund.reason` of a refund of unused digital units (DG-T15) or the rest after one. */
export const DIGITAL_REFUND_REASON = 'digital';

export const WHOLE_PART_REFUND = {
  returnId: null,
  parcelId: null,
  digital: false,
} satisfies Prisma.PaymentRefundWhereInput;

export const PARTIAL_REFUND = {
  OR: [{ returnId: { not: null } }, { parcelId: { not: null } }, { digital: true }],
} satisfies Prisma.PaymentRefundWhereInput;

/** Refunds written per order line without a return: boxes and digital units. */
export const LINE_REFUND = {
  OR: [{ parcelId: { not: null } }, { digital: true }],
} satisfies Prisma.PaymentRefundWhereInput;

/**
 * Units per paid order line that a return or a box refund covers already, also when the bank has
 * not confirmed it. Units of a replacement parcel count on the line they stand for.
 */
export async function refundedUnits(
  tx: LedgerTx,
  subOrderId: string,
): Promise<Map<string, number>> {
  const [returned, boxes] = await Promise.all([
    tx.returnLine.findMany({
      where: {
        refundItemsMinor: { not: null },
        orderLine: {
          OR: [{ subOrderId }, { replacementOf: { is: { subOrderId } } }],
        },
      },
      select: {
        orderLineId: true,
        qty: true,
        orderLine: { select: { replacementOfLineId: true } },
      },
    }),
    boxRefundedUnits(tx, subOrderId),
  ]);
  for (const l of returned) {
    const paid = l.orderLine.replacementOfLineId ?? l.orderLineId;
    boxes.set(paid, (boxes.get(paid) ?? 0) + l.qty);
  }
  return boxes;
}

export interface PartialRefundLine {
  orderLineId: string;
  qty: number;
  grossMinor: bigint;
  itemsMinor: bigint;
  taxMinor: bigint;
}

/** What a return or box refund gave back per order line: for its tax reversal, credit note and reports. */
export async function partialRefundLines(
  tx: Pick<LedgerTx, 'returnLine' | 'refundLine'>,
  refund: { id: string; returnId: string | null },
): Promise<PartialRefundLine[]> {
  if (refund.returnId === null) {
    return tx.refundLine.findMany({
      where: { refundId: refund.id },
      select: {
        orderLineId: true,
        qty: true,
        grossMinor: true,
        itemsMinor: true,
        taxMinor: true,
      },
      orderBy: { orderLineId: 'asc' },
    });
  }
  const lines = await tx.returnLine.findMany({
    where: { returnId: refund.returnId, refundItemsMinor: { not: null } },
    select: {
      orderLineId: true,
      qty: true,
      refundGrossMinor: true,
      refundItemsMinor: true,
      refundTaxMinor: true,
    },
    orderBy: { id: 'asc' },
  });
  return lines.map((l) => ({
    orderLineId: l.orderLineId,
    qty: l.qty,
    grossMinor: l.refundGrossMinor ?? 0n,
    itemsMinor: l.refundItemsMinor ?? 0n,
    taxMinor: l.refundTaxMinor ?? 0n,
  }));
}

/**
 * The units that box refunds (they never reached the buyer) and digital refunds cover, without a
 * return.
 */
async function boxRefundedUnits(tx: LedgerTx, subOrderId: string): Promise<Map<string, number>> {
  const lines = await tx.refundLine.findMany({
    where: { refund: { subOrderId, ...LINE_REFUND } },
    select: { orderLineId: true, qty: true },
  });
  const units = new Map<string, number>();
  for (const l of lines) units.set(l.orderLineId, (units.get(l.orderLineId) ?? 0) + l.qty);
  return units;
}

/**
 * Units the buyer never got and did not refuse: together with returned units they can make up the
 * whole part, and then the shipping fee goes back too (plan/50 SH-T17).
 */
export async function unitsNotArrived(
  tx: LedgerTx,
  subOrderId: string,
): Promise<ReadonlyMap<string, number>> {
  return (await wasBoxRefused(tx, subOrderId)) ? new Map() : boxRefundedUnits(tx, subOrderId);
}

/** The buyer refused a box of this part at the door, so its shipping fee stays (plan/42 OL-D25). */
export async function wasBoxRefused(tx: LedgerTx, subOrderId: string): Promise<boolean> {
  const refused = await tx.deliveryAttempt.count({
    where: { parcel: { subOrderId, status: { not: 'delivered' } }, reason: 'refused' },
  });
  return refused > 0;
}
