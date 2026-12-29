import { z } from 'zod';
import { buyerStatusSchema } from './buyers.js';
import { paymentMethodTypeSchema, subOrderStatusSchema } from './orders.js';

/**
 * plan/55: risk signs of an order. A strong sign holds the order by itself (FR-P1); a weak one is
 * only a note for staff (FR-P2). Never sent to the storefront or the seller portal (FR-T15).
 */
export const FRAUD_STRONG_SIGNS = [
  'provider_risk',
  'new_buyer_high_value',
  'new_buyer_digital',
  'many_orders',
  'many_cards',
  'shared_card',
  'past_fraud',
  /** FR-T17: the bank reported this payment after the order was placed; not a setting. */
  'bank_warning',
  /** FR-T6: the check itself failed; not a setting. */
  'check_failed',
] as const;

export const FRAUD_WEAK_SIGNS = [
  'first_order',
  'postcode_mismatch',
  'shared_address',
  'shared_network',
  'large_quantity',
] as const;

export const fraudSignCodeSchema = z.enum([...FRAUD_STRONG_SIGNS, ...FRAUD_WEAK_SIGNS]);
export type FraudSignCode = z.infer<typeof fraudSignCodeSchema>;

const STRONG: ReadonlySet<string> = new Set(FRAUD_STRONG_SIGNS);
export function isStrongFraudSign(code: FraudSignCode): boolean {
  return STRONG.has(code);
}

/** What was found, with the limit at that time: changing a limit later never changes an old check. */
export const fraudSignSchema = z.object({
  code: fraudSignCodeSchema,
  /** The number found (money in cents); null when the sign has no number. */
  value: z.number().int().nullable(),
  limit: z.number().int().nullable(),
});
export type FraudSign = z.infer<typeof fraudSignSchema>;

export type FraudSettingUnit = 'switch' | 'count' | 'money';

export interface FraudSettingRule {
  readonly unit: FraudSettingUnit;
  /** `null` for a plain on/off sign. */
  readonly value: number | null;
  readonly min: number;
  readonly max: number;
  readonly enabled: boolean;
}

const onOff = (enabled: boolean): FraudSettingRule => ({
  unit: 'switch',
  value: null,
  min: 0,
  max: 0,
  enabled,
});
const count = (value: number, min: number, max: number): FraudSettingRule => ({
  unit: 'count',
  value,
  min,
  max,
  enabled: true,
});
const money = (value: number, min: number, max: number): FraudSettingRule => ({
  unit: 'money',
  value,
  min,
  max,
  enabled: true,
});

/** Start values and allowed range (plan/55 section 3). A row in `fraud.setting` replaces one. */
export const FRAUD_SETTINGS = {
  /** FR-P7: off = signs are recorded, no order waits. */
  holds: onOff(false),
  provider_risk: onOff(true),
  new_buyer_high_value: money(50_000, 1_000, 10_000_000),
  new_buyer_digital: money(10_000, 100, 10_000_000),
  many_orders: count(6, 2, 100),
  many_cards: count(3, 1, 20),
  shared_card: count(3, 2, 50),
  past_fraud: onOff(true),
  first_order: onOff(true),
  postcode_mismatch: onOff(true),
  shared_address: count(4, 2, 100),
  shared_network: count(5, 2, 1_000),
  large_quantity: count(10, 2, 1_000),
  /** FR-P3: declined tries in one hour before card payment closes. */
  card_tries_account: count(5, 3, 50),
  card_tries_network: count(20, 5, 1_000),
} as const satisfies Record<string, FraudSettingRule>;

export type FraudSettingKey = keyof typeof FRAUD_SETTINGS;
/** Every sign has a setting, except the two that are never switched off. */
export function isFraudSignSetting<C extends FraudSignCode>(code: C): code is C & FraudSettingKey {
  return Object.hasOwn(FRAUD_SETTINGS, code);
}
export const FRAUD_SETTING_KEYS = Object.keys(FRAUD_SETTINGS).filter(
  (k): k is FraudSettingKey => k in FRAUD_SETTINGS,
);

