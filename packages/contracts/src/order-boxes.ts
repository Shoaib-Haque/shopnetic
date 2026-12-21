import { z } from 'zod';
import { actorTypeSchema, cancelReasonSchema, type ActorType } from './order-actors.js';
import type { SubOrderStatus } from './orders.js';
import {
  labelSizeHintSchema,
  sellerBoxLabelSchema,
  trackingStatusSchema,
} from './carrier-labels.js';
import { deliveryWaySchema } from './shipping.js';

/**
 * Boxes of a seller part (plan/50 section 4.4). Money stays on the seller part; what is packed,
 * picked up and delivered is followed per box.
 */
export const parcelStatusSchema = z.enum([
  'waiting',
  'packed',
  'picked_up',
  'delivered',
  'returning',
  'returned',
  'cancelled',
]);
export type ParcelStatus = z.infer<typeof parcelStatusSchema>;

/** At most this many boxes per seller part (SH-T18). */
export const MAX_BOXES_PER_PART = 5;
/** "Send the rest later": the new box gets this many more days (SH-P6). */
export const BOX_LATER_PACK_DAYS = 5;
/** A box still not packed this long after its date is cancelled and refunded by itself (SH-P7). */
export const BOX_LATE_CANCEL_DAYS = 7;

/** Money going back for one box; the same shape as the refund of a whole part. */
export const boxRefundSchema = z.object({
  amountMinor: z.number().int().min(0),
  done: z.boolean(),
  walletMinor: z.number().int().min(0).default(0),
});

export type BoxRefund = z.infer<typeof boxRefundSchema>;

