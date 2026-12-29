import { z } from 'zod';
import {
  deliveryAttemptReasonSchema,
  paymentMethodTypeSchema,
  subOrderStatusSchema,
  type DeliveryAttemptReason,
} from './orders.js';

/**
 * Delivery staff screens (plan/42 sections 7 and 8, OL-4). One entry is one box and the id is the id
 * of the box (plan/50 SH2). Name, address and phone are filled only for the parcels of the staff member who asks.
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
  /** plan/47 RT5 (RT-P9): a replacement parcel (priced 0) for this return; "Replacement" badge. */
  replacementOfReturnNumber: z.string().nullable().optional(),
  orderNumber: z.string(),
  status: subOrderStatusSchema,
  /** "Box 1 of 2" of what this shop sends for the order. */
  boxNo: z.number().int().min(1).default(1),
  boxCount: z.number().int().min(1).default(1),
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
  /** Cash on delivery, my parcels only: the exact amount to take at the door. */
  cashMinor: z.number().int().min(1).nullable(),
  /**
   * plan/47 RT4: a cash-on-delivery parcel the buyer's wallet paid in full. No cash at the door;
   * delivered with the buyer's code.
   */
  walletPaidAll: z.boolean().optional(),
  /** Failed attempts so far. */
  attempts: z.number().int().min(0),
  /** A further failed attempt counts only from here on. */
  nextAttemptAt: z.string().datetime().nullable(),
  /** Only for my parcels, until delivered or going back. */
  receiver: deliveryReceiverSchema.nullable(),
  /** Only for my parcels after pickup: before, it has to be read from the box. */
  parcelCode: z.string().nullable(),
});
export type DeliveryParcel = z.infer<typeof deliveryParcelSchema>;

