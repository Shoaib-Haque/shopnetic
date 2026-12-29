import { z } from 'zod';
import { POSTAL_CODE_US_REGEX, usStateSchema } from './address.js';

/** Same bounds as the `orders.platform_shipping` and `shipping.zone` CHECK constraints. */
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

/** Same bounds as `platform_shipping_label_max_check` (> 0), at most $1,000.00 (plan/50 SH-T43). */
export const labelMaxMinorSchema = z.number().int().min(1).max(SHIPPING_FLAT_RATE_MAX_MINOR);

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

const updatedBySchema = z
  .object({ id: z.string().uuid(), email: z.string().nullable() })
  .nullable();

/**
 * `way` = carrier is refused while `CARRIER_PROVIDER` is `none` (SH-T29, SH-T54). Left out: own staff
 * on create, unchanged on update.
 */
const zoneRequestFields = shippingZoneFieldsSchema.extend({ way: deliveryWaySchema.optional() });
const daysInOrder = (z: { daysMin: number; daysMax: number }): boolean => z.daysMax >= z.daysMin;
const DAYS_ORDER_ISSUE = { message: 'Last day before first day', path: ['daysMax'] };

export const createShippingZoneRequestSchema = zoneRequestFields
  .refine(daysInOrder, DAYS_ORDER_ISSUE)
  .refine((z) => z.states.length + z.zipPrefixes.length > 0, {
    message: 'Pick a state or a ZIP beginning',
    path: ['states'],
  });
export type CreateShippingZoneRequest = z.infer<typeof createShippingZoneRequestSchema>;

/** The whole zone again. The rest zone must send both area lists empty (checked by the API). */
export const updateShippingZoneRequestSchema = zoneRequestFields
  .extend({ expectedUpdatedAt: z.string().datetime() })
  .refine(daysInOrder, DAYS_ORDER_ISSUE);
export type UpdateShippingZoneRequest = z.infer<typeof updateShippingZoneRequestSchema>;

export const shippingZoneViewSchema = shippingZoneFieldsSchema.extend({
  id: z.string().uuid(),
  isRest: z.boolean(),
  updatedBy: updatedBySchema,
  updatedAt: z.string().datetime(),
});
export type ShippingZoneView = z.infer<typeof shippingZoneViewSchema>;

/** What is not per zone: the return pickup price (plan/47 RT-D3) and the default weight (SH-T8). */
export const shippingSettingsViewSchema = z.object({
  returnPickupMinor: shippingFlatRateMinorSchema,
  defaultWeightG: weightGSchema,
  /** Upper limit for one carrier label (SH-T43); $50.00 at the start. */
  labelMaxMinor: labelMaxMinorSchema.default(5000),
  updatedBy: updatedBySchema,
  updatedAt: z.string().datetime(),
});
export type ShippingSettingsView = z.infer<typeof shippingSettingsViewSchema>;

export const updateShippingSettingsRequestSchema = z
  .object({
    returnPickupMinor: shippingFlatRateMinorSchema,
    defaultWeightG: weightGSchema,
    /** Left out: unchanged. */
    labelMaxMinor: labelMaxMinorSchema.optional(),
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();
export type UpdateShippingSettingsRequest = z.infer<typeof updateShippingSettingsRequestSchema>;

/** Live zones, the rest zone last. */
export const shippingAdminViewSchema = z.object({
  zones: z.array(shippingZoneViewSchema),
  settings: shippingSettingsViewSchema,
  /** False while `CARRIER_PROVIDER` is `none`: a zone cannot be set to carrier (SH-T29). */
  carrierAvailable: z.boolean().default(false),
});
export type ShippingAdminView = z.infer<typeof shippingAdminViewSchema>;

/** Delivery to the buyer's default address; `null` without one (SH-T11). */
export const deliveryEstimateSchema = z
  .object({ delivers: z.boolean(), daysMin: zoneDaysSchema, daysMax: zoneDaysSchema })
  .nullable();
export type DeliveryEstimate = z.infer<typeof deliveryEstimateSchema>;

/** Shipping of one seller part in the cart, to the buyer's default address. */
export const cartShippingSchema = z.object({
  delivers: z.boolean(),
  feeMinor: z.number().int().min(0),
  /** The fee without "free from $X"; more than `feeMinor` when that applies. */
  fullFeeMinor: z.number().int().min(0),
  deliverBy: z.string().date().nullable(),
  /** The zone's "free from $X" per seller part; null or missing when it has none. */
  freeOverMinor: z.number().int().nullable().optional(),
});
export type CartShipping = z.infer<typeof cartShippingSchema>;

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

const DAY_MS = 24 * 60 * 60 * 1000;

/** Latest delivery day, YYYY-MM-DD in UTC (SH-T11): handling days, then the zone's days. */
export function deliverByDate(from: Date, handlingDays: number, zoneDaysMax: number): string {
  return new Date(from.getTime() + (handlingDays + zoneDaysMax) * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** "Thu, Dec 24" for a `deliverByDate` value. */
export function formatDeliverBy(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** A visitor's ZIP code for a delivery estimate without signing in (plan/54 SR-D13). */
export const zipCodeSchema = z
  .string()
  .trim()
  .regex(POSTAL_CODE_US_REGEX)
  .refine((v) => !v.startsWith('00000'));

export const zipEstimateQuerySchema = z.object({ postalCode: zipCodeSchema });

/** Days and fee are `null` where we do not deliver. */
export const zipEstimateSchema = z.discriminatedUnion('delivers', [
  z.object({
    postalCode: z.string(),
    delivers: z.literal(true),
    daysMin: z.number().int(),
    daysMax: z.number().int(),
    feeMinor: z.number().int().nonnegative(),
    /** Free from this amount per seller part; null or missing when the zone has no such limit. */
    freeOverMinor: z.number().int().nullable().optional(),
  }),
  z.object({
    postalCode: z.string(),
    delivers: z.literal(false),
    daysMin: z.null(),
    daysMax: z.null(),
    feeMinor: z.null(),
  }),
]);
export type ZipEstimate = z.infer<typeof zipEstimateSchema>;

export const zipEstimateEnvelopeSchema = z.object({ data: zipEstimateSchema });
