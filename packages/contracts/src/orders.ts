import { z } from 'zod';
import { productDepartmentSchema } from './product-department.js';
import { addressViewSchema } from './address.js';
import { documentParcelStatusSchema, documentViewSchema } from './documents.js';
import { parcelReturnSummarySchema } from './returns.js';
import {
  actorTypeSchema,
  cancelReasonSchema,
  type ActorType,
  type CancelReason,
} from './order-actors.js';
import { buyerOrderBoxSchema } from './order-boxes.js';
import { orderSpendTierUseViewSchema } from './spend-tiers.js';
import { orderDealUseViewSchema } from './bogo-deals.js';

export const orderStatusSchema = z.enum([
  'placed',
  'partially_shipped',
  'shipped',
  'partially_delivered',
  'delivered',
  'cancelled',
  'returned',
  'closed',
]);
export type OrderStatus = z.infer<typeof orderStatusSchema>;

export const subOrderStatusSchema = z.enum([
  'pending',
  'confirmed',
  'packed',
  'picked_up',
  'delivered',
  'returning',
  'returned',
  'cancelled',
]);
export type SubOrderStatus = z.infer<typeof subOrderStatusSchema>;

export const paymentMethodTypeSchema = z.enum(['card', 'cod']);
export type PaymentMethodType = z.infer<typeof paymentMethodTypeSchema>;

export { actorTypeSchema, cancelReasonSchema, type ActorType, type CancelReason };

export const sellerCancelReasonSchema = z.enum([
  'out_of_stock',
  'damaged',
  'wrong_price',
  'cannot_fulfil',
  'buyer_request',
  'other',
]);
export type SellerCancelReason = z.infer<typeof sellerCancelReasonSchema>;

export const buyerCancelReasonSchema = z.enum(['changed_mind', 'late', 'other']);
export type BuyerCancelReason = z.infer<typeof buyerCancelReasonSchema>;

export const staffCancelReasonSchema = z.enum([
  'out_of_stock',
  'damaged',
  'wrong_price',
  'cannot_fulfil',
  'buyer_request',
  'changed_mind',
  'late',
  'other',
]);
export type StaffCancelReason = z.infer<typeof staffCancelReasonSchema>;

export const systemCancelReasonSchema = z.enum([
  'hold_expired',
  'capture_failed',
  'late',
  'fraud_check',
  'other',
]);
export type SystemCancelReason = z.infer<typeof systemCancelReasonSchema>;

export { deliveryAttemptReasonSchema, type DeliveryAttemptReason } from './delivery-reasons.js';

export const orderLineViewSchema = z.object({
  id: z.string().uuid(),
  offerId: z.string().uuid(),
  variantId: z.string().uuid(),
  productId: z.string().uuid(),
  title: z.string(),
  mediaKey: z.string().nullable(),
  /** plan/54 SR-P3: missing or null when the product is gone. */
  department: productDepartmentSchema.nullable().optional(),
  qty: z.number().int().min(1),
  unitPriceMinor: z.number().int().min(0),
  listUnitPriceMinor: z.number().int().min(0).nullable().default(null),
  onSale: z.boolean().default(false),
  lineTotalMinor: z.number().int().min(0),
  taxMinor: z.number().int().min(0),
  platformDiscountMinor: z.number().int().min(0).default(0),
  sellerDiscountMinor: z.number().int().min(0).default(0),
  /** Part of the two discounts above that came from a C4 deal (BG11). */
  dealDiscountMinor: z.number().int().min(0).default(0),
  /** C5 volume % that set the unit price; 0 when none (VP6). */
  volumeBps: z.number().int().min(0).max(5000).default(0),
  /** plan/47 RT-T4: snapshot of category AND offer changed_mind_returnable at placement. */
  changedMindReturnable: z.boolean().optional(),
  /** CM2a: campaign entry & platform discount part (CM-T5, CM-T21). */
  campaignEntryId: z.string().uuid().nullable().optional(),
  campaignName: z.string().nullable().optional(),
  campaignPlatformDiscountMinor: z.number().int().min(0).default(0),
  /** The seller's part of the campaign discount; codes and deals are not in it. */
  campaignSellerDiscountMinor: z.number().int().min(0).default(0),
});
export type OrderLineView = z.infer<typeof orderLineViewSchema>;

