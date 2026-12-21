import { z } from 'zod';

/**
 * Carrier labels (plan/50 section 4.5a, SH-T35 to SH-T55). Same bounds as the CHECK constraints of
 * `shipping.label`.
 */
export const labelStatusSchema = z.enum([
  'pending',
  'buying',
  'bought',
  'failed',
  'void_pending',
  'voided',
  'void_refused',
]);
export type LabelStatus = z.infer<typeof labelStatusSchema>;

export const labelKindSchema = z.enum(['outbound', 'return', 'send_back']);
export type LabelKind = z.infer<typeof labelKindSchema>;

/** Waiting for the card, being bought, or bought: at most one per box (SH-T35). */
export const OPEN_LABEL_STATUSES = ['pending', 'buying', 'bought'] as const satisfies LabelStatus[];

/** Why a label was not bought, or why it was closed. One text per code (SH4b). */
export const labelFailureCodeSchema = z.enum([
  /** Above `label_max_minor` (SH-T43). */
  'too_expensive',
  /** The card was declined when the label charged it (SH-T40). */
  'payment_declined',
  /** The card hold had run out. */
  'authorization_expired',
  /** The carrier service refused the purchase. */
  'purchase_refused',
  /** No carrier account was left that accepts the box (SH-T42a). */
  'carrier_account',
  /** The answer was lost and the label was not found in two looks (SH-T39). */
  'not_bought',
  /** The rate was gone when it was bought. */
  'rate_gone',
  /** The box or the part was cancelled before the label was bought. */
  'cancelled',
  /** A second label of the same rate, bought by a lost answer; it is voided (SH-T39). */
  'duplicate',
  /** A return label only (SH-T81): why no price could be asked; the label job tries again. */
  'no_rate',
  'address_invalid',
  'sender_invalid',
  'provider_down',
]);
export type LabelFailureCode = z.infer<typeof labelFailureCodeSchema>;

export const LABEL_WEIGHT_MIN_G = 1;
export const LABEL_WEIGHT_MAX_G = 68_000;
export const LABEL_SIDE_MIN_MM = 10;
export const LABEL_SIDE_MAX_MM = 2_740;
/** A label that failed this long ago is on the admin list "Needs attention" (SH-T55). */
export const LABEL_ATTENTION_FAILED_HOURS = 24;
/** The link to the label file lives this long (SH-T44). */
export const LABEL_FILE_LINK_SECONDS = 300;
/** The file is deleted this long after delivery, or after a void (SH-T44). */
export const LABEL_FILE_KEEP_DAYS = 30;

const sideMmSchema = z.number().int().min(LABEL_SIDE_MIN_MM).max(LABEL_SIDE_MAX_MM);

/** The packed box as the seller weighed and measured it (SH-T41). */
export const labelBoxSizeSchema = z.object({
  weightG: z.number().int().min(LABEL_WEIGHT_MIN_G).max(LABEL_WEIGHT_MAX_G),
  lengthMm: sideMmSchema,
  widthMm: sideMmSchema,
  heightMm: sideMmSchema,
});
export type LabelBoxSize = z.infer<typeof labelBoxSizeSchema>;

/**
 * What the "Get label" form starts with (SH-T41): the weight of the items, and the size of the item
 * when the box holds one unit with all three sides. `null` = the seller types it.
 */
export const labelSizeHintSchema = z.object({
  weightG: labelBoxSizeSchema.shape.weightG.nullable(),
  lengthMm: sideMmSchema.nullable(),
  widthMm: sideMmSchema.nullable(),
  heightMm: sideMmSchema.nullable(),
});
export type LabelSizeHint = z.infer<typeof labelSizeHintSchema>;

