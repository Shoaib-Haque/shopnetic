import { z } from 'zod';

/** Same bounds as the `orders.platform_shipping` CHECK constraints (plan/42 OL-D18). */
export const SHIPPING_FLAT_RATE_MAX_MINOR = 100_000; // $1,000.00
export const SHIPPING_FREE_OVER_MAX_MINOR = 100_000_000; // $1,000,000.00

export const shippingFlatRateMinorSchema = z
  .number()
  .int()
  .min(0)
  .max(SHIPPING_FLAT_RATE_MAX_MINOR);
export const shippingFreeOverMinorSchema = z
  .number()
  .int()
  .min(1)
  .max(SHIPPING_FREE_OVER_MAX_MINOR);

export const shippingPriceViewSchema = z.object({
  flatRateMinor: shippingFlatRateMinorSchema,
  /** `null` = never free. */
  freeOverMinor: shippingFreeOverMinorSchema.nullable(),
  currency: z.literal('USD'),
  /** `null` until a staff member changes the starting price. */
  updatedBy: z.object({ id: z.string().uuid(), email: z.string().nullable() }).nullable(),
  updatedAt: z.string().datetime(),
});
export type ShippingPriceView = z.infer<typeof shippingPriceViewSchema>;

/** PUT replaces the whole price: `freeOverMinor` must be sent, `null` switches it off. */
export const updateShippingPriceRequestSchema = z
  .object({
    flatRateMinor: shippingFlatRateMinorSchema,
    freeOverMinor: shippingFreeOverMinorSchema.nullable(),
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();
export type UpdateShippingPriceRequest = z.infer<typeof updateShippingPriceRequestSchema>;
