import { z } from 'zod';
import type { SubOrderStatus } from './orders.js';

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
});
export type SellerOrderBox = z.infer<typeof sellerOrderBoxSchema>;

/**
 * The status of a seller part, worked out from its boxes (SH-T13). `current` still decides between
 * pending and confirmed: accepting is done once for the whole part. A cancelled box no longer
 * counts and a returned one is finished.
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
  if (live.every((s) => s === 'delivered' || s === 'returned')) return 'delivered';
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
    if (p.status === 'cancelled' || live.length < 2) return [p.status];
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

/** The box an order event is about; null when the order is one box or the event is about all. */
export function boxNoOf(payload: unknown): number | null {
  const parsed = z.object({ boxNo: z.number().int().min(1) }).safeParse(payload);
  return parsed.success ? parsed.data.boxNo : null;
}