export const subOrderViewSchema = z.object({
  id: z.string().uuid(),
  /** plan/47 RT5 (RT-P9): a replacement parcel (priced 0) for this return; "Replacement" badge. */
  replacementOfReturnNumber: z.string().nullable().optional(),
  /** plan/51: a digital part has no boxes or delivery; its items are in "My downloads". */
  kind: z.enum(['physical', 'digital']).default('physical'),
  sellerId: z.string().uuid(),
  sellerName: z.string(),
  status: subOrderStatusSchema,
  itemsSubtotalMinor: z.number().int().min(0),
  shippingMinor: z.number().int().min(0),
  taxMinor: z.number().int().min(0),
  totalMinor: z.number().int().min(0),
  platformDiscountMinor: z.number().int().min(0).default(0),
  sellerDiscountMinor: z.number().int().min(0).default(0),
  shippingDiscountMinor: z.number().int().min(0).default(0),
  /** Part of `platformDiscountMinor` paid with points (plan/34 LP4). */
  pointsDiscountMinor: z.number().int().min(0).default(0),
  /** Part of `totalMinor` paid from the Shopnetic wallet; the card or cash covers the rest (plan/47 RT4). */
  walletPaidMinor: z.number().int().min(0).default(0),
  /** Points this parcel earned on delivery; null when none (LP7). */
  pointsEarned: z.number().int().min(0).nullable().default(null),
  handlingDays: z.number().int().min(0).max(30),
  shipBy: z.string().datetime().nullable(),
  /** plan/50 SH-T11: latest delivery day promised at placement; null on orders before SH1. */
  deliverBy: z.string().date().nullable().default(null),
  confirmedAt: z.string().datetime().nullable(),
  packedAt: z.string().datetime().nullable(),
  pickedUpAt: z.string().datetime().nullable(),
  deliveredAt: z.string().datetime().nullable(),
  cancelledAt: z.string().datetime().nullable(),
  returnedAt: z.string().datetime().nullable(),
  cancelledBy: actorTypeSchema.nullable(),
  cancelReason: cancelReasonSchema.nullable(),
  /** Not picked up although ship-by has passed, whoever caused it (OL-D12, OL-D13). */
  late: z.boolean(),
  /** The card was declined at pickup; the parcel is still with the seller. */
  paymentFailed: z.boolean(),
  canCancel: z.boolean(),
  /**
   * plan/50 SH-T45: charged before pickup (a carrier label), so only the seller or staff can stop
   * it now. The page says why there is no Cancel button.
   */
  paidNoCancel: z.boolean().default(false),
  /** A-to-Z dispute possible: delivered card parcel whose money is still held (plan/35 section 4). */
  canDispute: z.boolean(),
  /**
   * Money going back to the buyer. `done: false`: the bank has not confirmed it yet.
   * `walletMinor`: the part paid back to the Shopnetic wallet (plan/47 RT4); the rest goes to the card.
   */
  refund: z
    .object({
      amountMinor: z.number().int().min(0),
      done: z.boolean(),
      walletMinor: z.number().int().min(0).default(0),
    })
    .nullable(),
  /** Send it back as `expectedUpdatedAt`. */
  updatedAt: z.string().datetime(),
  /** Only for the buyer, from pickup until delivered; not for cash on delivery. */
  deliveryCode: z.string().nullable(),
  lines: z.array(orderLineViewSchema),
  /** plan/50 SH2; empty only for a part cancelled before boxes existed. */
  boxes: z.array(buyerOrderBoxSchema).default([]),
  /** Invoice and credit notes for this parcel (plan/46 INV-T14). */
  documents: z.array(documentViewSchema).default([]),
  documentStatus: documentParcelStatusSchema.default('none'),
  /** Returns eligibility & existing return requests on this parcel (plan/47 RT1). */
  canReturn: z.boolean().optional(),
  returnWindowEndsAt: z.string().datetime().nullable().optional(),
  returns: z.array(parcelReturnSummarySchema).optional(),
});
export type SubOrderView = z.infer<typeof subOrderViewSchema>;