/** FR-P5: delivered orders without a fraud chargeback that make a buyer trusted. */
export const FRAUD_TRUSTED_ORDERS = 3;
export const FRAUD_CARD_CLOSED_MINUTES = 60;

/** FR-T15: card tries are kept this long. */
export const FRAUD_CARD_TRY_DAYS = 90;
/** FR-Q1: paid sales of 7 days against the average week of the 4 weeks before. */
export const FRAUD_JUMP_FACTOR = 5;
export const FRAUD_JUMP_MIN_MINOR = 500_000;

/** FR-D2: staff are reminded of a waiting order, then it is cancelled. */
export const FRAUD_HOLD_REMIND_HOURS = 24;
export const FRAUD_HOLD_MAX_HOURS = 48;

/** plan/55 FR2: the staff pages "Order checks" and "Limits". */
export const FRAUD_CHECKS_PAGE_SIZE = 20;
export const FRAUD_NOTE_MIN = 3;
export const FRAUD_NOTE_MAX = 500;
export const FRAUD_SEARCH_MAX = 100;

export const fraudCheckStateSchema = z.enum([
  'clear',
  'noted',
  'held',
  'approved',
  'cancelled',
  'expired',
]);
export type FraudCheckState = z.infer<typeof fraudCheckStateSchema>;

/** Waiting = held; decided = approved, cancelled or expired; noted = signs, but it never waited. */
export const fraudCheckTabSchema = z.enum(['waiting', 'decided', 'noted']);
export type FraudCheckTab = z.infer<typeof fraudCheckTabSchema>;

export const adminFraudCheckListQuerySchema = z.object({
  tab: fraudCheckTabSchema.default('waiting'),
  /** Order number or buyer email, or a part of it. */
  q: z.string().trim().max(FRAUD_SEARCH_MAX).optional(),
  /** Order id of the last row. */
  cursor: z.string().uuid().optional(),
});
export type AdminFraudCheckListQuery = z.infer<typeof adminFraudCheckListQuerySchema>;

export const adminFraudCheckSchema = z.object({
  orderId: z.string().uuid(),
  orderNumber: z.string(),
  buyerId: z.string().uuid(),
  /** `null`: the account was deleted. */
  buyerEmail: z.string().nullable(),
  totalMinor: z.number().int().min(0),
  currency: z.string(),
  paymentMethodType: paymentMethodTypeSchema,
  state: fraudCheckStateSchema,
  /** FR-P7: a strong sign was found; with `noted` the order would have waited. */
  wouldHold: z.boolean(),
  signs: z.array(fraudSignSchema),
  createdAt: z.string().datetime(),
  /** Cancelled by itself at this time; only for an order that waits or waited. */
  deadlineAt: z.string().datetime().nullable(),
  /** The bank keeps the card money reserved until then; `null` without a card. */
  cardHoldEndsAt: z.string().datetime().nullable(),
  decidedAt: z.string().datetime().nullable(),
  /** Staff email; `null` when the buyer or the 48 hour limit ended it. */
  decidedByName: z.string().nullable(),
});
export type AdminFraudCheck = z.infer<typeof adminFraudCheckSchema>;

export const adminFraudCheckListResponseSchema = z.object({
  items: z.array(adminFraudCheckSchema),
  nextCursor: z.string().nullable(),
  /** All waiting orders, not only this page or search. */
  waiting: z.number().int().min(0),
});
export type AdminFraudCheckListResponse = z.infer<typeof adminFraudCheckListResponseSchema>;

export const adminFraudCheckDetailSchema = adminFraudCheckSchema.extend({
  note: z.string().nullable(),
  buyer: z.object({
    since: z.string().datetime().nullable(),
    status: buyerStatusSchema.nullable(),
    orders: z.number().int().min(0),
    deliveredOrders: z.number().int().min(0),
  }),
  parts: z.array(
    z.object({
      id: z.string().uuid(),
      sellerName: z.string(),
      kind: z.enum(['physical', 'digital']),
      status: subOrderStatusSchema,
      items: z.array(z.object({ title: z.string(), qty: z.number().int().min(1) })),
    }),
  ),
  /** Card tries of this account in the 24 hours before the order, newest first. */
  cardTries: z.array(
    z.object({
      at: z.string().datetime(),
      result: z.enum(['started', 'needs_action', 'approved', 'declined', 'error']),
      declineCode: z.string().nullable(),
    }),
  ),
});
export type AdminFraudCheckDetail = z.infer<typeof adminFraudCheckDetailSchema>;

