import type { Prisma } from '@shopnetic/db';
import {
  canCancelBox,
  isBoxLate,
  labelFailureCodeSchema,
  OPEN_LABEL_STATUSES,
  trackingStatusSchema,
  type ActorType,
  type BoxRefund,
  type BoxTrackingEvent,
  type OrderBox,
  type SellerBoxLabel,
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
  way: true,
  updatedAt: true,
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
  /** The label that counts for this box (`boxLabels`); none for own staff. */
  label?: BoxLabelWithEvents | null;
}

export function safeTrackingUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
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
    way: box.way,
    trackingNo: reader.label?.status === 'bought' ? reader.label.trackingNo : null,
    trackingUrl:
      reader.label?.status === 'bought' ? safeTrackingUrl(reader.label.trackingUrl) : null,
    trackingEvents: reader.label?.trackingEvents ?? [],
  };
}

/** What the order pages need of a carrier label (plan/50 SH-T37). Never the cost. */
export const boxLabelSelect = {
  id: true,
  parcelId: true,
  status: true,
  carrier: true,
  service: true,
  estDays: true,
  trackingNo: true,
  trackingUrl: true,
  failureCode: true,
  fileKey: true,
  costMinor: true,
  createdAt: true,
} satisfies Prisma.ShippingLabelSelect;

export type BoxLabelRow = Prisma.ShippingLabelGetPayload<{ select: typeof boxLabelSelect }>;
export type BoxLabelWithEvents = BoxLabelRow & { trackingEvents?: BoxTrackingEvent[] };

/**
 * The label that counts for each box: the open one, otherwise the newest one that was ours (a
 * second label of the same rate, voided by the job, never counts). Also loads tracking scans
 * (newest first, no PII or raw event refs) when `trackingEvent` is available on `db`.
 */
export async function boxLabels(
  db: Pick<Prisma.TransactionClient, 'shippingLabel'> &
    Partial<Pick<Prisma.TransactionClient, 'trackingEvent'>>,
  boxIds: readonly string[],
): Promise<ReadonlyMap<string, BoxLabelWithEvents>> {
  if (boxIds.length === 0) return new Map();
  const rows = await db.shippingLabel.findMany({
    where: { parcelId: { in: [...boxIds] }, kind: 'outbound' },
    select: boxLabelSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const open: readonly string[] = OPEN_LABEL_STATUSES;
  const byBox = new Map<string, BoxLabelWithEvents>();
  for (const row of rows) {
    if (row.parcelId === null || row.failureCode === 'duplicate') continue;
    const known = byBox.get(row.parcelId);
    if (!known || (!open.includes(known.status) && open.includes(row.status))) {
      byBox.set(row.parcelId, row);
    }
  }
  if (db.trackingEvent && byBox.size > 0) {
    const byLabel = await labelTrackingEvents(
      { trackingEvent: db.trackingEvent },
      [...byBox.values()].map((l) => l.id),
    );
    for (const [boxId, label] of byBox) {
      const list = byLabel.get(label.id);
      if (list) byBox.set(boxId, { ...label, trackingEvents: list });
    }
  }
  return byBox;
}

/** The scans of labels, newest first: six fields, no PII or raw event refs (SH5b). */
export async function labelTrackingEvents(
  db: Pick<Prisma.TransactionClient, 'trackingEvent'>,
  labelIds: readonly string[],
): Promise<Map<string, BoxTrackingEvent[]>> {
  const byLabel = new Map<string, BoxTrackingEvent[]>();
  if (labelIds.length === 0) return byLabel;
  const events = await db.trackingEvent.findMany({
    where: { labelId: { in: [...labelIds] } },
    select: {
      labelId: true,
      status: true,
      substatus: true,
      eventAt: true,
      city: true,
      state: true,
      country: true,
    },
    orderBy: [{ eventAt: 'desc' }, { receivedAt: 'desc' }, { id: 'desc' }],
  });
  for (const ev of events) {
    if (!ev.labelId) continue;
    const parsed = trackingStatusSchema.safeParse(ev.status);
    if (!parsed.success) continue;
    const list = byLabel.get(ev.labelId) ?? [];
    list.push({
      status: parsed.data,
      substatus: ev.substatus,
      time: ev.eventAt.toISOString(),
      city: ev.city,
      state: ev.state,
      country: ev.country,
    });
    byLabel.set(ev.labelId, list);
  }
  return byLabel;
}

/** The seller's view of a label. */
export function sellerBoxLabel(row: BoxLabelRow | null | undefined): SellerBoxLabel | null {
  if (!row) return null;
  const failure = labelFailureCodeSchema.safeParse(row.failureCode);
  return {
    id: row.id,
    status: row.status,
    carrier: row.carrier,
    service: row.service,
    estDays: row.estDays,
    trackingNo: row.trackingNo,
    failureCode: failure.success ? failure.data : null,
    hasFile: row.fileKey !== null,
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