export const CANCEL_NOTE_MAX = 500;

/** Buyer cancels one seller's parcel (plan/42 OL-D12, owner decision 2026-11-25). */
export const buyerCancelRequestSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime(),
    /** Only this late box, after another one has left (plan/50 SH-T16). */
    boxId: z.string().uuid().optional(),
    reason: buyerCancelReasonSchema,
    note: z.string().trim().max(CANCEL_NOTE_MAX).optional(),
  })
  .strict();
export type BuyerCancelRequest = z.infer<typeof buyerCancelRequestSchema>;

export const orderEventViewSchema = z.object({
  id: z.string().uuid(),
  subOrderId: z.string().uuid().nullable(),
  type: z.string(),
  payload: z.record(z.unknown()),
  actorType: actorTypeSchema.nullable(),
  createdAt: z.string().datetime(),
});
export type OrderEventView = z.infer<typeof orderEventViewSchema>;

export const orderDetailViewSchema = z.object({
  id: z.string().uuid(),
  orderNumber: z.string(),
  status: orderStatusSchema,
  /** plan/55 FR-D3: waits for the payment check. Never why (FR-T15). */
  isBeingChecked: z.boolean().default(false),
  paymentMethodType: paymentMethodTypeSchema,
  currency: z.literal('USD'),
  itemsSubtotalMinor: z.number().int().min(0),
  shippingTotalMinor: z.number().int().min(0),
  taxTotalMinor: z.number().int().min(0),
  discountTotalMinor: z.number().int().min(0).default(0),
  shippingDiscountTotalMinor: z.number().int().min(0).default(0),
  /** Part of `discountTotalMinor` paid with points (plan/34 LP4). */
  pointsDiscountMinor: z.number().int().min(0).default(0),
  grandTotalMinor: z.number().int().min(0),
  /** Part of `grandTotalMinor` paid from the Shopnetic wallet, all parcels (plan/47 RT4). */
  walletPaidMinor: z.number().int().min(0).default(0),
  shippingAddress: addressViewSchema,
  placedAt: z.string().datetime(),
  subOrders: z.array(subOrderViewSchema),
  events: z.array(orderEventViewSchema),
  spendTiers: z.array(orderSpendTierUseViewSchema).default([]),
  deals: z.array(orderDealUseViewSchema).default([]),
});
export type OrderDetailView = z.infer<typeof orderDetailViewSchema>;

export const orderSummaryViewSchema = z.object({
  id: z.string().uuid(),
  orderNumber: z.string(),
  status: orderStatusSchema,
  /** plan/55 FR-D3: waits for the payment check. */
  isBeingChecked: z.boolean().default(false),
  currency: z.literal('USD'),
  itemsSubtotalMinor: z.number().int().min(0),
  shippingTotalMinor: z.number().int().min(0),
  taxTotalMinor: z.number().int().min(0),
  grandTotalMinor: z.number().int().min(0),
  itemCount: z.number().int().min(1),
  placedAt: z.string().datetime(),
  sellerNames: z.array(z.string()),
  itemThumbnails: z.array(z.string()),
  /** plan/54 SR-P18: the departments in the order, the one with most items first. */
  departments: z.array(productDepartmentSchema).optional(),
  /** plan/51 DG-T3: every part is digital, so the order reads "Ready", never "Delivered". */
  allDigital: z.boolean().default(false),
});
export type OrderSummaryView = z.infer<typeof orderSummaryViewSchema>;

export const ordersListQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export type OrdersListQuery = z.infer<typeof ordersListQuerySchema>;

export const ordersListResponseSchema = z.object({
  data: z.array(orderSummaryViewSchema),
  meta: z.object({
    nextCursor: z.string().nullable(),
    count: z.number().int(),
  }),
});
export type OrdersListResponse = z.infer<typeof ordersListResponseSchema>;