const decisionNote = z
  .string()
  .trim()
  .max(FRAUD_NOTE_MAX)
  .nullish()
  .transform((v) => (v ? v : null));

export const adminFraudApproveBodySchema = z.object({ note: decisionNote });
export type AdminFraudApproveBody = z.output<typeof adminFraudApproveBodySchema>;

/** Staff only: the note never reaches the buyer or the seller. */
export const adminFraudCancelBodySchema = z.object({
  note: z.string().trim().min(FRAUD_NOTE_MIN).max(FRAUD_NOTE_MAX),
  /** FR-P6: needs `buyer:suspend`; the note is the reason in the buyer's history. */
  suspendBuyer: z.boolean().default(false),
});
export type AdminFraudCancelBody = z.output<typeof adminFraudCancelBodySchema>;

export const adminFraudDecisionResponseSchema = z.object({
  check: adminFraudCheckDetailSchema,
  /** `null`: not asked for; `false`: the order is cancelled but the buyer could not be suspended. */
  buyerSuspended: z.boolean().nullable(),
});
export type AdminFraudDecisionResponse = z.infer<typeof adminFraudDecisionResponseSchema>;

export const fraudSettingKeySchema = z.string().refine((k): k is FraudSettingKey => {
  return Object.hasOwn(FRAUD_SETTINGS, k);
});

export const adminFraudSettingSchema = z.object({
  key: fraudSettingKeySchema,
  enabled: z.boolean(),
  value: z.number().int().nullable(),
  /** `null`: never changed, the start value counts. */
  updatedAt: z.string().datetime().nullable(),
  updatedByName: z.string().nullable(),
});
export type AdminFraudSetting = z.infer<typeof adminFraudSettingSchema>;

export const adminFraudSettingsResponseSchema = z.object({
  settings: z.array(adminFraudSettingSchema),
  /** FR-P7: orders of the last 30 days with a strong sign, held or not, and all checked orders. */
  last30Days: z.object({
    strong: z.number().int().min(0),
    checked: z.number().int().min(0),
  }),
  /** The same 30 days per sign. Only decisions of staff count, not the buyer or the time limit. */
  signs: z.array(
    z.object({
      code: fraudSignCodeSchema,
      found: z.number().int().min(0),
      approved: z.number().int().min(0),
      cancelled: z.number().int().min(0),
    }),
  ),
});
export type AdminFraudSettingsResponse = z.infer<typeof adminFraudSettingsResponseSchema>;

export const adminFraudSalesJumpSchema = z.object({
  sellerId: z.string().uuid(),
  name: z.string(),
  weekMinor: z.number().int().min(0),
  /** Average week of the 4 weeks before; 0 for a new shop. */
  averageWeekMinor: z.number().int().min(0),
});
export type AdminFraudSalesJump = z.infer<typeof adminFraudSalesJumpSchema>;
export const adminFraudSalesJumpsResponseSchema = z.object({
  shops: z.array(adminFraudSalesJumpSchema),
});
export type AdminFraudSalesJumpsResponse = z.infer<typeof adminFraudSalesJumpsResponseSchema>;

export const adminFraudSettingUpdateBodySchema = z.object({
  enabled: z.boolean(),
  value: z.number().int().nullable(),
  /** H7: the `updatedAt` the row was read with, `null` when it was never changed. */
  expectedUpdatedAt: z.string().datetime().nullable(),
});
export type AdminFraudSettingUpdateBody = z.infer<typeof adminFraudSettingUpdateBodySchema>;

/** One rule for the page and the API: a switch has no number, every other limit has its range. */
export function isFraudValueAllowed(key: FraudSettingKey, value: number | null): boolean {
  const rule: FraudSettingRule = FRAUD_SETTINGS[key];
  if (rule.value === null) return value === null;
  return value !== null && Number.isInteger(value) && value >= rule.min && value <= rule.max;
}
