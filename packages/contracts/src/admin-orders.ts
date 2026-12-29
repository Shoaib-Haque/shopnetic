import { z } from 'zod';
import { addressViewSchema } from './address.js';
import { deliveryStaffSchema, parcelPaymentSchema } from './delivery.js';
import {
  CANCEL_NOTE_MAX,
  actorTypeSchema,
  cancelReasonSchema,
  deliveryAttemptReasonSchema,
  orderStatusSchema,
  paymentMethodTypeSchema,
  staffCancelReasonSchema,
  subOrderStatusSchema,
} from './orders.js';
import { orderSpendTierUseViewSchema } from './spend-tiers.js';
import { orderDealUseViewSchema } from './bogo-deals.js';
import { parcelReturnSummarySchema } from './returns.js';
import { documentParcelStatusSchema, documentViewSchema } from './documents.js';
import { sellerOrderBoxSchema } from './order-boxes.js';
import { labelAttentionReasonSchema } from './carrier-labels.js';

/**
 * Orders for staff with `order:manage` (plan/42 section 8, OL-7a). Admins see the buyer's contact
 * details; every change is audited.
 */
export const ADMIN_ORDER_NOTE_MIN = 3;
export const ADMIN_ORDER_SEARCH_MAX = 100;

/** Why an admin sends a parcel back after pickup. The buyer gets everything back (OL-D25). */
export const sendBackReasonSchema = z.enum(['damaged', 'wrong_item', 'buyer_request', 'other']);
export type SendBackReason = z.infer<typeof sendBackReasonSchema>;