/** One scan event shown on buyer/seller/admin order pages (plan/50 SH5b). No PII or raw refs. */
export const boxTrackingEventSchema = z.object({
  status: trackingStatusSchema,
  substatus: z.string().nullable(),
  time: z.string().datetime(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  country: z.string().nullable(),
});
export type BoxTrackingEvent = z.infer<typeof boxTrackingEventSchema>;

/** What every order page shows of a box. */
export const orderBoxSchema = z.object({
  id: z.string().uuid(),
  boxNo: z.number().int().min(1),
  status: parcelStatusSchema,
  items: z.array(
    z.object({ lineId: z.string().uuid(), title: z.string(), qty: z.number().int().min(1) }),
  ),
  packedAt: z.string().datetime().nullable(),
  pickedUpAt: z.string().datetime().nullable(),
  deliveredAt: z.string().datetime().nullable(),
  /** The day it must be packed. */
  packBy: z.string().datetime().nullable().default(null),
  /** Waiting although that day has passed. */
  late: z.boolean().default(false),
  /** Only when this box was cancelled by itself. */
  cancelledBy: actorTypeSchema.nullable().default(null),
  cancelReason: cancelReasonSchema.nullable().default(null),
  /** null: nothing is refunded for this box by itself. */
  refund: boxRefundSchema.nullable().default(null),
  /** This reader may cancel this one box. */
  canCancel: z.boolean().default(false),
  /** Own delivery staff or a carrier (plan/50 SH-T52). */
  way: deliveryWaySchema.default('own_staff'),
  /** The carrier's tracking number once its label is bought (SH-T37). */
  trackingNo: z.string().nullable().default(null),
  /** Carrier tracking link once its label is bought (`https://` only, else null). */
  trackingUrl: z.string().nullable().default(null),
  /** Tracking scans for carrier boxes, newest first (plan/50 SH5b). */
  trackingEvents: z.array(boxTrackingEventSchema).default([]),
});
export type OrderBox = z.infer<typeof orderBoxSchema>;

export const buyerOrderBoxSchema = orderBoxSchema.extend({
  /** From pickup until delivered; not when the box is paid in cash. */
  deliveryCode: z.string().nullable(),
});
export type BuyerOrderBox = z.infer<typeof buyerOrderBoxSchema>;

export const sellerOrderBoxSchema = orderBoxSchema.extend({
  /** null: an order before boxes whose units came from several warehouses. */
  warehouseName: z.string().nullable(),
  /** To write on the box; null until it is packed. */
  parcelCode: z.string().nullable(),
  /** "Send the rest later" is possible (SH-P6). */
  canSplit: z.boolean().default(false),
  /** The latest label of a carrier box (SH-T37); null for own staff or before the first try. */
  label: sellerBoxLabelSchema.nullable().default(null),
  /** Order page only, a carrier box that waits: what the "Get label" form starts with (SH-T41). */
  labelSize: labelSizeHintSchema.nullable().default(null),
  /** Order page only: "Get label" charges the buyer's card now (SH-T38). Never an amount. */
  labelCharges: z.boolean().default(false),
});
export type SellerOrderBox = z.infer<typeof sellerOrderBoxSchema>;

/**
 * The status of a seller part, worked out from its boxes (SH-T13). `current` still decides between
 * pending and confirmed: accepting is done once for the whole part. A cancelled box no longer
 * counts. One on its way back is refunded already, so the part does not wait for it (SH-P8).
 */
export function partStatusFromBoxes(
  current: SubOrderStatus,
  boxes: readonly ParcelStatus[],
): SubOrderStatus {
  if (boxes.length === 0) return current;
  const live = boxes.filter((s) => s !== 'cancelled');
  if (live.length === 0) return 'cancelled';
  if (live.every((s) => s === 'returned')) return 'returned';
  if (live.every((s) => s === 'returning' || s === 'returned')) return 'returning';
  if (live.every((s) => s === 'delivered' || s === 'returning' || s === 'returned')) {
    return 'delivered';
  }
  if (live.some((s) => s !== 'waiting' && s !== 'packed')) return 'picked_up';
  if (live.every((s) => s === 'packed')) return 'packed';
  return current === 'pending' ? 'pending' : 'confirmed';
}

/**
 * The statuses `rollupOrderStatus` works on: those of the boxes when a part has several, so the
 * order says "partly shipped" while one of two boxes is still with the seller.
 */
export function orderStatusInputs(
  parts: readonly { status: SubOrderStatus; boxes: readonly ParcelStatus[] }[],
): SubOrderStatus[] {
  return parts.flatMap((p): SubOrderStatus[] => {
    const live = p.boxes.filter((s) => s !== 'cancelled');
    if (p.status === 'cancelled' || p.status === 'delivered' || live.length < 2) return [p.status];
    return live.map((s) => (s === 'waiting' ? 'confirmed' : s));
  });
}

/**
 * The status that decides who may still cancel: a part with a packed box counts as packed although
 * other boxes wait, so the buyer cannot cancel a box that is ready for the driver.
 */
export function cancelStatusOf(
  status: SubOrderStatus,
  boxes: readonly ParcelStatus[],
): SubOrderStatus {
  const early = status === 'pending' || status === 'confirmed';
  return early && boxes.includes('packed') ? 'packed' : status;
}

/** Units per order line the buyer has: what is in a delivered box. */
export function arrivedUnits(
  boxes: readonly {
    status: ParcelStatus;
    items: readonly { lineId: string; qty: number }[];
  }[],
): ReadonlyMap<string, number> {
  const units = new Map<string, number>();
  for (const { status, items } of boxes) {
    if (status !== 'delivered') continue;
    for (const { lineId, qty } of items) units.set(lineId, (units.get(lineId) ?? 0) + qty);
  }
  return units;
}

/** Still to be packed although its day has passed. */
export function isBoxLate(box: { status: ParcelStatus; packBy: Date | null }, now: Date): boolean {
  return box.status === 'waiting' && box.packBy !== null && box.packBy < now;
}

/**
 * One box can be cancelled by itself after another one has left (SH-T16); before that the whole
 * part is cancelled. The buyer only when the box is late. A part that was charged although nothing
 * has left (a carrier label, SH-T46): only the deadline job, for a box 7 days late (SH-P7).
 */
export function canCancelBox(
  partHasLeft: boolean,
  box: { status: ParcelStatus; packBy: Date | null },
  by: ActorType,
  now: Date,
  captured = false,
): boolean {
  if (!partHasLeft) return captured && by === 'system' && isBoxLate(box, now);
  if (by === 'buyer' || by === 'system') return isBoxLate(box, now);
  return box.status === 'waiting' || box.status === 'packed';
}

/**
 * How a whole seller part is cancelled (plan/50 SH-T45), the one rule for buyer, seller, admin and
 * the jobs: `void` gives the card hold back; `refund_part` pays a part that was already charged
 * (a carrier label) back as a whole, shipping and tax included. `null`: this actor may not cancel
 * it; from the first capture on the buyer can no longer cancel. Whether the status allows a
 * cancel at all is still `canTransition`.
 */
export type PartCancelPath = 'void' | 'refund_part';

export function cancelPathOf(captured: boolean, by: ActorType): PartCancelPath | null {
  if (!captured) return 'void';
  return by === 'buyer' ? null : 'refund_part';
}

/**
 * "Send the rest later" (SH-P6, SH-T18): an accepted part paid by card or wallet, a box that is not
 * packed, was not made by a split itself and has more than one unit.
 */
export function canSplitBox(
  part: { status: SubOrderStatus; isCod: boolean; isReplacement: boolean; boxCount: number },
  box: { status: ParcelStatus; units: number; isSplit: boolean },
): boolean {
  return (
    (part.status === 'confirmed' || part.status === 'picked_up') &&
    !part.isCod &&
    !part.isReplacement &&
    part.boxCount < MAX_BOXES_PER_PART &&
    box.status === 'waiting' &&
    !box.isSplit &&
    box.units > 1
  );
}

/** The box an order event is about; null when the order is one box or the event is about all. */
export function boxNoOf(payload: unknown): number | null {
  const parsed = z.object({ boxNo: z.number().int().min(1) }).safeParse(payload);
  return parsed.success ? parsed.data.boxNo : null;
}
