import { partStatusFromBoxes, type ParcelStatus, type SubOrderStatus } from '@shopnetic/contracts';
import type { Prisma } from '@shopnetic/db';
import type { LedgerTx } from '../ledger/ledger.js';

/**
 * Boxes of a seller part (plan/50 section 4.4). Every function here runs in the caller's
 * transaction, which holds the lock of the seller part; that lock also guards its boxes (SH-T14).
 */

/** Units that left a stock row for this seller part. */
interface TakenUnits {
  offerId: string;
  stockId: string;
  warehouseId: string;
  qty: number;
}

interface BoxDraft {
  warehouseId: string | null;
  items: { orderLineId: string; qty: number; stockId: string | null }[];
}

/**
 * One box per warehouse, from the units that were really taken. When they do not add up to the
 * lines, or `oneBox` is asked for (a replacement parcel; cash on delivery, which checkout offers
 * only when one box is enough, SH-P9), everything goes into one box.
 */
export function draftBoxes(
  lines: readonly { id: string; offerId: string; qty: number }[],
  taken: readonly TakenUnits[],
  oneBox: boolean,
): BoxDraft[] {
  const left = taken.map((t) => ({ ...t }));
  const rows: { warehouseId: string | null; item: BoxDraft['items'][number] }[] = [];
  for (const line of lines) {
    let need = line.qty;
    const own: typeof rows = [];
    for (const t of left) {
      const qty = t.offerId === line.offerId ? Math.min(need, t.qty) : 0;
      if (qty === 0) continue;
      t.qty -= qty;
      need -= qty;
      own.push({
        warehouseId: t.warehouseId,
        item: { orderLineId: line.id, qty, stockId: t.stockId },
      });
    }
    if (need === 0) rows.push(...own);
    else {
      rows.push({
        warehouseId: null,
        item: { orderLineId: line.id, qty: line.qty, stockId: null },
      });
    }
  }
  // Box numbers follow the order of `taken`, not of the lines.
  const order = [...new Set(taken.map((t) => t.warehouseId))];
  const warehouses = [...new Set(rows.map((r) => r.warehouseId))].sort(
    (a, b) => (a === null ? -1 : order.indexOf(a)) - (b === null ? -1 : order.indexOf(b)),
  );
  if (oneBox || warehouses.includes(null)) {
    const only = warehouses.length === 1 ? (warehouses[0] ?? null) : null;
    return [{ warehouseId: only, items: rows.map((r) => r.item) }];
  }
  return warehouses.map((warehouseId) => ({
    warehouseId,
    items: rows.filter((r) => r.warehouseId === warehouseId).map((r) => r.item),
  }));
}

/**
 * Makes the waiting boxes of a seller part from its committed reservations. Does nothing when it
 * has boxes: a part placed by the previous version gets them when it is packed.
 */
export async function ensureBoxes(tx: LedgerTx, subOrderId: string): Promise<void> {
  if ((await tx.parcel.count({ where: { subOrderId } })) > 0) return;
  const sub = await tx.subOrder.findUniqueOrThrow({
    where: { id: subOrderId },
    select: {
      way: true,
      shipBy: true,
      replacementOfReturnId: true,
      order: { select: { checkoutSessionId: true, paymentMethodType: true } },
      lines: { select: { id: true, offerId: true, qty: true }, orderBy: { id: 'asc' } },
    },
  });
  const reservations = await tx.stockReservation.findMany({
    where: {
      sessionId: stockSessionOf(sub),
      offerId: { in: sub.lines.map((l) => l.offerId) },
      status: 'committed',
    },
    select: {
      offerId: true,
      stockId: true,
      qty: true,
      stock: { select: { warehouse: { select: { id: true, isDefault: true } } } },
    },
    orderBy: { id: 'asc' },
  });
  // The default warehouse is box 1.
  const taken = reservations
    .sort((a, b) => Number(b.stock.warehouse.isDefault) - Number(a.stock.warehouse.isDefault))
    .map((r) => ({
      offerId: r.offerId,
      stockId: r.stockId,
      qty: r.qty,
      warehouseId: r.stock.warehouse.id,
    }));
  // A replacement parcel replaces all its items or is refunded as a whole (plan/47 RT5).
  const oneBox = sub.order.paymentMethodType === 'cod' || sub.replacementOfReturnId !== null;
  const drafts = draftBoxes(sub.lines, taken, oneBox);
  for (const [i, box] of drafts.entries()) {
    await tx.parcel.create({
      data: {
        subOrderId,
        boxNo: i + 1,
        warehouseId: box.warehouseId,
        ...(sub.way === null ? {} : { way: sub.way }),
        status: 'waiting',
        packBy: sub.shipBy,
        lines: { create: mergeItems(box.items) },
      },
    });
  }
}

