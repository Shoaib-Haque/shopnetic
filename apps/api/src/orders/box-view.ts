import type { Prisma } from '@shopnetic/db';
import type { OrderBox } from '@shopnetic/contracts';
import { lineTitle } from './line-title.js';

/** What `orderBox` needs of a parcel; boxes in number order. */
export const boxSelect = {
  id: true,
  boxNo: true,
  status: true,
  packedAt: true,
  pickedUpAt: true,
  deliveredAt: true,
  lines: {
    orderBy: { id: 'asc' },
    select: { qty: true, orderLine: { select: { id: true, titleSnapshot: true } } },
  },
} satisfies Prisma.ParcelSelect;

export type BoxRow = Prisma.ParcelGetPayload<{ select: typeof boxSelect }>;

/** One box on an order page. Units of one line from two stock rows are one item. */
export function orderBox(box: BoxRow): OrderBox {
  const items = new Map<string, OrderBox['items'][number]>();
  for (const l of box.lines) {
    const { id: lineId, titleSnapshot } = l.orderLine;
    const qty = (items.get(lineId)?.qty ?? 0) + l.qty;
    items.set(lineId, { lineId, title: lineTitle(titleSnapshot), qty });
  }
  return {
    id: box.id,
    boxNo: box.boxNo,
    status: box.status,
    items: [...items.values()],
    packedAt: box.packedAt?.toISOString() ?? null,
    pickedUpAt: box.pickedUpAt?.toISOString() ?? null,
    deliveredAt: box.deliveredAt?.toISOString() ?? null,
  };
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
