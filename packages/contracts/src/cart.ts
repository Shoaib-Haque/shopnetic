import { z } from 'zod';
import { localizedTextSchema } from './catalog.js';
import { offerConditionSchema } from './inventory.js';
import { appliedSpendTierViewSchema, spendTierNudgeViewSchema } from './spend-tiers.js';
import { appliedDealViewSchema, dealNudgeViewSchema } from './bogo-deals.js';
import { volumeNudgeViewSchema } from './volume-prices.js';
import { cartShippingSchema } from './shipping.js';
import { productDepartmentSchema } from './product-department.js';

export const PLATFORM_LINE_QTY_CAP = 10;
export const MAX_CART_LINES = 50;
export const MAX_SAVED_ITEMS = 100;

export const cartQtySchema = z.number().int().min(1).max(PLATFORM_LINE_QTY_CAP);

export const cartItemSnapshotSchema = z.object({
  productTitle: localizedTextSchema,
  variantTitle: z.string(),
  sku: z.string(),
  mediaStorageKey: z.string().nullable().optional(),
  sellerName: z.string(),
  condition: offerConditionSchema,
});
export type CartItemSnapshot = z.infer<typeof cartItemSnapshotSchema>;

export const cartItemAlertChangeTypeSchema = z.enum([
  'price_decreased',
  'price_increased',
  'out_of_stock',
  'qty_reduced',
  'listing_paused',
  'listing_removed',
  'product_removed',
  'seller_suspended',
  'option_changed',
]);
export type CartItemAlertChangeType = z.infer<typeof cartItemAlertChangeTypeSchema>;

export const cartItemAlertSeveritySchema = z.enum(['info', 'action_required', 'blocking']);
export type CartItemAlertSeverity = z.infer<typeof cartItemAlertSeveritySchema>;

