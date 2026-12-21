import { z } from 'zod';
import { deliveryAttemptReasonSchema } from './delivery-reasons.js';
import { warehouseAddressSchema } from './inventory.js';
import { labelFailureCodeSchema, labelStatusSchema } from './carrier-labels.js';
import { boxTrackingEventSchema } from './order-boxes.js';
import { deliveryWaySchema } from './shipping.js';

/**
 * Returns, replacements and buyer wallet contracts (plan/47 RT-T1 – RT-T6, RT-T14).
 */

export const returnStatusSchema = z.enum([
  'requested',
  'approved',
  'pickup_assigned',
  'in_transit',
  'received',
  'accepted',
  'rejected',
  'under_review',
  'sending_back',
  'refunded',
  'replacement_sent',
  'closed',
  'cancelled',
]);
export type ReturnStatus = z.infer<typeof returnStatusSchema>;

export const returnResolutionSchema = z.enum(['refund', 'replace']);
export type ReturnResolution = z.infer<typeof returnResolutionSchema>;

export const returnReasonKindSchema = z.enum(['seller_fault', 'changed_mind']);
export type ReturnReasonKind = z.infer<typeof returnReasonKindSchema>;

export const sellerFaultReasonSchema = z.enum([
  'damaged',
  'defective',
  'wrong_item',
  'not_as_described',
  'missing_parts',
]);
export type SellerFaultReason = z.infer<typeof sellerFaultReasonSchema>;

export const changedMindReasonSchema = z.enum([
  'no_longer_needed',
  'ordered_by_mistake',
  'better_price',
]);
export type ChangedMindReason = z.infer<typeof changedMindReasonSchema>;

export const returnReasonSchema = z.enum([
  'damaged',
  'defective',
  'wrong_item',
  'not_as_described',
  'missing_parts',
  'no_longer_needed',
  'ordered_by_mistake',
  'better_price',
]);
export type ReturnReason = z.infer<typeof returnReasonSchema>;

const SELLER_FAULT_REASONS = new Set<string>(sellerFaultReasonSchema.options);

export function reasonKindFor(reason: ReturnReason): ReturnReasonKind {
  return SELLER_FAULT_REASONS.has(reason) ? 'seller_fault' : 'changed_mind';
}

export const returnInspectionSchema = z.enum(['resellable', 'damaged', 'rejected']);
export type ReturnInspection = z.infer<typeof returnInspectionSchema>;

export const returnFeePayerSchema = z.enum(['buyer', 'seller']);
export type ReturnFeePayer = z.infer<typeof returnFeePayerSchema>;

export const returnNotAllowedReasonSchema = z.enum([
  'window_closed',
  'not_returnable',
  'already_returned',
  'dispute_open',
  'not_delivered',
]);
export type ReturnNotAllowedReason = z.infer<typeof returnNotAllowedReasonSchema>;

export const returnNotAllowedErrorSchema = z.object({
  code: z.literal('RETURN_NOT_ALLOWED'),
  reason: returnNotAllowedReasonSchema,
});
export type ReturnNotAllowedError = z.infer<typeof returnNotAllowedErrorSchema>;

export const RETURN_NUMBER_REGEX = /^RT-\d{6}-[0-9A-HJKMNP-TV-Z]{6}$/;

export const createReturnLineSchema = z
  .object({
    orderLineId: z.string().uuid(),
    qty: z.number().int().min(1),
    reason: returnReasonSchema,
    note: z.string().trim().max(500).nullable().optional(),
    photos: z.array(z.string().trim().min(1).max(300)).max(5).default([]),
  })
  .superRefine((val, ctx) => {
    if (reasonKindFor(val.reason) === 'seller_fault' && val.photos.length < 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['photos'],
        message: 'At least 1 photo is required for seller-fault reasons',
      });
    }
  });
export type CreateReturnLine = z.infer<typeof createReturnLineSchema>;

function refineReplacementReasons(
  val: { resolution: ReturnResolution; lines: Array<{ reason: ReturnReason }> },
  ctx: z.RefinementCtx,
): void {
  if (val.resolution === 'replace') {
    const hasChangedMind = val.lines.some((l) => reasonKindFor(l.reason) === 'changed_mind');
    if (hasChangedMind) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['resolution'],
        message: 'Replacement is only offered for seller-fault reasons',
      });
    }
  }
}

export const createReturnBodyObjectSchema = z.object({
  resolution: returnResolutionSchema,
  lines: z.array(createReturnLineSchema).min(1).max(100),
});

