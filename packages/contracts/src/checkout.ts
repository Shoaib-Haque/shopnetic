import { z } from 'zod';
import { productDepartmentSchema } from './product-department.js';
import { addressViewSchema } from './address.js';
import { paymentMethodTypeSchema } from './orders.js';
import { appliedCouponViewSchema } from './coupons.js';
import { appliedSpendTierViewSchema, spendTierNudgeViewSchema } from './spend-tiers.js';
import { appliedDealViewSchema, dealNudgeViewSchema } from './bogo-deals.js';
import { checkoutPointsViewSchema } from './points.js';
import { checkoutWalletViewSchema } from './wallet.js';
import { deliveryWaySchema } from './shipping.js';
import { partKindSchema } from './digital.js';

export const checkoutSessionStatusSchema = z.enum(['open', 'placed', 'abandoned', 'expired']);
export type CheckoutSessionStatus = z.infer<typeof checkoutSessionStatusSchema>;

export const checkoutLineViewSchema = z.object({
  id: z.string().uuid(),
  cartItemId: z.string().uuid(),
  offerId: z.string().uuid(),
  sellerId: z.string().uuid(),
  variantId: z.string().uuid(),
  productId: z.string().uuid(),
  qty: z.number().int().min(1),
  unitPriceMinor: z.number().int().min(0),
  listUnitPriceMinor: z.number().int().min(0).nullable().default(null),
  onSale: z.boolean().default(false),
  lineTotalMinor: z.number().int().min(0),
  title: z.string(),
  mediaKey: z.string().nullable(),
  /** plan/54 SR-P3: missing or null when the product is gone. */
  department: productDepartmentSchema.nullable().optional(),
  sellerName: z.string(),
  /** C4 deal saving on this line (get units only; BG11). */
  dealDiscountMinor: z.number().int().min(0).default(0),
  /** C5 volume % that set the unit price; 0 when none (VP6). */
  volumeBps: z.number().int().min(0).max(5000).default(0),
  /** CM2a: campaign entry & discount split (CM-T21). */
  campaignEntryId: z.string().uuid().nullable().default(null),
  campaignName: z.string().nullable().default(null),
  campaignPriceMinor: z.number().int().min(0).nullable().default(null),
  campaignPlatformPartMinor: z.number().int().min(0).default(0),
  campaignSellerPartMinor: z.number().int().min(0).default(0),
  /** plan/51 DG-T1: the seller part this line goes to. */
  kind: partKindSchema.default('physical'),
});
export type CheckoutLineView = z.infer<typeof checkoutLineViewSchema>;

/**
 * One seller part (plan/51 DG-T1): a seller with physical and digital items has two groups, one per
 * `kind`. A digital part has no shipping, box or delivery day.
 */
export const sellerCheckoutGroupSchema = z.object({
  sellerId: z.string().uuid(),
  kind: partKindSchema.default('physical'),
  sellerName: z.string(),
  itemsSubtotalMinor: z.number().int().min(0),
  shippingMinor: z.number().int().min(0),
  taxMinor: z.number().int().min(0),
  totalMinor: z.number().int().min(0),
  discountMinor: z.number().int().min(0).default(0),
  spendTierDiscountMinor: z.number().int().min(0).default(0),
  dealDiscountMinor: z.number().int().min(0).default(0),
  /** Part of `discountMinor` paid with points (plan/34 LP7). */
  pointsDiscountMinor: z.number().int().min(0).default(0),
  shippingDiscountMinor: z.number().int().min(0).default(0),
  handlingDays: z.number().int().min(1),
  /** plan/50 SH-T10: false when Shopnetic does not deliver to the address; placement is refused. */
  delivers: z.boolean().default(true),
  /** The fee without the zone's "free from $X"; more than `shippingMinor` when that applies. */
  fullShippingMinor: z.number().int().min(0).default(0),
  /** plan/50 SH-T11: latest delivery day; null without an address or when not delivered. */
  deliverBy: z.string().date().nullable().default(null),
  /** plan/50 SH-P5: how many boxes a card order of these items arrives in, from today's stock. */
  boxCount: z.number().int().min(1).default(1),
  /** plan/50 SH-T54: who delivers to this address, from its zone; own staff without an address. */
  way: deliveryWaySchema.default('own_staff'),
  lines: z.array(checkoutLineViewSchema),
});
export type SellerCheckoutGroup = z.infer<typeof sellerCheckoutGroupSchema>;

/** Whether this buyer may pay this order in cash at the door (plan/42 section 3). */
export const codStatusSchema = z.enum([
  'available',
  'email_unverified',
  'blocked',
  'over_limit',
  // plan/50 SH-P9: one seller sends more than one box.
  'several_boxes',
  // plan/50 SH-T54: the address is in a zone a carrier delivers; a carrier takes no cash.
  'carrier_zone',
  // plan/51 DG-P3: the cart has a digital item; it is paid by card when the order is placed.
  'digital_items',
]);
export type CodStatus = z.infer<typeof codStatusSchema>;

/**
 * Where the checkout tax stands (plan/33 TX-T10/T11): `no_address` until one is chosen; `ok` when
 * `taxTotalMinor` is exact; `unavailable` / `address_invalid` when it could not be worked out
 * (Place order stays off).
 */
export const checkoutTaxStatusSchema = z.enum([
  'no_address',
  'ok',
  'unavailable',
  'address_invalid',
]);
export type CheckoutTaxStatus = z.infer<typeof checkoutTaxStatusSchema>;

