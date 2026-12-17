import type { Prisma } from '@shopnetic/db';
import { arrivedUnits, type ParcelStatus, type SubOrderStatus } from '@shopnetic/contracts';

/** An order line of which the buyer has units: in a delivered box, or an order without boxes. */
export const ARRIVED_LINE = {
  OR: [
    { parcelLines: { some: { parcel: { status: 'delivered' } } } },
    { parcelLines: { none: {} }, subOrder: { status: 'delivered' } },
  ],
} satisfies Prisma.OrderLineWhereInput;

export const arrivedBoxSelect = {
  status: true,
  lines: { select: { orderLineId: true, qty: true } },
} satisfies Prisma.ParcelSelect;

/**
 * Units per line the buyer can send back (plan/50 SH-P8): as soon as their own box has arrived, also
 * while another one is on its way.
 */
export function arrivedUnitsOfPart(part: {
  status: string;
  lines: readonly { id: string; qty: number }[];
  parcels: readonly {
    status: ParcelStatus;
    lines: readonly { orderLineId: string; qty: number }[];
  }[];
}): ReadonlyMap<string, number> {
  const delivered: SubOrderStatus = 'delivered';
  if (part.status === delivered && part.parcels.every((p) => p.lines.length === 0)) {
    return new Map(part.lines.map((l) => [l.id, l.qty]));
  }
  return arrivedUnits(
    part.parcels.map((p) => ({
      status: p.status,
      items: p.lines.map((l) => ({ lineId: l.orderLineId, qty: l.qty })),
    })),
  );
}