/** Two reservations of one line from the same stock row are one row in the box. */
function mergeItems(items: BoxDraft['items']): BoxDraft['items'] {
  const merged = new Map<string, BoxDraft['items'][number]>();
  for (const item of items) {
    const key = `${item.orderLineId}:${item.stockId ?? ''}`;
    const same = merged.get(key);
    merged.set(key, same ? { ...same, qty: same.qty + item.qty } : item);
  }
  return [...merged.values()];
}

/**
 * The checkout session whose committed reservations hold the units of a parcel. A replacement
 * parcel (plan/47 RT5) reserves its units under the id of the return it replaces, so cancelling
 * or returning it gives back only its own units.
 */
export function stockSessionOf(sub: {
  replacementOfReturnId: string | null;
  order: { checkoutSessionId: string };
}): string {
  return sub.replacementOfReturnId ?? sub.order.checkoutSessionId;
}

/** Which date a box gets with its new status. */
const BOX_DATE = {
  packed: 'packedAt',
  picked_up: 'pickedUpAt',
  delivered: 'deliveredAt',
  returned: 'returnedAt',
  cancelled: 'cancelledAt',
} as const satisfies Partial<Record<ParcelStatus, keyof Prisma.ParcelUpdateManyMutationInput>>;

/** Moves the boxes of a part that are in one of `from`, and the part with them. */
export async function moveBoxes(
  tx: LedgerTx,
  where: { subOrderId: string; id?: string; from: ParcelStatus[] },
  to: Exclude<ParcelStatus, 'waiting'>,
  now: Date = new Date(),
): Promise<{ moved: number; partStatus: SubOrderStatus }> {
  const date = to === 'returning' ? null : BOX_DATE[to];
  const { count } = await tx.parcel.updateMany({
    where: {
      subOrderId: where.subOrderId,
      ...(where.id === undefined ? {} : { id: where.id }),
      status: { in: where.from },
    },
    data: { status: to, ...(date === null ? {} : { [date]: now }) },
  });
  return { moved: count, partStatus: await syncPartStatus(tx, where.subOrderId, now) };
}

/**
 * A packed box goes back to waiting: its carrier label is being voided (plan/50 SH-T49). `false`:
 * the box is not packed. The part loses its packed date when nothing is packed or gone any more.
 */
export async function unpackBox(
  tx: LedgerTx,
  subOrderId: string,
  boxId: string,
  now: Date = new Date(),
): Promise<{ moved: boolean; partStatus: SubOrderStatus }> {
  const { count } = await tx.parcel.updateMany({
    where: { id: boxId, subOrderId, status: 'packed' },
    data: { status: 'waiting', packedAt: null },
  });
  const partStatus = await syncPartStatus(tx, subOrderId, now);
  if (count > 0 && (partStatus === 'confirmed' || partStatus === 'pending')) {
    await tx.subOrder.update({ where: { id: subOrderId }, data: { packedAt: null } });
  }
  return { moved: count > 0, partStatus };
}

/**
 * Works the status of the seller part out again after a box changed (SH-T13), with the dates other
 * code reads: picked up = the first box left, delivered = the last one arrived. Always written, so
 * `updated_at` tells an open screen that something changed.
 */