const inRange = (v: number | null | undefined, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** SH-T41, one rule for every screen. `weightG` null = no weight on the variant (default used). */
export function labelSizeHint(
  units: readonly {
    qty: number;
    weightG: number | null;
    dims: {
      length?: number | undefined;
      width?: number | undefined;
      height?: number | undefined;
    } | null;
  }[],
  defaultWeightG: number,
): LabelSizeHint {
  const weightG = units.reduce((g, u) => g + u.qty * (u.weightG || defaultWeightG), 0);
  const [only] = units;
  const one = units.length === 1 && only?.qty === 1 ? only.dims : null;
  const side = (v: number | undefined): number | null =>
    inRange(v, LABEL_SIDE_MIN_MM, LABEL_SIDE_MAX_MM) ? v : null;
  const [lengthMm, widthMm, heightMm] = one
    ? [side(one.length), side(one.width), side(one.height)]
    : [null, null, null];
  const weight = inRange(weightG, LABEL_WEIGHT_MIN_G, LABEL_WEIGHT_MAX_G) ? weightG : null;
  // All three or none: half a size would look measured when it is not.
  return lengthMm !== null && widthMm !== null && heightMm !== null
    ? { weightG: weight, lengthMm, widthMm, heightMm }
    : { weightG: weight, lengthMm: null, widthMm: null, heightMm: null };
}

/** POST /seller/v1/orders/:id/boxes/:boxId/label */
export const requestLabelSchema = labelBoxSizeSchema
  .extend({ expectedUpdatedAt: z.string().datetime() })
  .strict();
export type RequestLabel = z.infer<typeof requestLabelSchema>;

/** POST …/label/void */
export const voidLabelSchema = z.object({ expectedUpdatedAt: z.string().datetime() }).strict();
export type VoidLabel = z.infer<typeof voidLabelSchema>;

/** What the seller sees of the label of a box. Never the cost (SH-T42). */
export const sellerBoxLabelSchema = z.object({
  id: z.string().uuid(),
  status: labelStatusSchema,
  carrier: z.string(),
  service: z.string(),
  estDays: z.number().int().nullable(),
  trackingNo: z.string().nullable(),
  failureCode: labelFailureCodeSchema.nullable(),
  /** The file can be opened (it was copied to private storage). */
  hasFile: z.boolean(),
});
export type SellerBoxLabel = z.infer<typeof sellerBoxLabelSchema>;

/** GET …/label/file: a link that lives 5 minutes (SH-T44). */
export const labelFileLinkSchema = z.object({
  url: z.string().min(1),
  expiresAt: z.string().datetime(),
});
export type LabelFileLink = z.infer<typeof labelFileLinkSchema>;

// Admin (SH-T55)

const dayRegex = /^\d{4}-\d{2}-\d{2}$/;

export const labelAttentionReasonSchema = z.enum([
  'void_refused',
  'duplicate',
  'too_expensive',
  'failed_stale',
  'carrier_problem',
  'scan_after_void',
  'scan_after_close',
  'no_scan',
  'no_news',
  /** plan/50 SH-T81: a carrier return without a bought return label 24 hours after approval. */
  'return_label_failed',
]);
export type LabelAttentionReason = z.infer<typeof labelAttentionReasonSchema>;

export const adminLabelListQuerySchema = z
  .object({
    cursor: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    status: labelStatusSchema.optional(),
    /** Failed for 24 hours, too expensive, or void refused. */
    attention: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
    attentionReason: labelAttentionReasonSchema.optional(),
    carrier: z.string().trim().min(1).max(40).optional(),
    /** Created on this UTC day. */
    day: z.string().regex(dayRegex).optional(),
  })
  .strict();
export type AdminLabelListQuery = z.infer<typeof adminLabelListQuerySchema>;

export const adminLabelRowSchema = z.object({
  id: z.string().uuid(),
  kind: labelKindSchema,
  status: labelStatusSchema,
  parcelId: z.string().uuid().nullable(),
  boxNo: z.number().int().nullable(),
  /** plan/50 SH6b: the return of a `return` or `send_back` label. */
  returnNumber: z.string().nullable().default(null),
  subOrderId: z.string().uuid(),
  orderId: z.string().uuid(),
  orderNumber: z.string(),
  sellerId: z.string().uuid(),
  shopName: z.string(),
  carrier: z.string(),
  service: z.string(),
  estDays: z.number().int().nullable(),
  trackingNo: z.string().nullable(),
  /** What Shopnetic pays the carrier. */
  costMinor: z.number().int().min(0),
  /** What the buyer paid for shipping of this seller part. */
  shippingFeeMinor: z.number().int().min(0),
  weightG: z.number().int(),
  failureCode: labelFailureCodeSchema.nullable(),
  tries: z.number().int(),
  attention: z.boolean(),
  attentionReason: labelAttentionReasonSchema.nullable().default(null),
  trackingStatus: z
    .enum(['PRE_TRANSIT', 'TRANSIT', 'DELIVERED', 'RETURNED', 'FAILURE', 'UNKNOWN'])
    .nullable()
    .default(null),
  trackingSubstatus: z.string().nullable().default(null),
  firstScanAt: z.string().datetime().nullable().default(null),
  lastEventAt: z.string().datetime().nullable().default(null),
  createdAt: z.string().datetime(),
  boughtAt: z.string().datetime().nullable(),
  failedAt: z.string().datetime().nullable(),
  voidRequestedAt: z.string().datetime().nullable(),
  voidedAt: z.string().datetime().nullable(),
});
export type AdminLabelRow = z.infer<typeof adminLabelRowSchema>;

export const adminLabelListSchema = z.object({
  items: z.array(adminLabelRowSchema),
  nextCursor: z.string().uuid().nullable(),
  /** All labels on "Needs attention", whatever the filters. */
  attentionCount: z.number().int().min(0).default(0),
  /** What Shopnetic still owes the carrier: label costs and corrections minus bills paid. */
  owedMinor: z.number().int().default(0),
});
export type AdminLabelList = z.infer<typeof adminLabelListSchema>;

const referenceSchema = z.string().trim().min(1).max(64);
const noteSchema = z.string().trim().max(500);
/** Same bound as the flat rate: $1,000.00 per correction. */
export const CARRIER_CORRECTION_MAX_MINOR = 100_000;
/** One bill at most $100,000.00. */
export const CARRIER_BILL_MAX_MINOR = 10_000_000;

/** POST /admin/v1/shipping/labels/:id/correction: a weight correction by hand (SH-T51). */
export const labelCorrectionSchema = z
  .object({
    /** More than the label cost: positive; money back from the carrier: negative. */
    amountMinor: z
      .number()
      .int()
      .min(-CARRIER_CORRECTION_MAX_MINOR)
      .max(CARRIER_CORRECTION_MAX_MINOR)
      .refine((v) => v !== 0, 'Not 0'),
    reference: referenceSchema,
    note: noteSchema.default(''),
  })
  .strict();
export type LabelCorrection = z.infer<typeof labelCorrectionSchema>;

/** POST /admin/v1/shipping/carrier-bills: a carrier bill paid outside Shopnetic (SH-T51). */
export const carrierBillSchema = z
  .object({
    amountMinor: z.number().int().min(1).max(CARRIER_BILL_MAX_MINOR),
    reference: referenceSchema,
    note: noteSchema.default(''),
  })
  .strict();
export type CarrierBill = z.infer<typeof carrierBillSchema>;

/** POST /admin/v1/shipping/boxes/:id/own-staff (SH-T53). */
export const switchToOwnStaffSchema = z.object({ note: noteSchema.default('') }).strict();
export type SwitchToOwnStaff = z.infer<typeof switchToOwnStaffSchema>;

/** Carrier tracking statuses (plan/50 SH-T59). Unknown statuses normalize to `UNKNOWN`. */
export const trackingStatusSchema = z.enum([
  'PRE_TRANSIT',
  'TRANSIT',
  'DELIVERED',
  'RETURNED',
  'FAILURE',
  'UNKNOWN',
]);
export type TrackingStatus = z.infer<typeof trackingStatusSchema>;

export const trackingPlaceSchema = z.object({
  city: z.string().max(80).nullable(),
  state: z.string().max(32).nullable(),
  country: z.string().max(8).nullable(),
});
export type TrackingPlace = z.infer<typeof trackingPlaceSchema>;

export const parsedTrackingEventSchema = z.object({
  eventRef: z.string().min(1).max(128),
  trackingNo: z.string().min(1).max(64),
  status: trackingStatusSchema,
  substatus: z.string().max(80).nullable(),
  eventAt: z.string().datetime(),
  place: trackingPlaceSchema,
  isTest: z.boolean(),
});
export type ParsedTrackingEvent = z.infer<typeof parsedTrackingEventSchema>;

/** POST /admin/v1/shipping/boxes/:id/lost (plan/50 SH-T66). */
export const lostByCarrierSchema = z
  .object({
    note: z.string().trim().min(1).max(500),
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();
export type LostByCarrier = z.infer<typeof lostByCarrierSchema>;

/** POST /admin/v1/shipping/labels/:id/check (plan/50 SH5a-fix L1). */
export const markLabelCheckedSchema = z
  .object({
    note: z.string().trim().min(1).max(500),
  })
  .strict();
export type MarkLabelChecked = z.infer<typeof markLabelCheckedSchema>;

/** Answer of the label void, correction and bill calls. */
export const carrierBookingSchema = z.object({ journalId: z.string().uuid() });
export type CarrierBooking = z.infer<typeof carrierBookingSchema>;