/** The buyer's tax exemption in force for this checkout (plan/33 TX-T18); `until` is YYYY-MM-DD. */
export const checkoutTaxExemptSchema = z.object({
  until: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
});
export type CheckoutTaxExempt = z.infer<typeof checkoutTaxExemptSchema>;

export const checkoutSessionViewSchema = z.object({
  id: z.string().uuid(),
  status: checkoutSessionStatusSchema,
  currency: z.literal('USD'),
  addressId: z.string().uuid().nullable(),
  address: addressViewSchema.nullable(),
  itemsSubtotalMinor: z.number().int().min(0),
  shippingTotalMinor: z.number().int().min(0),
  taxTotalMinor: z.number().int().min(0),
  taxStatus: checkoutTaxStatusSchema.default('ok'),
  taxExempt: checkoutTaxExemptSchema.nullable().default(null),
  discountTotalMinor: z.number().int().min(0).default(0),
  shippingDiscountTotalMinor: z.number().int().min(0).default(0),
  grandTotalMinor: z.number().int().min(0),
  paymentProvider: z.enum(['fake', 'stripe']).default('fake'),
  cod: codStatusSchema,
  holdExpiresAt: z.string().datetime().nullable(),
  expiresAt: z.string().datetime(),
  orderId: z.string().uuid().nullable(),
  appliedCoupons: z.array(appliedCouponViewSchema).default([]),
  appliedSpendTiers: z.array(appliedSpendTierViewSchema).default([]),
  spendTierNudges: z.array(spendTierNudgeViewSchema).default([]),
  appliedDeals: z.array(appliedDealViewSchema).default([]),
  dealNudges: z.array(dealNudgeViewSchema).default([]),
  /** Part of `discountTotalMinor` paid with points (plan/34 LP4). */
  pointsDiscountMinor: z.number().int().min(0).default(0),
  points: checkoutPointsViewSchema.nullable().default(null),
  /** plan/47 RT4: buyer wallet at checkout; null when there is no balance to use. */
  wallet: checkoutWalletViewSchema.nullable().default(null),
  groups: z.array(sellerCheckoutGroupSchema),
  lines: z.array(checkoutLineViewSchema),
  /**
   * plan/51 DG-T9: false when every line is digital; then there is no delivery step and no
   * shipping, and the address is the billing address (DG-P9).
   */
  needsDelivery: z.boolean().default(true),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type CheckoutSessionView = z.infer<typeof checkoutSessionViewSchema>;

export const setSessionAddressSchema = z.object({
  addressId: z.string().uuid(),
});
export type SetSessionAddressInput = z.infer<typeof setSessionAddressSchema>;

export const holdResponseSchema = z.object({
  holdExpiresAt: z.string().datetime(),
});
export type HoldResponse = z.infer<typeof holdResponseSchema>;

export const paymentActionItemSchema = z.object({
  sellerId: z.string().uuid(),
  clientSecret: z.string().min(1),
});
export type PaymentActionItem = z.infer<typeof paymentActionItemSchema>;

export const paymentActionRequiredExtraSchema = z.object({
  actions: z.array(paymentActionItemSchema).min(1),
});
export type PaymentActionRequiredExtra = z.infer<typeof paymentActionRequiredExtraSchema>;

/** plan/47 RT4 (RT-P5): "Use wallet balance" at checkout. */
export const setCheckoutWalletInputSchema = z.object({ use: z.boolean() }).strict();
export type SetCheckoutWalletInput = z.infer<typeof setCheckoutWalletInputSchema>;

export const placeOrderSchema = z
  .object({
    paymentMethodType: paymentMethodTypeSchema.default('card'),
    /** New card PaymentMethod id (`pm_...`); cash on delivery has none. */
    paymentMethodRef: z.string().trim().min(1).optional(),
    /** Saved card id (mutually exclusive with `paymentMethodRef`). */
    savedCardId: z.string().uuid().optional(),
    saveCard: z.boolean().default(false).optional(),
    expectedGrandTotalMinor: z.number().int().min(0),
  })
  .superRefine((v, ctx) => {
    if (v.paymentMethodType === 'cod') {
      if (v.paymentMethodRef !== undefined || v.savedCardId !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['paymentMethodRef'],
          message: 'cash on delivery cannot include a card reference',
        });
      }
      return;
    }
    // Neither: the wallet pays the whole order (plan/47 RT4); the server refuses it otherwise.
    if (v.paymentMethodRef !== undefined && v.savedCardId !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['savedCardId'],
        message: 'a card needs either paymentMethodRef or savedCardId, not both',
      });
    }
  });
export type PlaceOrderInput = z.input<typeof placeOrderSchema>;

export const stockUnavailableLineSchema = z.object({
  offerId: z.string().uuid(),
  available: z.number().int().min(0),
});

export const stockUnavailableResponseSchema = z.object({
  lines: z.array(stockUnavailableLineSchema),
});
export type StockUnavailableResponse = z.infer<typeof stockUnavailableResponseSchema>;

export const cartBlockedResponseSchema = z.object({
  lineIds: z.array(z.string().uuid()),
});
export type CartBlockedResponse = z.infer<typeof cartBlockedResponseSchema>;

export const paymentDeclinedResponseSchema = z.object({
  declineCode: z.string(),
});
export type PaymentDeclinedResponse = z.infer<typeof paymentDeclinedResponseSchema>;
