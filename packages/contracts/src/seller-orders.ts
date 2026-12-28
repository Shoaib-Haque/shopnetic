import { z } from 'zod';
import {
  CANCEL_NOTE_MAX,
  actorTypeSchema,
  cancelReasonSchema,
  deliveryAttemptReasonSchema,
  paymentMethodTypeSchema,
  sellerCancelReasonSchema,
  subOrderStatusSchema,
  type SubOrderStatus,
} from './orders.js';
import { orderSpendTierUseViewSchema } from './spend-tiers.js';
import { orderDealUseViewSchema } from './bogo-deals.js';
import { documentParcelStatusSchema, documentViewSchema } from './documents.js';
import { parcelReturnSummarySchema } from './returns.js';
import { sellerOrderBoxSchema } from './order-boxes.js';

/**
 * Seller order screens (plan/42 sections 7 and 8, OL-3). One "order" here is the seller's own
 * sub-order. The seller sees the buyer's name and city only, and never shipping, tax or payment.
 */
export const SELLER_ORDER_TABS = [
  'to_confirm',
  'to_pack',
  'waiting_pickup',
  'with_delivery',
  'delivered',
  'cancelled',
  'returned',
] as const;
export const sellerOrderTabSchema = z.enum(SELLER_ORDER_TABS);
export type SellerOrderTab = z.infer<typeof sellerOrderTabSchema>;

export const SELLER_ORDER_TAB_STATUSES: Record<SellerOrderTab, SubOrderStatus[]> = {
  to_confirm: ['pending'],
  to_pack: ['confirmed'],
  waiting_pickup: ['packed'],
  with_delivery: ['picked_up', 'returning'],
  delivered: ['delivered'],
  cancelled: ['cancelled'],
  returned: ['returned'],
};

/**
 * A box that still has to be packed keeps the order in "to pack", also when another one has left.
 * One that comes back keeps it in "with delivery" until the seller has it, also when the others
 * arrived.
 */
export function sellerOrderTabOf(
  status: SubOrderStatus,
  hasWaitingBox = false,
  hasReturningBox = false,
): SellerOrderTab {
  if (status === 'picked_up' && hasWaitingBox) return 'to_pack';
  if (status === 'delivered' && hasReturningBox) return 'with_delivery';
  const tab = SELLER_ORDER_TABS.find((t) => SELLER_ORDER_TAB_STATUSES[t].includes(status));
  if (!tab) throw new Error(`No tab for status ${status}`);
  return tab;
}

export const ORDER_SEARCH_MAX = 32;

export const sellerOrderSummarySchema = z.object({
  id: z.string().uuid(),
  /** plan/47 RT5 (RT-P9): a replacement parcel (priced 0) for this return; "Replacement" badge. */
  replacementOfReturnNumber: z.string().nullable().optional(),
  orderNumber: z.string(),
  status: subOrderStatusSchema,
  /** plan/55 FR-D3: waits for the payment check; only cancelling is possible. Never why (FR-T15). */
  paymentCheck: z.boolean().default(false),
  placedAt: z.string().datetime(),
  shipBy: z.string().datetime().nullable(),
  /** Not packed by the ship-by time. */
  late: z.boolean(),
  buyerName: z.string(),
  buyerCity: z.string(),
  itemCount: z.number().int().min(0),
  firstItemTitle: z.string(),
  lineCount: z.number().int().min(0),
  itemsSubtotalMinor: z.number().int().min(0),
  platformDiscountMinor: z.number().int().min(0).default(0),
  sellerDiscountMinor: z.number().int().min(0).default(0),
  platformShippingDiscountMinor: z.number().int().min(0).default(0),
  sellerShippingDiscountMinor: z.number().int().min(0).default(0),
  /** null: placed before commission was saved. */
  commissionMinor: z.number().int().min(0).nullable(),
  /** Of the first box; `boxes` has them all. */
  parcelCode: z.string().nullable(),
  boxes: z.array(sellerOrderBoxSchema).default([]),
  /** Packed, but the card can no longer be charged: it will not be picked up. */
  paymentFailed: z.boolean(),
  cancelReason: cancelReasonSchema.nullable(),
  /** Why it is coming back or came back. */
  returnReason: deliveryAttemptReasonSchema.nullable(),
  updatedAt: z.string().datetime(),
});
export type SellerOrderSummary = z.infer<typeof sellerOrderSummarySchema>;

export const sellerOrderLineSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  mediaKey: z.string().nullable(),
  qty: z.number().int().min(1),
  unitPriceMinor: z.number().int().min(0),
  lineTotalMinor: z.number().int().min(0),
  platformDiscountMinor: z.number().int().min(0).default(0),
  sellerDiscountMinor: z.number().int().min(0).default(0),
  dealDiscountMinor: z.number().int().min(0).default(0),
  /** C5 volume % that set the unit price; 0 when none (VP6). */
  volumeBps: z.number().int().min(0).max(5000).default(0),
  campaignEntryId: z.string().uuid().nullable().optional(),
  campaignName: z.string().nullable().optional(),
  campaignPlatformDiscountMinor: z.number().int().min(0).default(0),
  /** The seller's part of the campaign discount; codes and deals are not in it. */
  campaignSellerDiscountMinor: z.number().int().min(0).default(0),
});
export type SellerOrderLine = z.infer<typeof sellerOrderLineSchema>;

