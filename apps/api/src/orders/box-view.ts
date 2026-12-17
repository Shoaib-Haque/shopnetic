import type { Prisma } from '@shopnetic/db';
import {
  canCancelBox,
  isBoxLate,
  type ActorType,
  type BoxRefund,
  type OrderBox,
  type SubOrderStatus,
} from '@shopnetic/contracts';
import { lineTitle } from './line-title.js';

/** What `orderBox` needs of a parcel; boxes in number order. */
export const boxSelect = {
  id: true,
  boxNo: true,
  status: true,
  packedAt: true,
  pickedUpAt: true,
  deliveredAt: true,
  packBy: true,
  cancelledBy: true,
  cancelReason: true,
  lines: {
    orderBy: { id: 'asc' },
    select: { qty: true, orderLine: { select: { id: true, titleSnapshot: true } } },
  },
} satisfies Prisma.ParcelSelect;

export type BoxRow = Prisma.ParcelGetPayload<{ select: typeof boxSelect }>;

/** Units of one line from two stock rows are one item. */
export function boxItems(box: Pick<BoxRow, 'lines'>): OrderBox['items'] {
  const items = new Map<string, OrderBox['items'][number]>();
  for (const l of box.lines) {
    const { id: lineId, titleSnapshot } = l.orderLine;
    const qty = (items.get(lineId)?.qty ?? 0) + l.qty;
    items.set(lineId, { lineId, title: lineTitle(titleSnapshot), qty });
  }
  return [...items.values()];
}

/** Who looks at the box, and what it needs from outside its own row. */
export interface BoxReader {
  by: ActorType;
  partStatus: SubOrderStatus;
  now: Date;
  /** `null`: not refunded by itself, or this reader does not see money. */
  refund: BoxRefund | null;
}

/** One box on an order page. */
export function orderBox(box: BoxRow, reader: BoxReader): OrderBox {
  return {
    id: box.id,
    boxNo: box.boxNo,
    status: box.status,
    items: boxItems(box),
    packedAt: box.packedAt?.toISOString() ?? null,
    pickedUpAt: box.pickedUpAt?.toISOString() ?? null,
    deliveredAt: box.deliveredAt?.toISOString() ?? null,
    packBy: box.packBy?.toISOString() ?? null,
    late: isBoxLate(box, reader.now),
    cancelledBy: box.cancelledBy,
    cancelReason: box.cancelReason,
    refund: reader.refund,
    // Once one box has left; before that the whole part is cancelled.
    canCancel: canCancelBox(reader.partStatus === 'picked_up', box, reader.by, reader.now),
  };
}

interface BoxRefundRow {
  parcelId: string | null;
  amountMinor: bigint;
  walletPartMinor: bigint;
  status: string;
}

/** The refund of every box that was refunded by itself (plan/50 SH3). */
export function boxRefunds(rows: readonly BoxRefundRow[]): ReadonlyMap<string, BoxRefund> {
  return new Map(
    rows.flatMap((r) =>
      r.parcelId === null
        ? []
        : [
            [
              r.parcelId,
              {
                amountMinor: Number(r.amountMinor),
                done: r.status === 'succeeded',
                walletMinor: Number(r.walletPartMinor),
              },
            ] as const,
          ],
    ),
  );
}

/** Names of the warehouses the boxes leave from. */
export async function warehouseNames(
  db: Pick<Prisma.TransactionClient, 'warehouse'>,
  boxes: readonly { warehouseId: string | null }[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(boxes.flatMap((b) => b.warehouseId ?? []))];
  if (ids.length === 0) return new Map();
  const rows = await db.warehouse.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  return new Map(rows.map((w) => [w.id, w.name]));
}
