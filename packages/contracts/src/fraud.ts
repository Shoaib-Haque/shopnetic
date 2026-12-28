import { z } from 'zod';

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
export const FRAUD_SETTING_KEYS = Object.keys(FRAUD_SETTINGS).filter(
  (k): k is FraudSettingKey => k in FRAUD_SETTINGS,
);

/** FR-P5: delivered orders without a fraud chargeback that make a buyer trusted. */
export const FRAUD_TRUSTED_ORDERS = 3;
export const FRAUD_CARD_CLOSED_MINUTES = 60;

/** FR-D2: staff are reminded of a waiting order, then it is cancelled. */
export const FRAUD_HOLD_REMIND_HOURS = 24;
export const FRAUD_HOLD_MAX_HOURS = 48;