async function syncPartStatus(
  tx: LedgerTx,
  subOrderId: string,
  now: Date,
): Promise<SubOrderStatus> {
  const part = await tx.subOrder.findUniqueOrThrow({
    where: { id: subOrderId },
    select: {
      status: true,
      packedAt: true,
      pickedUpAt: true,
      parcels: { select: { status: true } },
    },
  });
  const boxes = part.parcels.map((p) => p.status);
  const status = partStatusFromBoxes(part.status, boxes);
  const changed = status !== part.status;
  await tx.subOrder.update({
    where: { id: subOrderId },
    data: {
      status,
      // Also when the last box is packed after the first one left.
      ...(part.packedAt === null && status !== 'cancelled' && !boxes.includes('waiting')
        ? { packedAt: now }
        : {}),
      ...(part.pickedUpAt === null && status === 'picked_up' ? { pickedUpAt: now } : {}),
      ...(changed && status === 'delivered' ? { deliveredAt: now } : {}),
      ...(changed && status === 'returned' ? { returnedAt: now } : {}),
      ...(changed && status === 'cancelled' ? { cancelledAt: now } : {}),
    },
  });
  return status;
}

/** Units of an order line that leave a box. */
export interface BoxUnits {
  lineId: string;
  qty: number;
}

/**
 * "Send the rest later" (SH-T18): moves units of a waiting box into a new one, with a later date.
 * The caller holds the lock and checked `canSplitBox`. `false`: the box does not hold these units,
 * or nothing would stay in it.
 */
export async function splitBox(
  tx: LedgerTx,
  boxId: string,
  units: readonly BoxUnits[],
  laterDays: number,
): Promise<{ id: string; boxNo: number; packBy: Date } | false> {
  const box = await tx.parcel.findUniqueOrThrow({
    where: { id: boxId },
    include: {
      lines: { orderBy: { id: 'asc' } },
      subOrder: { select: { shipBy: true, parcels: { select: { boxNo: true } } } },
    },
  });
  const left = box.lines.map((l) => ({ ...l }));
  const moved: BoxDraft['items'] = [];
  for (const { lineId, qty } of units) {
    let need = qty;
    for (const l of left) {
      const take = l.orderLineId === lineId ? Math.min(need, l.qty) : 0;
      if (take === 0) continue;
      l.qty -= take;
      need -= take;
      moved.push({ orderLineId: lineId, qty: take, stockId: l.stockId });
    }
    if (need > 0) return false;
  }
  if (moved.length === 0 || left.every((l) => l.qty === 0)) return false;

  for (const l of left) {
    if (l.qty === 0) await tx.parcelLine.delete({ where: { id: l.id } });
    else await tx.parcelLine.update({ where: { id: l.id }, data: { qty: l.qty } });
  }
  const from = box.packBy ?? box.subOrder.shipBy ?? new Date();
  const packBy = new Date(from.getTime() + laterDays * 86_400_000);
  const boxNo = Math.max(...box.subOrder.parcels.map((p) => p.boxNo)) + 1;
  const created = await tx.parcel.create({
    data: {
      subOrderId: box.subOrderId,
      boxNo,
      warehouseId: box.warehouseId,
      way: box.way,
      status: 'waiting',
      packBy,
      splitFromId: box.id,
      lines: { create: mergeItems(moved) },
    },
    select: { id: true },
  });
  return { id: created.id, boxNo, packBy };
}

/** `null` for a part without box codes. Two boxes are written as "P-AAAAA, P-BBBBB". */
export function parcelCodesText(boxes: readonly { parcelCode: string | null }[]): string | null {
  const codes = boxes.flatMap((b) => (b.parcelCode === null ? [] : [b.parcelCode]));
  return codes.length > 0 ? codes.join(', ') : null;
}

/** "Box 1 of 2" in events and notices; nothing when the part has one box. */
export function boxOfPart(boxNo: number, boxCount: number): { boxNo?: number; boxCount?: number } {
  return boxCount > 1 ? { boxNo, boxCount } : {};
}
