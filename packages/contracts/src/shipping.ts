import { z } from 'zod';
import { usStateSchema } from './address.js';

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

// Shipping zones (plan/50 SH-T2, SH-T7, SH-T8). Same bounds as the `shipping.zone` CHECK constraints.

export const deliveryWaySchema = z.enum(['own_staff', 'carrier']);
export type DeliveryWay = z.infer<typeof deliveryWaySchema>;

export const SHIPPING_WEIGHT_MAX_G = 1_000_000; // 1,000 kg
export const ZONE_DAYS_MAX = 60;
/** 3 to 5 digits, so a zone can name a whole area ("750") or one ZIP code ("75201"). */
export const ZIP_PREFIX_REGEX = /^\d{3,5}$/;

const unique = (values: readonly string[]): boolean => new Set(values).size === values.length;
const weightGSchema = z.number().int().min(1).max(SHIPPING_WEIGHT_MAX_G);
const zoneDaysSchema = z.number().int().min(0).max(ZONE_DAYS_MAX);

export const shippingZoneFieldsSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    /** Both lists are empty for the "Rest of USA" zone only. */
    states: z.array(usStateSchema).refine(unique, 'Each state only once'),
    zipPrefixes: z
      .array(z.string().regex(ZIP_PREFIX_REGEX, 'Use 3 to 5 digits'))
      .max(1000)
      .refine(unique, 'Each ZIP beginning only once'),
    delivers: z.boolean(),
    way: deliveryWaySchema,
    baseFeeMinor: shippingFlatRateMinorSchema,
    /** Weight the base fee covers. */
    baseWeightG: weightGSchema,
    extraKgMinor: shippingFlatRateMinorSchema,
    /** `null` = never free. */
    freeOverMinor: shippingFreeOverMinorSchema.nullable(),
    daysMin: zoneDaysSchema,
    daysMax: zoneDaysSchema,
  })
  .strict();

export interface ZoneArea {
  states: readonly string[];
  zipPrefixes: readonly string[];
  isRest: boolean;
}

export interface ZoneRates {
  baseFeeMinor: bigint;
  baseWeightG: number;
  extraKgMinor: bigint;
  freeOverMinor: bigint | null;
}

export interface ZonePrice {
  /** What the buyer pays, before a free-shipping code. */
  feeMinor: bigint;
  /** The fee without "free from $X", shown struck through when `feeMinor` is 0. */
  fullFeeMinor: bigint;
}

/**
 * The zone of an address: longest ZIP beginning, then state, then the rest zone (SH-P2). Pass live
 * zones only. The result can be a zone with `delivers: false`.
 */
export function resolveZone<T extends ZoneArea>(
  address: { state: string; postalCode: string },
  zones: readonly T[],
): T {
  const zip = address.postalCode.trim().slice(0, 5);
  let best: T | undefined;
  let bestLength = 0;
  for (const zone of zones) {
    for (const prefix of zone.zipPrefixes) {
      if (prefix.length > bestLength && zip.startsWith(prefix)) {
        best = zone;
        bestLength = prefix.length;
      }
    }
  }
  const zone =
    best ?? zones.find((z) => z.states.includes(address.state)) ?? zones.find((z) => z.isRest);
  if (!zone) throw new Error('No rest shipping zone');
  return zone;
}

/** Shipping for one seller part, however many boxes it takes (SH-P3, SH-P4). */
export function zonePrice(zone: ZoneRates, weightG: number, itemsMinor: bigint): ZonePrice {
  const extraKg = Math.ceil(Math.max(0, weightG - zone.baseWeightG) / 1000);
  const fullFeeMinor = zone.baseFeeMinor + zone.extraKgMinor * BigInt(extraKg);
  const free = zone.freeOverMinor !== null && itemsMinor >= zone.freeOverMinor;
  return { feeMinor: free ? 0n : fullFeeMinor, fullFeeMinor };
}

/** Weight of a seller part. No weight, or 0, counts as the default weight (SH-T8). */
export function totalWeightG(
  lines: readonly { qty: number; weightG: number | null }[],
  defaultWeightG: number,
): number {
  return lines.reduce((sum, l) => sum + l.qty * (l.weightG || defaultWeightG), 0);
}