export const sellerOrderEventSchema = z.object({
  id: z.string().uuid(),
  type: z.enum([
    'placed',
    'confirmed',
    'packed',
    'picked_up',
    'delivered',
    'returning',
    'returned',
    'cancelled',
    'box_split',
  ]),
  actorType: actorTypeSchema.nullable(),
  /** Which of several boxes; null when it is about the whole order. */
  boxNo: z.number().int().min(1).nullable().default(null),
  createdAt: z.string().datetime(),
});
export type SellerOrderEvent = z.infer<typeof sellerOrderEventSchema>;

export const sellerOrderDetailSchema = sellerOrderSummarySchema.extend({
  paymentMethodType: paymentMethodTypeSchema,
  cancelledBy: actorTypeSchema.nullable(),
  cancelNote: z.string().nullable(),
  lines: z.array(sellerOrderLineSchema),
  events: z.array(sellerOrderEventSchema),
  spendTiers: z.array(orderSpendTierUseViewSchema).default([]),
  deals: z.array(orderDealUseViewSchema).default([]),
  /** Invoice and credit notes for this parcel (plan/46 INV-T14). */
  documents: z.array(documentViewSchema).default([]),
  documentStatus: documentParcelStatusSchema.default('none'),
  /** Read-only returns on this parcel (plan/47 RT1). */
  returns: z.array(parcelReturnSummarySchema).optional(),
});
export type SellerOrderDetail = z.infer<typeof sellerOrderDetailSchema>;

export const sellerOrderCountsSchema = z.record(sellerOrderTabSchema, z.number().int().min(0));
export type SellerOrderCounts = Record<SellerOrderTab, number>;

export const sellerOrdersListQuerySchema = z.object({
  tab: sellerOrderTabSchema.default('to_confirm'),
  /** Part of the order number. */
  q: z.string().trim().max(ORDER_SEARCH_MAX).optional(),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type SellerOrdersListQuery = z.infer<typeof sellerOrdersListQuerySchema>;

export const sellerOrdersListResponseSchema = z.object({
  data: z.array(sellerOrderSummarySchema),
  meta: z.object({
    nextCursor: z.string().nullable(),
    counts: sellerOrderCountsSchema,
  }),
});
export interface SellerOrdersPage {
  data: SellerOrderSummary[];
  nextCursor: string | null;
  counts: SellerOrderCounts;
}

export const sellerOrderActionRequestSchema = z
  .object({ expectedUpdatedAt: z.string().datetime() })
  .strict();
export type SellerOrderActionRequest = z.infer<typeof sellerOrderActionRequestSchema>;

/** Without `boxId` every box that waits is packed. */
export const sellerOrderPackRequestSchema = sellerOrderActionRequestSchema.extend({
  boxId: z.string().uuid().optional(),
});
export type SellerOrderPackRequest = z.infer<typeof sellerOrderPackRequestSchema>;

/** "Send the rest later" (plan/50 SH-P6): these units leave the box and get one of their own. */
export const sellerOrderSplitRequestSchema = sellerOrderActionRequestSchema.extend({
  boxId: z.string().uuid(),
  items: z
    .array(
      z.object({ lineId: z.string().uuid(), qty: z.number().int().min(1).max(10_000) }).strict(),
    )
    .min(1)
    .max(200),
});
export type SellerOrderSplitRequest = z.infer<typeof sellerOrderSplitRequestSchema>;

export const sellerOrderCancelRequestSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime(),
    /** Only this box, after another one has left (plan/50 SH-T16). */
    boxId: z.string().uuid().optional(),
    reason: sellerCancelReasonSchema,
    note: z.string().trim().max(CANCEL_NOTE_MAX).optional(),
  })
  .strict()
  .refine((v) => v.reason !== 'other' || Boolean(v.note), {
    path: ['note'],
    message: 'note is required for reason other',
  });
export type SellerOrderCancelRequest = z.infer<typeof sellerOrderCancelRequestSchema>;

/** `damaged`: the units do not go back to stock. */
export const RETURN_CONDITIONS = ['ok', 'damaged'] as const;
export const returnConditionSchema = z.enum(RETURN_CONDITIONS);
export type ReturnCondition = z.infer<typeof returnConditionSchema>;

export const sellerOrderReceivedBackRequestSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime(),
    condition: returnConditionSchema,
    /** Without it every box that is on its way back. */
    boxId: z.string().uuid().optional(),
  })
  .strict();
export type SellerOrderReceivedBackRequest = z.infer<typeof sellerOrderReceivedBackRequestSchema>;

export const sellerOrderSettingsSchema = z.object({ autoAcceptOrders: z.boolean() }).strict();
export type SellerOrderSettings = z.infer<typeof sellerOrderSettingsSchema>;