export const cartItemAlertSchema = z.object({
  id: z.string().uuid(),
  cartItemId: z.string().uuid().nullable().optional(),
  savedItemId: z.string().uuid().nullable().optional(),
  changeType: cartItemAlertChangeTypeSchema,
  severity: cartItemAlertSeveritySchema,
  oldValue: z.unknown(),
  newValue: z.unknown(),
  acknowledgedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type CartItemAlert = z.infer<typeof cartItemAlertSchema>;

export const priceChangedAlertPayloadSchema = z.object({
  oldPriceMinor: z.number().int().optional(),
  newPriceMinor: z.number().int().optional(),
});
export type PriceChangedAlertPayload = z.infer<typeof priceChangedAlertPayloadSchema>;

export const qtyReducedAlertPayloadSchema = z.object({
  requestedQty: z.number().int().optional(),
  clampedQty: z.number().int().optional(),
});
export type QtyReducedAlertPayload = z.infer<typeof qtyReducedAlertPayloadSchema>;

export const cartLineItemSchema = z.object({
  id: z.string().uuid(),
  offerId: z.string().uuid(),
  variantId: z.string().uuid(),
  sellerId: z.string().uuid(),
  qty: cartQtySchema,
  unitPriceMinor: z.number().int(),
  addedPriceMinor: z.number().int(),
  currency: z.literal('USD'),
  lineTotalMinor: z.number().int(),
  snapshot: cartItemSnapshotSchema,
  isAvailable: z.boolean(),
  availableStock: z.number().int().min(0),
  minQty: z.number().int().min(1),
  maxQty: z.number().int().min(0),
  alerts: z.array(cartItemAlertSchema),
  /** C4 deal saving on this item (get units only; BG13). */
  dealDiscountMinor: z.number().int().min(0).default(0),
  /** C5: offer price before the volume price, for the struck display; null without one (VP9). */
  listUnitPriceMinor: z.number().int().min(0).nullable().default(null),
  /** C5: volume % that set `unitPriceMinor`; 0 when none. */
  volumeBps: z.number().int().min(0).max(5000).default(0),
  /** CM2a: active campaign entry pricing & line issue (CM-T21, CM-T24). */
  campaignEntryId: z.string().uuid().nullable().default(null),
  campaignName: z.string().nullable().default(null),
  campaignPriceMinor: z.number().int().min(0).nullable().default(null),
  campaignIssue: z
    .enum(['sold_out', 'insufficient_units', 'buyer_limit', 'budget_exhausted'])
    .nullable()
    .default(null),
  campaignUnitsLeft: z.number().int().min(0).nullable().default(null),
  campaignBuyerLimit: z.number().int().min(1).nullable().default(null),
  campaignBuyerBought: z.number().int().min(0).default(0),
  campaignDealClaimedPct: z.number().int().min(0).max(100).nullable().default(null),
  /** plan/51 DG-T35: a digital item has no shipping or delivery day. */
  digital: z.boolean().optional(),
  /** plan/54 SR-P3: missing or null when the product is gone. */
  department: productDepartmentSchema.nullable().optional(),
  updatedAt: z.string().datetime(),
});
export type CartLineItem = z.infer<typeof cartLineItemSchema>;

export const sellerCartGroupSchema = z.object({
  sellerId: z.string().uuid(),
  sellerName: z.string(),
  subtotalMinor: z.number().int(),
  itemCount: z.number().int(),
  items: z.array(cartLineItemSchema),
  /** plan/50 SH-T7: to the buyer's default address; null for guests and without an address. */
  shipping: cartShippingSchema.nullable().default(null),
  /** The amount "free from $X" is checked against: physical items after deals and tiers. */
  shippingItemsMinor: z.number().int().nullable().optional(),
});
export type SellerCartGroup = z.infer<typeof sellerCartGroupSchema>;

export const cartResponseSchema = z.object({
  id: z.string().uuid().nullable(),
  currency: z.literal('USD'),
  itemCount: z.number().int(),
  sellerCount: z.number().int(),
  subtotalMinor: z.number().int(),
  updatedAt: z.string().datetime().nullable(),
  groups: z.array(sellerCartGroupSchema),
  unavailableItems: z.array(cartLineItemSchema),
  unacknowledgedAlerts: z.array(cartItemAlertSchema),
  canCheckout: z.boolean(),
  appliedSpendTiers: z.array(appliedSpendTierViewSchema).default([]),
  spendTierNudges: z.array(spendTierNudgeViewSchema).default([]),
  appliedDeals: z.array(appliedDealViewSchema).default([]),
  dealNudges: z.array(dealNudgeViewSchema).default([]),
  volumeNudges: z.array(volumeNudgeViewSchema).default([]),
});
export type CartResponse = z.infer<typeof cartResponseSchema>;

export const cartSummaryResponseSchema = z.object({
  itemCount: z.number().int(),
});
export type CartSummaryResponse = z.infer<typeof cartSummaryResponseSchema>;

export const savedItemSchema = z.object({
  id: z.string().uuid(),
  offerId: z.string().uuid(),
  variantId: z.string().uuid(),
  sellerId: z.string().uuid(),
  savedPriceMinor: z.number().int(),
  currency: z.literal('USD'),
  snapshot: cartItemSnapshotSchema,
  createdAt: z.string().datetime(),
  alerts: z.array(cartItemAlertSchema),
});
export type SavedItem = z.infer<typeof savedItemSchema>;

// Request DTOs
export const addToCartSchema = z.object({
  offerId: z.string().uuid(),
  qty: cartQtySchema.default(1),
});
export type AddToCartDto = z.infer<typeof addToCartSchema>;

export const updateCartItemQtySchema = z.object({
  qty: cartQtySchema,
  expectedUpdatedAt: z.string().datetime(),
});
export type UpdateCartItemQtyDto = z.infer<typeof updateCartItemQtySchema>;

export const mergeCartResponseSchema = z.object({
  merged: z.boolean(),
  itemCount: z.number().int(),
});
export type MergeCartResponse = z.infer<typeof mergeCartResponseSchema>;

// Envelopes
export const cartEnvelopeSchema = z.object({
  data: cartResponseSchema,
});
export type CartEnvelope = z.infer<typeof cartEnvelopeSchema>;

export const cartSummaryEnvelopeSchema = z.object({
  data: cartSummaryResponseSchema,
});
export type CartSummaryEnvelope = z.infer<typeof cartSummaryEnvelopeSchema>;

export const savedItemsEnvelopeSchema = z.object({
  data: z.array(savedItemSchema),
});
export type SavedItemsEnvelope = z.infer<typeof savedItemsEnvelopeSchema>;
