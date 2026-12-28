import {
  FRAUD_SETTINGS,
  FRAUD_TRUSTED_ORDERS,
  isStrongFraudSign,
  type FraudSettingKey,
  type FraudSign,
  type FraudSignCode,
} from '@shopnetic/contracts';
import type { CardRisk } from '@shopnetic/payments';

export type FraudLimits = Record<FraudSettingKey, { enabled: boolean; value: number | null }>;

/** Start values, with the changed ones on top. Unknown keys (from a newer version) are ignored. */
export function fraudLimits(
  rows: readonly { key: string; enabled: boolean; value: number | null }[],
): FraudLimits {
  const at = (key: FraudSettingKey): { enabled: boolean; value: number | null } => {
    const row = rows.find((r) => r.key === key);
    const start = FRAUD_SETTINGS[key];
    return row
      ? { enabled: row.enabled, value: row.value ?? start.value }
      : { enabled: start.enabled, value: start.value };
  };
  return {
    holds: at('holds'),
    provider_risk: at('provider_risk'),
    new_buyer_high_value: at('new_buyer_high_value'),
    new_buyer_digital: at('new_buyer_digital'),
    many_orders: at('many_orders'),
    many_cards: at('many_cards'),
    shared_card: at('shared_card'),
    past_fraud: at('past_fraud'),
    first_order: at('first_order'),
    postcode_mismatch: at('postcode_mismatch'),
    shared_address: at('shared_address'),
    shared_network: at('shared_network'),
    large_quantity: at('large_quantity'),
    card_tries_account: at('card_tries_account'),
    card_tries_network: at('card_tries_network'),
  };
}

/** Everything the rules look at. Counts include the order being placed where the plan says so. */
export interface FraudFacts {
  grandTotalMinor: number;
  digitalTotalMinor: number;
  largestQty: number;
  /** Delivered orders that count (FR-T18). */
  deliveredOrders: number;
  earlierOrders: number;
  /** Fraud chargebacks of this account or this card, won ones left out. */
  fraudChargebacks: number;
  /** Other cards declined on this account in 24 hours. */
  otherDeclinedCards: number;
  /** Accounts that paid with this card in 30 days, this one included. */
  accountsOnCard: number;
  accountsOnAddress: number;
  accountsOnNetwork: number;
  card: CardRisk | null;
}

/** Plan/55 FR-P1, FR-P2, FR-P5: facts in, signs out. `many_orders` is `manyOrdersSign`. */
export function fraudSigns(facts: FraudFacts, limits: FraudLimits): FraudSign[] {
  const signs: FraudSign[] = [];
  const add = (code: FraudSignCode, value: number | null, limit: number | null): void => {
    signs.push({ code, value, limit });
  };
  const atLeast = (code: FraudSettingKey & FraudSignCode, value: number): void => {
    const { enabled, value: limit } = limits[code];
    if (enabled && limit !== null && value >= limit) add(code, value, limit);
  };

  if (
    limits.provider_risk.enabled &&
    (facts.card?.level === 'elevated' || facts.card?.level === 'highest')
  ) {
    add('provider_risk', null, null);
  }
  if (facts.deliveredOrders === 0) {
    atLeast('new_buyer_high_value', facts.grandTotalMinor);
    atLeast('new_buyer_digital', facts.digitalTotalMinor);
  }
  atLeast('many_cards', facts.otherDeclinedCards);
  atLeast('shared_card', facts.accountsOnCard);
  if (limits.past_fraud.enabled && facts.fraudChargebacks > 0) {
    add('past_fraud', facts.fraudChargebacks, null);
  }

  if (limits.first_order.enabled && facts.earlierOrders === 0) add('first_order', null, null);
  if (limits.postcode_mismatch.enabled && facts.card?.postcodeFailed) {
    add('postcode_mismatch', null, null);
  }
  atLeast('shared_address', facts.accountsOnAddress);
  atLeast('shared_network', facts.accountsOnNetwork);
  atLeast('large_quantity', facts.largestQty);
  return signs;
}

/** FR-P5: a trusted buyer gets twice the limit. `ordersInDay` includes this order. */
export function manyOrdersSign(
  ordersInDay: number,
  facts: Pick<FraudFacts, 'deliveredOrders' | 'fraudChargebacks'>,
  limits: FraudLimits,
): FraudSign | null {
  const { enabled, value } = limits.many_orders;
  if (!enabled || value === null) return null;
  const trusted = facts.deliveredOrders >= FRAUD_TRUSTED_ORDERS && facts.fraudChargebacks === 0;
  const limit = trusted ? value * 2 : value;
  return ordersInDay >= limit ? { code: 'many_orders', value: ordersInDay, limit } : null;
}

export function hasStrongSign(signs: readonly FraudSign[]): boolean {
  return signs.some((s) => isStrongFraudSign(s.code));
}

/** One card result for the whole order: the worst of its parts. */
export function worstRisk(risks: readonly CardRisk[], fingerprint: string | null): CardRisk | null {
  if (risks.length === 0) return null;
  const order = ['highest', 'elevated', 'normal'] as const;
  return {
    level: order.find((l) => risks.some((r) => r.level === l)) ?? null,
    postcodeFailed: risks.some((r) => r.postcodeFailed),
    fingerprint: risks.find((r) => r.fingerprint !== null)?.fingerprint ?? fingerprint,
  };
}