export const deliveryCountsSchema = z.object({
  pickup: z.number().int().min(0),
  mine: z.number().int().min(0),
  /** Cash this staff member has and has not handed in. */
  cashMinor: z.number().int().min(0),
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

/** Owner decisions 2026-11-25. */
export const DELIVERY_MAX_ATTEMPTS = 3;
export const DELIVERY_ATTEMPT_GAP_HOURS = 4;
export const DELIVERY_CODE_LENGTH = 6;
export const DELIVERY_CODE_MAX_TRIES = 5;
export const ATTEMPT_NOTE_MAX = 500;
export const RECEIVED_BY_MAX = 100;
export const WITHOUT_CODE_REASON_MIN = 3;
export const WITHOUT_CODE_REASON_MAX = 500;

/** These are never tried again: the parcel goes back to the seller at once. */
export const RETURN_AT_ONCE: readonly DeliveryAttemptReason[] = [
  'refused',
  'wrong_address',
  'damaged',
];

/** What a failed attempt leads to; `attemptNo` counts from 1. */
export function goesBack(reason: DeliveryAttemptReason, attemptNo: number): boolean {
  return RETURN_AT_ONCE.includes(reason) || attemptNo >= DELIVERY_MAX_ATTEMPTS;
}

/** Cash parcels that count against the buyer (OL-D24); a damaged one is not the buyer's fault. */
export function countsAsUnpaid(reason: DeliveryAttemptReason, attemptNo: number): boolean {
  if (reason === 'refused') return true;
  return attemptNo >= DELIVERY_MAX_ATTEMPTS && ['nobody_home', 'wrong_address'].includes(reason);
}

export const attemptFailedRequestSchema = z
  .object({
    /** The attempt this is; sent twice it is recorded once. */
    attemptNo: z.number().int().min(1).max(DELIVERY_MAX_ATTEMPTS),
    reason: deliveryAttemptReasonSchema,
    note: z.string().trim().max(ATTEMPT_NOTE_MAX).optional(),
  })
  .strict()
  .refine((v) => v.reason !== 'other' || Boolean(v.note), {
    path: ['note'],
    message: 'note is required for reason other',
  });
export type AttemptFailedRequest = z.infer<typeof attemptFailedRequestSchema>;

const receivedBySchema = z.string().trim().min(1).max(RECEIVED_BY_MAX);

/**
 * With the buyer's code, without it and with a reason (flagged for admin, OL-D8), or with the exact
 * cash of a cash on delivery parcel.
 */
export const deliverRequestSchema = z.union([
  z
    .object({
      receivedBy: receivedBySchema,
      code: z.string().regex(new RegExp(`^\\d{${DELIVERY_CODE_LENGTH}}$`)),
    })
    .strict(),
  z
    .object({
      receivedBy: receivedBySchema,
      withoutCodeReason: z
        .string()
        .trim()
        .min(WITHOUT_CODE_REASON_MIN)
        .max(WITHOUT_CODE_REASON_MAX),
    })
    .strict(),
  z.object({ receivedBy: receivedBySchema, cashMinor: z.number().int().min(1) }).strict(),
]);
export type DeliverRequest = z.infer<typeof deliverRequestSchema>;

/** Deadlines for the sweeper and admin lists (plan/42 sections 3, 5, 8, 11, OL-7b). */
export const HOLD_EXPIRY_REMIND_HOURS = 48;
export const HOLD_EXPIRY_URGENT_HOURS = 48;
export const HOLD_EXPIRY_CANCEL_HOURS = 12;
export const DELIVERY_OVERDUE_DAYS = 5;
export const COD_UNPICKED_CANCEL_DAYS = 7;
/** A card parcel paid wholly with the wallet has no card hold that runs out (RV-66). */
export const WALLET_UNPICKED_CANCEL_DAYS = 7;

/** "All parcels" of staff with `order:manage`. No buyer name, address or phone. */
export const ADMIN_PARCEL_VIEWS = ['active', 'attention', 'waiting_pickup', 'overdue'] as const;
export const adminParcelViewSchema = z.enum(ADMIN_PARCEL_VIEWS);
export type AdminParcelView = z.infer<typeof adminParcelViewSchema>;

export const deliveryStaffSchema = z.object({ id: z.string().uuid(), email: z.string() });
export type DeliveryStaff = z.infer<typeof deliveryStaffSchema>;

export const adminParcelSchema = z.object({
  /** The box, like `deliveryParcelSchema`. */
  id: z.string().uuid(),
  boxNo: z.number().int().min(1).default(1),
  boxCount: z.number().int().min(1).default(1),
  /** plan/47 RT5 (RT-P9): a replacement parcel (priced 0) for this return; "Replacement" badge. */
  replacementOfReturnNumber: z.string().nullable().optional(),
  /** plan/47 RT4: a cash-on-delivery parcel the wallet paid in full; no "Cash on delivery" badge. */
  walletPaidAll: z.boolean().optional(),
  orderId: z.string().uuid(),
  orderNumber: z.string(),
  status: subOrderStatusSchema,
  shopName: z.string(),
  toCity: z.string(),
  toState: z.string(),
  paymentMethodType: paymentMethodTypeSchema,
  payment: parcelPaymentSchema,
  packedAt: z.string().datetime().nullable(),
  pickedUpAt: z.string().datetime().nullable(),
  deliveredAt: z.string().datetime().nullable(),
  /** When the card hold runs out; used on "Waiting for pickup" (red within 48h). */
  authExpiresAt: z.string().datetime().nullable(),
  assignedTo: deliveryStaffSchema.nullable(),
  attempts: z.array(
    z.object({
      attemptNo: z.number().int().min(1),
      reason: deliveryAttemptReasonSchema,
      note: z.string().nullable(),
      staffEmail: z.string().nullable(),
      createdAt: z.string().datetime(),
    }),
  ),
  receivedBy: z.string().nullable(),
  /** Delivered without the buyer's code. */
  withoutCodeReason: z.string().nullable(),
  flaggedAt: z.string().datetime().nullable(),
  /** An admin looked at the flag; it leaves "Needs attention". */
  flagCheckedAt: z.string().datetime().nullable(),
  refund: z
    .object({
      status: z.enum(['pending', 'succeeded', 'failed']),
      amountMinor: z.number().int().min(0),
    })
    .nullable(),
});
export type AdminParcel = z.infer<typeof adminParcelSchema>;

export const adminParcelListQuerySchema = z.object({
  view: adminParcelViewSchema.default('active'),
  cursor: z.string().min(1).max(120).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminParcelListQuery = z.infer<typeof adminParcelListQuerySchema>;

export const adminParcelListResponseSchema = z.object({
  data: z.array(adminParcelSchema),
  meta: z.object({
    nextCursor: z.string().nullable(),
    counts: z.object({
      active: z.number().int().min(0),
      attention: z.number().int().min(0),
      waiting_pickup: z.number().int().min(0),
      overdue: z.number().int().min(0),
    }),
  }),
});
export interface AdminParcelPage {
  data: AdminParcel[];
  nextCursor: string | null;
  counts: Record<AdminParcelView, number>;
}

/** `null`: back to the shared list, only before pickup. */
export const reassignRequestSchema = z
  .object({
    staffAccountId: z.string().uuid().nullable(),
    expectedAssignedTo: z.string().uuid().nullable(),
  })
  .strict();
export type ReassignRequest = z.infer<typeof reassignRequestSchema>;