export const createReturnBodySchema =
  createReturnBodyObjectSchema.superRefine(refineReplacementReasons);
export type CreateReturnBody = z.infer<typeof createReturnBodySchema>;

export const createReturnRequestSchema = createReturnBodyObjectSchema
  .extend({
    subOrderId: z.string().uuid(),
  })
  .superRefine(refineReplacementReasons);
export type CreateReturnRequest = z.infer<typeof createReturnRequestSchema>;

export const refundBreakdownSchema = z.object({
  itemsMinor: z.number().int().nonnegative(),
  itemTaxMinor: z.number().int().nonnegative(),
  shippingMinor: z.number().int().nonnegative(),
  shippingTaxMinor: z.number().int().nonnegative(),
  pickupFeeMinor: z.number().int().nonnegative(),
  walletPartMinor: z.number().int().nonnegative(),
  totalMinor: z.number().int().nonnegative(),
});
export type RefundBreakdown = z.infer<typeof refundBreakdownSchema>;

export const returnLineViewSchema = z.object({
  id: z.string().uuid(),
  orderLineId: z.string().uuid(),
  title: z.string(),
  qty: z.number().int().min(1),
  reason: returnReasonSchema,
  note: z.string().nullable(),
  photos: z.array(z.string()),
  inspection: returnInspectionSchema.nullable(),
  inspectionNote: z.string().nullable(),
  inspectionPhotos: z.array(z.string()),
});
export type ReturnLineView = z.infer<typeof returnLineViewSchema>;

export const returnEventViewSchema = z.object({
  id: z.string().uuid(),
  type: z.string(),
  payload: z.record(z.unknown()),
  actorType: z.enum(['buyer', 'seller', 'staff', 'system']).nullable(),
  createdAt: z.string().datetime(),
});
export type ReturnEventView = z.infer<typeof returnEventViewSchema>;

export const returnAttemptViewSchema = z.object({
  id: z.string().uuid(),
  attemptNo: z.number().int().min(1),
  reason: deliveryAttemptReasonSchema,
  note: z.string().nullable(),
  /** plan/47 RT5: a failed visit on the send-back trip (to the buyer). */
  toBuyer: z.boolean().default(false),
  createdAt: z.string().datetime(),
});
export type ReturnAttemptView = z.infer<typeof returnAttemptViewSchema>;

/**
 * Money state of an accepted return (plan/47 RT3, RT4). `failed`: the card refund was refused for
 * good; admin can retry. `walletMinor`: the part paid back to the Shopnetic wallet (all of it for
 * cash on delivery, RT-D4). `wallet_pending` is kept for old clients and no longer sent.
 */
export const returnRefundStateSchema = z.object({
  status: z.enum(['pending', 'succeeded', 'failed', 'wallet_pending']),
  amountMinor: z.number().int().nonnegative(),
  walletMinor: z.number().int().nonnegative().default(0),
  failureCode: z.string().nullable(),
  succeededAt: z.string().datetime().nullable(),
});
export type ReturnRefundState = z.infer<typeof returnRefundStateSchema>;

/**
 * plan/50 SH6: a return label (buyer → seller, paid when used) or a send-back label (seller →
 * buyer) of a carrier return. Never the cost. `lastDay`: the last day to drop a return label off
 * (SH-D9). `trackingEvents`: newest first, city / state / country only.
 */
export const returnCarrierLabelSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['return', 'send_back']),
  status: labelStatusSchema,
  carrier: z.string(),
  service: z.string(),
  trackingNo: z.string().nullable(),
  /** `https://` only, else null. */
  trackingUrl: z.string().nullable(),
  /** The file was copied to private storage and can be opened. */
  hasFile: z.boolean(),
  boughtAt: z.string().datetime().nullable(),
  /** Why a purchase failed; for the seller and staff only (always null for the buyer). */
  failureCode: labelFailureCodeSchema.nullable().default(null),
  lastDay: z.string().datetime().nullable(),
  trackingEvents: z.array(boxTrackingEventSchema).default([]),
});
export type ReturnCarrierLabel = z.infer<typeof returnCarrierLabelSchema>;

