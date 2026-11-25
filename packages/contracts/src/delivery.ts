import { z } from 'zod';
import { paymentMethodTypeSchema, subOrderStatusSchema } from './orders.js';

/**
 * Delivery staff screens (plan/42 sections 7 and 8, OL-4). The id is the sub-order id. Name, address
 * and phone are filled only for the parcels of the staff member who asks.
 */
export const DELIVERY_VIEWS = ['pickup', 'mine'] as const;
export const deliveryViewSchema = z.enum(DELIVERY_VIEWS);
export type DeliveryView = z.infer<typeof deliveryViewSchema>;

/** The P- and 5 characters without 0, O, 1, I, L that the seller writes on the box. */
export const PARCEL_CODE_LENGTH = 5;
export const PARCEL_CODE_PATTERN = /^P-[2-9A-HJKMNP-Z]{5}$/;

/** Accepts "p-7f3k2", "7F3K2" and "P 7F3K2"; null when it cannot be a parcel code. */
export function normalizeParcelCode(text: string): string | null {
  const plain = text.toUpperCase().replace(/[^0-9A-Z]/g, '');
  // "P-" typed out is a prefix; "PABCD" alone is a code that starts with P.
  const prefixed = /^\s*P[^0-9A-Z]/i.test(text) || plain.length === PARCEL_CODE_LENGTH + 1;
  const body = prefixed && plain.startsWith('P') ? plain.slice(1) : plain;
  const code = `P-${body}`;
  return PARCEL_CODE_PATTERN.test(code) ? code : null;
}

/** checking: the bank has not answered yet. declined: refused, may be tried again. */
export const parcelPaymentSchema = z.enum(['ok', 'checking', 'declined', 'blocked']);
export type ParcelPayment = z.infer<typeof parcelPaymentSchema>;

export const deliveryPlaceSchema = z.object({
  name: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  state: z.string().nullable(),
  postalCode: z.string(),
});
export type DeliveryPlace = z.infer<typeof deliveryPlaceSchema>;

export const deliveryReceiverSchema = deliveryPlaceSchema.extend({
  phone: z.string().nullable(),
});
export type DeliveryReceiver = z.infer<typeof deliveryReceiverSchema>;

export const deliveryParcelSchema = z.object({
  id: z.string().uuid(),
  orderNumber: z.string(),
  status: subOrderStatusSchema,
  shopName: z.string(),
  itemCount: z.number().int().min(0),
  paymentMethodType: paymentMethodTypeSchema,
  /** When the seller packed it: how long it waits. */
  packedAt: z.string().datetime().nullable(),
  /** Where the seller keeps it; more than one when the items come from several warehouses. */
  pickupPlaces: z.array(deliveryPlaceSchema),
  toCity: z.string(),
  toState: z.string(),
  mine: z.boolean(),
  assignedAt: z.string().datetime().nullable(),
  pickedUpAt: z.string().datetime().nullable(),
  payment: parcelPaymentSchema,
  /** Only for my parcels. */
  receiver: deliveryReceiverSchema.nullable(),
  /** Only for my parcels after pickup: before, it has to be read from the box. */
  parcelCode: z.string().nullable(),
});
export type DeliveryParcel = z.infer<typeof deliveryParcelSchema>;

export const deliveryCountsSchema = z.object({
  pickup: z.number().int().min(0),
  mine: z.number().int().min(0),
});
export type DeliveryCounts = z.infer<typeof deliveryCountsSchema>;

export const deliveryListQuerySchema = z.object({
  view: deliveryViewSchema.default('pickup'),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type DeliveryListQuery = z.infer<typeof deliveryListQuerySchema>;

export const deliveryListResponseSchema = z.object({
  data: z.array(deliveryParcelSchema),
  meta: z.object({ nextCursor: z.string().nullable(), counts: deliveryCountsSchema }),
});
export interface DeliveryPage {
  data: DeliveryParcel[];
  nextCursor: string | null;
  counts: DeliveryCounts;
}

export const deliveryPickupRequestSchema = z
  .object({
    parcelCode: z
      .string()
      .max(32)
      .transform((v, ctx) => {
        const code = normalizeParcelCode(v);
        if (code) return code;
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'not a parcel code' });
        return z.NEVER;
      }),
  })
  .strict();
export type DeliveryPickupRequest = z.infer<typeof deliveryPickupRequestSchema>;