export const adminOrderListQuerySchema = z.object({
  /** Order number (or a part of it) or the buyer's email. */
  q: z.string().trim().max(ADMIN_ORDER_SEARCH_MAX).optional(),
  status: orderStatusSchema.optional(),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminOrderListQuery = z.infer<typeof adminOrderListQuerySchema>;

export const adminOrderSummarySchema = z.object({
  id: z.string().uuid(),
  orderNumber: z.string(),
  status: orderStatusSchema,
  placedAt: z.string().datetime(),
  buyerName: z.string(),
  /** `null`: the account was deleted. */
  buyerEmail: z.string().nullable(),
  city: z.string(),
  state: z.string(),
  paymentMethodType: paymentMethodTypeSchema,
  grandTotalMinor: z.number().int().min(0),
  parcelCount: z.number().int().min(0),
  /** A parcel is not picked up although ship-by has passed. */
  late: z.boolean(),
  /** plan/55: waits for a decision on the "Order checks" page. */
  isBeingChecked: z.boolean().default(false),
});
export type AdminOrderSummary = z.infer<typeof adminOrderSummarySchema>;

export const adminOrderListResponseSchema = z.object({
  data: z.array(adminOrderSummarySchema),
  meta: z.object({ nextCursor: z.string().nullable() }),
});
export interface AdminOrderPage {
  data: AdminOrderSummary[];
  nextCursor: string | null;
}

/** One tax transaction in Stripe: the sale, or a reversal (negative). */
export const adminTaxTransactionSchema = z.object({
  kind: z.enum(['sale', 'reversal']),
  stripeRef: z.string(),
  amountTaxMinor: z.number().int(),
  createdAt: z.string().datetime(),
  /** Stripe test dashboard page of the transaction. */
  dashboardUrl: z.string().url().nullable(),
});
export type AdminTaxTransaction = z.infer<typeof adminTaxTransactionSchema>;

export const adminParcelTaxSchema = z.object({
  shippingTaxMinor: z.number().int().min(0),
  /** The buyer was tax exempt when the parcel was placed. */
  exempt: z.boolean(),
  /** Stripe Tax calculation id (`taxcalc_…`). */
  calculationRef: z.string().nullable(),
  transactions: z.array(adminTaxTransactionSchema),
});
export type AdminParcelTax = z.infer<typeof adminParcelTaxSchema>;

/** A box on the admin order page. */
export const adminOrderBoxSchema = sellerOrderBoxSchema.extend({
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
  withoutCodeReason: z.string().nullable(),
  flaggedAt: z.string().datetime().nullable(),
  flagCheckedAt: z.string().datetime().nullable(),
  /** Picked up, not delivered: an admin may send this one box back. */
  canSendBack: z.boolean().default(false),
  /** The bank refused the refund of this box; an admin can ask again. */
  refundFailed: z.boolean().default(false),
  /** Why this box's label needs admin attention, if any (plan/50 SH5b). */
  attentionReason: labelAttentionReasonSchema.nullable().default(null),
  /** Box concurrency token for admin actions such as "Lost by carrier". */
  updatedAt: z.string().datetime().optional(),
  /** Carrier box with a bought label still open (waiting/packed/picked_up): admin can mark lost. */
  canMarkLost: z.boolean().default(false),
});
export type AdminOrderBox = z.infer<typeof adminOrderBoxSchema>;

export const adminOrderParcelSchema = z.object({
  id: z.string().uuid(),
  /** plan/47 RT5 (RT-P9): a replacement parcel (priced 0) for this return; "Replacement" badge. */
  replacementOfReturnNumber: z.string().nullable().optional(),
  sellerName: z.string(),
  status: subOrderStatusSchema,
  shipBy: z.string().datetime().nullable(),
  late: z.boolean(),
  itemsSubtotalMinor: z.number().int().min(0),
  platformDiscountMinor: z.number().int().min(0).default(0),
  sellerDiscountMinor: z.number().int().min(0).default(0),
  platformShippingDiscountMinor: z.number().int().min(0).default(0),
  sellerShippingDiscountMinor: z.number().int().min(0).default(0),
  shippingMinor: z.number().int().min(0),
  taxMinor: z.number().int().min(0),
  totalMinor: z.number().int().min(0),
  commissionMinor: z.number().int().min(0).nullable(),
  lines: z.array(
    z.object({
      id: z.string().uuid(),
      title: z.string(),
      qty: z.number().int().min(1),
      unitPriceMinor: z.number().int().min(0),
      lineTotalMinor: z.number().int().min(0),
      dealDiscountMinor: z.number().int().min(0).default(0),
      /** C5 volume % that set the unit price; 0 when none (VP6). */
      volumeBps: z.number().int().min(0).max(5000).default(0),
      /** Stripe tax code used (plan/33 TX-T19); null on orders before Stripe Tax. */
      taxCode: z.string().nullable().default(null),
      /** Tax of this line including its share of shipping tax. */
      taxMinor: z.number().int().min(0).default(0),
      platformDiscountMinor: z.number().int().min(0).default(0),
      sellerDiscountMinor: z.number().int().min(0).default(0),
      campaignEntryId: z.string().uuid().nullable().optional(),
      campaignName: z.string().nullable().optional(),
      campaignPlatformDiscountMinor: z.number().int().min(0).default(0),
      /** The seller's part of the campaign discount; codes and deals are not in it. */
      campaignSellerDiscountMinor: z.number().int().min(0).default(0),
    }),
  ),
  /** Stripe Tax facts (plan/33 TX-T19); null when the parcel was taxed at the fake rate. */
  tax: adminParcelTaxSchema.nullable().default(null),
  boxes: z.array(adminOrderBoxSchema).default([]),
  /** From here to `flagCheckedAt`: the first box. `boxes` has them all. */
  parcelCode: z.string().nullable(),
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
  withoutCodeReason: z.string().nullable(),
  flaggedAt: z.string().datetime().nullable(),
  flagCheckedAt: z.string().datetime().nullable(),
  payment: parcelPaymentSchema,
  refund: z
    .object({
      status: z.enum(['pending', 'succeeded', 'failed']),
      amountMinor: z.number().int().min(0),
    })
    .nullable(),
  chargeback: z
    .object({
      id: z.string().uuid(),
      disputeRef: z.string(),
      amountMinor: z.number().int().min(0),
      feeMinor: z.number().int().min(0),
      reason: z.string(),
      status: z.string(),
      evidenceDueBy: z.string().datetime().nullable(),
      openedAt: z.string().datetime(),
      closedAt: z.string().datetime().nullable(),
      outcome: z.enum(['won', 'lost']).nullable(),
    })
    .nullable()
    .default(null),
  cancelledBy: actorTypeSchema.nullable(),
  cancelReason: cancelReasonSchema.nullable(),
  cancelNote: z.string().nullable(),
  /** Before pickup and while the bank is not being asked. */
  canCancel: z.boolean(),
  /** Picked up and not yet delivered or going back. */
  canSendBack: z.boolean(),
  /** Send it back as `expectedUpdatedAt`. */
  updatedAt: z.string().datetime(),
  /** Invoice and credit notes for this parcel (plan/46 INV-T14). */
  documents: z.array(documentViewSchema).default([]),
  documentStatus: documentParcelStatusSchema.default('none'),
  /** Read-only returns on this parcel (plan/47 RT1). */
  returns: z.array(parcelReturnSummarySchema).optional(),
});
export type AdminOrderParcel = z.infer<typeof adminOrderParcelSchema>;

export const adminOrderEventSchema = z.object({
  id: z.string().uuid(),
  subOrderId: z.string().uuid().nullable(),
  type: z.string(),
  actorType: actorTypeSchema.nullable(),
  actorEmail: z.string().nullable(),
  payload: z.record(z.unknown()),
  createdAt: z.string().datetime(),
});
export type AdminOrderEvent = z.infer<typeof adminOrderEventSchema>;

/** Where the parcels go; the parts of the saved address a person needs. */
export const adminShippingAddressSchema = addressViewSchema.pick({
  fullName: true,
  line1: true,
  line2: true,
  city: true,
  state: true,
  postalCode: true,
  phone: true,
});
export type AdminShippingAddress = z.infer<typeof adminShippingAddressSchema>;

export const adminOrderDetailSchema = z.object({
  id: z.string().uuid(),
  orderNumber: z.string(),
  status: orderStatusSchema,
  isBeingChecked: z.boolean().default(false),
  placedAt: z.string().datetime(),
  paymentMethodType: paymentMethodTypeSchema,
  itemsSubtotalMinor: z.number().int().min(0),
  shippingTotalMinor: z.number().int().min(0),
  taxTotalMinor: z.number().int().min(0),
  discountTotalMinor: z.number().int().min(0).default(0),
  shippingDiscountTotalMinor: z.number().int().min(0).default(0),
  grandTotalMinor: z.number().int().min(0),
  buyer: z.object({ accountId: z.string().uuid(), email: z.string().nullable() }),
  /** `null`: the saved address cannot be read. */
  shippingAddress: adminShippingAddressSchema.nullable(),
  parcels: z.array(adminOrderParcelSchema),
  events: z.array(adminOrderEventSchema),
  spendTiers: z.array(orderSpendTierUseViewSchema).default([]),
  deals: z.array(orderDealUseViewSchema).default([]),
});
export type AdminOrderDetail = z.infer<typeof adminOrderDetailSchema>;

const adminNoteSchema = z.string().trim().min(ADMIN_ORDER_NOTE_MIN).max(CANCEL_NOTE_MAX);

/** Before pickup: the hold is released and the stock goes back (except out of stock, damaged). */
export const adminCancelRequestSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime(),
    /** Only this box, after another one has left (plan/50 SH-T16). */
    boxId: z.string().uuid().optional(),
    reason: staffCancelReasonSchema,
    note: adminNoteSchema,
  })
  .strict();
export type AdminCancelRequest = z.infer<typeof adminCancelRequestSchema>;

/** After pickup: the same way back as a failed delivery, with a full refund of what goes back. */
export const sendBackRequestSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime(),
    /** Without it every box that is with delivery. */
    boxId: z.string().uuid().optional(),
    reason: sendBackReasonSchema,
    note: adminNoteSchema,
  })
  .strict();
export type SendBackRequest = z.infer<typeof sendBackRequestSchema>;