const returnViewBaseSchema = z.object({
  id: z.string().uuid(),
  returnNumber: z.string(),
  orderId: z.string().uuid(),
  subOrderId: z.string().uuid(),
  status: returnStatusSchema,
  resolution: returnResolutionSchema,
  reasonKind: returnReasonKindSchema,
  pickupFeeMinor: z.number().int().nonnegative(),
  pickupFeePayer: returnFeePayerSchema.nullable(),
  assignedTo: z.string().uuid().nullable().optional(),
  attemptCount: z.number().int().min(0).optional(),
  rejectedLinesCount: z.number().int().min(0).optional(),
  sellerDeadlineAt: z.string().datetime().nullable(),
  escalationDeadlineAt: z.string().datetime().nullable(),
  approvedAt: z.string().datetime().nullable(),
  pickedUpAt: z.string().datetime().nullable(),
  receivedAt: z.string().datetime().nullable(),
  decidedAt: z.string().datetime().nullable(),
  closedAt: z.string().datetime().nullable(),
  cancelledAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  lines: z.array(returnLineViewSchema),
  events: z.array(returnEventViewSchema),
  attempts: z.array(returnAttemptViewSchema).optional(),
  refund: returnRefundStateSchema.nullable().optional(),
  /** plan/47 RT5: the driver has the rejected items from the seller (send-back trip). */
  sendBackPickedUpAt: z.string().datetime().nullable().optional(),
  /** plan/47 RT5: the replacement parcel made for this return. */
  replacementSubOrderId: z.string().uuid().nullable().optional(),
  /** plan/47 RT5: this return is of a replacement parcel (refund only, RT-D9). */
  ofReplacement: z.boolean().optional(),
  /** plan/47 RT5: the dispute case of an escalation (RT-T17). */
  disputeId: z.string().uuid().nullable().optional(),
  /** plan/50 SH-T71: a carrier return travels with labels, never with a driver. */
  way: deliveryWaySchema.default('own_staff'),
  /** plan/50 SH6: the newest label of each kind (detail views only). */
  carrierLabels: z.array(returnCarrierLabelSchema).default([]),
});

export const buyerReturnViewSchema = returnViewBaseSchema.extend({
  returnCode: z.string().nullable().optional(),
  refundBreakdown: refundBreakdownSchema.nullable().optional(),
  /** plan/47 RT5 (RT-D11): "Ask Shopnetic to review" can be used now (until escalationDeadlineAt). */
  canEscalate: z.boolean().optional(),
  /** plan/48 MS1 (MS-D12): parcel's order thread id when one exists. */
  messageThreadId: z.string().uuid().nullable().optional(),
});
export type BuyerReturnView = z.infer<typeof buyerReturnViewSchema>;

export const sellerReturnViewSchema = returnViewBaseSchema.extend({
  buyerAccountId: z.string().uuid().optional(),
  /** plan/50 SH-T73: a carrier send-back waits for the seller's label ("Get label"). */
  sendBackLabelNeeded: z.boolean().default(false),
});
export type SellerReturnView = z.infer<typeof sellerReturnViewSchema>;

export const adminReturnViewSchema = returnViewBaseSchema.extend({
  buyerAccountId: z.string().uuid(),
  sellerId: z.string().uuid(),
  sellerName: z.string().optional(),
  orderNumber: z.string().optional(),
  disputeId: z.string().uuid().nullable(),
  refundId: z.string().uuid().nullable(),
  walletEntryId: z.string().uuid().nullable(),
  replacementSubOrderId: z.string().uuid().nullable(),
  refundBreakdown: refundBreakdownSchema.nullable().optional(),
  /** plan/47 RT5: every refund of the return (two after an escalation), for the ledger links. */
  refunds: z
    .array(
      z.object({
        id: z.string().uuid(),
        status: z.enum(['pending', 'succeeded', 'failed']),
        amountMinor: z.number().int().nonnegative(),
        walletMinor: z.number().int().nonnegative(),
        createdAt: z.string().datetime(),
      }),
    )
    .optional(),
  /** plan/47 RT5 (RT-T22): what `return:manage` can do now. */
  actions: z
    .object({
      cancel: z.boolean(),
      forceAccept: z.boolean(),
      reassign: z.boolean(),
      /** plan/50 SH-T77: a carrier return or send-back without a scan can go to own staff. */
      ownStaff: z.boolean().default(false),
    })
    .optional(),
});
export type AdminReturnView = z.infer<typeof adminReturnViewSchema>;

export const parcelReturnLineSummarySchema = z.object({
  id: z.string().uuid(),
  orderLineId: z.string().uuid(),
  title: z.string(),
  qty: z.number().int().min(1),
  reason: returnReasonSchema,
  note: z.string().nullable(),
  photos: z.array(z.string()),
});
export type ParcelReturnLineSummary = z.infer<typeof parcelReturnLineSummarySchema>;

export const parcelReturnSummarySchema = z.object({
  id: z.string().uuid(),
  returnNumber: z.string(),
  status: returnStatusSchema,
  /** plan/47 RT5: "Ask Shopnetic to review" open until then (rejected items). */
  escalationDeadlineAt: z.string().datetime().nullable().optional(),
  resolution: returnResolutionSchema,
  reasonKind: returnReasonKindSchema,
  createdAt: z.string().datetime(),
  lines: z.array(parcelReturnLineSummarySchema),
});
export type ParcelReturnSummary = z.infer<typeof parcelReturnSummarySchema>;

export const returnPreviewRequestSchema = z.object({
  reasonKind: returnReasonKindSchema,
  lines: z
    .array(
      z.object({
        orderLineId: z.string().uuid(),
        qty: z.number().int().min(1),
      }),
    )
    .min(1)
    .max(100),
});
export type ReturnPreviewRequest = z.infer<typeof returnPreviewRequestSchema>;

export const sellerReturnListQuerySchema = z.object({
  tab: z.enum(['coming', 'to_inspect', 'decided', 'all']).default('coming'),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type SellerReturnListQuery = z.infer<typeof sellerReturnListQuerySchema>;

export const sellerReturnListItemSchema = z.object({
  id: z.string().uuid(),
  returnNumber: z.string(),
  orderNumber: z.string(),
  subOrderId: z.string().uuid(),
  status: returnStatusSchema,
  resolution: returnResolutionSchema,
  reasonKind: returnReasonKindSchema,
  itemCount: z.number().int().min(0),
  rejectedLinesCount: z.number().int().min(0).optional(),
  sellerDeadlineAt: z.string().datetime().nullable().optional(),
  firstItemTitle: z.string(),
  firstReason: returnReasonSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type SellerReturnListItem = z.infer<typeof sellerReturnListItemSchema>;

export const adminReturnListQuerySchema = z.object({
  status: returnStatusSchema.optional(),
  sellerId: z.string().uuid().optional(),
  reasonKind: returnReasonKindSchema.optional(),
  /** plan/47 RT5 (RT-T22): requested on or after / before (UTC days, YYYY-MM-DD). */
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminReturnListQuery = z.infer<typeof adminReturnListQuerySchema>;

export const adminReturnListItemSchema = z.object({
  id: z.string().uuid(),
  returnNumber: z.string(),
  orderNumber: z.string(),
  subOrderId: z.string().uuid(),
  buyerAccountId: z.string().uuid(),
  sellerId: z.string().uuid(),
  sellerName: z.string(),
  status: returnStatusSchema,
  resolution: returnResolutionSchema,
  reasonKind: returnReasonKindSchema,
  itemCount: z.number().int().min(0),
  rejectedLinesCount: z.number().int().min(0).optional(),
  firstItemTitle: z.string(),
  firstReason: returnReasonSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type AdminReturnListItem = z.infer<typeof adminReturnListItemSchema>;

// RT2: Delivery return pickup & seller inspection contracts
export const deliveryReturnListQuerySchema = z.object({
  view: z.enum(['pool', 'mine']).default('pool'),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type DeliveryReturnListQuery = z.infer<typeof deliveryReturnListQuerySchema>;

export const deliveryReturnLineSchema = z.object({
  id: z.string().uuid(),
  orderLineId: z.string().uuid(),
  title: z.string(),
  qty: z.number().int().min(1),
  reason: returnReasonSchema,
});
export type DeliveryReturnLine = z.infer<typeof deliveryReturnLineSchema>;

/** Same shape as `deliveryReceiverSchema` (delivery.ts imports orders, which imports this file). */
export const returnPickupFromSchema = z.object({
  name: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  state: z.string().nullable(),
  postalCode: z.string(),
  phone: z.string().nullable(),
});
export type ReturnPickupFrom = z.infer<typeof returnPickupFromSchema>;

/** plan/47 RT-T15: a pickup (buyer to seller) or a send-back trip (seller to buyer, RT5). */
export const returnTripDirectionSchema = z.enum(['to_seller', 'to_buyer']);
export type ReturnTripDirection = z.infer<typeof returnTripDirectionSchema>;

export const deliveryReturnSchema = z.object({
  id: z.string().uuid(),
  returnNumber: z.string(),
  orderNumber: z.string(),
  subOrderId: z.string().uuid(),
  status: returnStatusSchema,
  direction: returnTripDirectionSchema.default('to_seller'),
  /** Send-back: the driver has the items from the seller. */
  sendBackPickedUpAt: z.string().datetime().nullable().default(null),
  /** Send-back, my task, items on board: where they go (name, street, phone). */
  deliverTo: returnPickupFromSchema.nullable().default(null),
  reasonKind: returnReasonKindSchema,
  assignedTo: z.string().uuid().nullable(),
  assignedAt: z.string().datetime().nullable(),
  attemptCount: z.number().int().min(0),
  codeTries: z.number().int().min(0),
  nextAttemptAllowedAt: z.string().datetime().nullable(),
  /** Pool and mine: only where the pickup is (same rule as parcels in the pool). */
  buyerCity: z.string(),
  buyerState: z.string(),
  /** Only for my pickups before pickup: name, street and phone. */
  pickupFrom: returnPickupFromSchema.nullable(),
  sellerName: z.string(),
  sellerAddress: warehouseAddressSchema.nullable(),
  lines: z.array(deliveryReturnLineSchema),
  attempts: z.array(returnAttemptViewSchema),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type DeliveryReturn = z.infer<typeof deliveryReturnSchema>;

export const deliveryReturnPageSchema = z.object({
  data: z.array(deliveryReturnSchema),
  nextCursor: z.string().uuid().nullable(),
  counts: z.object({
    pool: z.number().int().min(0),
    mine: z.number().int().min(0),
  }),
});
export type DeliveryReturnPage = z.infer<typeof deliveryReturnPageSchema>;

export const collectReturnRequestSchema = z.object({
  returnCode: z.string().regex(/^\d{6}$/),
});
export type CollectReturnRequest = z.infer<typeof collectReturnRequestSchema>;

export const attemptReturnFailedRequestSchema = z.object({
  reason: deliveryAttemptReasonSchema,
  note: z.string().trim().max(500).optional(),
});
export type AttemptReturnFailedRequest = z.infer<typeof attemptReturnFailedRequestSchema>;

export const inspectReturnLineInputSchema = z
  .object({
    returnLineId: z.string().uuid(),
    inspection: returnInspectionSchema,
    note: z.string().trim().max(500).nullable().optional(),
    photos: z.array(z.string().trim().min(1).max(300)).max(5).default([]),
  })
  .superRefine((val, ctx) => {
    if (val.inspection === 'rejected') {
      if (!val.note || val.note.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['note'],
          message: 'Rejection reason is required',
        });
      }
      if (val.photos.length < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['photos'],
          message: 'At least 1 photo is required when rejecting an item',
        });
      }
    }
  });
export type InspectReturnLineInput = z.infer<typeof inspectReturnLineInputSchema>;

/** plan/47 RT5 (RT-D11, RT-T17): "Ask Shopnetic to review" a rejection. */
export const escalateReturnRequestSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
  message: z.string().trim().min(10).max(2000),
});
export type EscalateReturnRequest = z.infer<typeof escalateReturnRequestSchema>;

/** plan/47 RT5 (RT-T22): admin cancels a return before pickup. */
export const adminCancelReturnRequestSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
  reason: z.string().trim().min(3).max(500),
});
export type AdminCancelReturnRequest = z.infer<typeof adminCancelReturnRequestSchema>;

/**
 * plan/47 RT5 (RT-T22): admin accepts a return whose items were lost on the way (picked up, never
 * handed to the seller): every line counts as damaged and is refunded (or replaced).
 */
export const adminForceAcceptReturnRequestSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
  note: z.string().trim().min(3).max(500),
});
export type AdminForceAcceptReturnRequest = z.infer<typeof adminForceAcceptReturnRequestSchema>;

/**
 * plan/50 SH-T77: admin moves a carrier return (not scanned yet) or a carrier send-back (not
 * scanned yet) to own delivery staff, with a note.
 */
export const adminSwitchReturnToOwnStaffRequestSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime(),
    note: z.string().trim().min(3).max(500),
  })
  .strict();
export type AdminSwitchReturnToOwnStaffRequest = z.infer<
  typeof adminSwitchReturnToOwnStaffRequestSchema
>;

export const inspectReturnRequestSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
  lines: z.array(inspectReturnLineInputSchema).min(1).max(100),
});
export type InspectReturnRequest = z.infer<typeof inspectReturnRequestSchema>;
