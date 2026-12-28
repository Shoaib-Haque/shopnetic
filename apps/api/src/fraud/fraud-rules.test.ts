import { describe, expect, it } from 'vitest';
import { FRAUD_SETTING_KEYS } from '@shopnetic/contracts';
import {
  fraudLimits,
  fraudSigns,
  hasStrongSign,
  manyOrdersSign,
  worstRisk,
  type FraudFacts,
} from './fraud-rules.js';
import { publicAddress } from './network-address.js';

const quiet: FraudFacts = {
  grandTotalMinor: 2_000,
  digitalTotalMinor: 0,
  largestQty: 1,
  deliveredOrders: 1,
  earlierOrders: 1,
  fraudChargebacks: 0,
  otherDeclinedCards: 0,
  accountsOnCard: 1,
  accountsOnAddress: 1,
  accountsOnNetwork: 1,
  card: { level: 'normal', postcodeFailed: false, fingerprint: 'fp' },
};
const start = fraudLimits([]);
const codes = (facts: Partial<FraudFacts>, limits = start): string[] =>
  fraudSigns({ ...quiet, ...facts }, limits).map((s) => s.code);

describe('fraudSigns (plan/55 FR-P1, FR-P2)', () => {
  it('finds nothing on a normal order', () => {
    expect(codes({})).toEqual([]);
  });

  it.each([
    ['new_buyer_high_value', { deliveredOrders: 0 }, 'grandTotalMinor', 50_000],
    ['new_buyer_digital', { deliveredOrders: 0 }, 'digitalTotalMinor', 10_000],
    ['many_cards', {}, 'otherDeclinedCards', 3],
    ['shared_card', {}, 'accountsOnCard', 3],
    ['shared_address', {}, 'accountsOnAddress', 4],
    ['shared_network', {}, 'accountsOnNetwork', 5],
    ['large_quantity', {}, 'largestQty', 10],
  ] as const)('%s: not under the limit, but at and over it', (code, base, field, limit) => {
    expect(codes({ ...base, [field]: limit - 1 })).toEqual([]);
    expect(codes({ ...base, [field]: limit })).toEqual([code]);
    expect(codes({ ...base, [field]: limit + 1 })).toEqual([code]);
  });

  it('a delivered order ends the new-buyer signs', () => {
    expect(
      codes({ deliveredOrders: 1, grandTotalMinor: 900_000, digitalTotalMinor: 900_000 }),
    ).toEqual([]);
  });

  it('reads the card result of the provider', () => {
    const card = { level: 'normal', postcodeFailed: false, fingerprint: null } as const;
    expect(codes({ card: { ...card, level: 'elevated' } })).toEqual(['provider_risk']);
    expect(codes({ card: { ...card, level: 'highest' } })).toEqual(['provider_risk']);
    expect(codes({ card: { ...card, level: null } })).toEqual([]);
    expect(codes({ card: { ...card, postcodeFailed: true } })).toEqual(['postcode_mismatch']);
    expect(codes({ card: null })).toEqual([]);
  });

  it('marks earlier fraud and a first order', () => {
    expect(codes({ fraudChargebacks: 1 })).toEqual(['past_fraud']);
    expect(codes({ earlierOrders: 0 })).toEqual(['first_order']);
  });

  it('weak signs never add up to a hold', () => {
    const signs = fraudSigns(
      {
        ...quiet,
        earlierOrders: 0,
        accountsOnAddress: 50,
        accountsOnNetwork: 50,
        largestQty: 50,
        card: { level: 'normal', postcodeFailed: true, fingerprint: null },
      },
      start,
    );
    expect(signs).toHaveLength(5);
    expect(hasStrongSign(signs)).toBe(false);
    expect(hasStrongSign([{ code: 'check_failed', value: null, limit: null }])).toBe(true);
  });

  it('uses changed limits, and a switched-off sign stays quiet', () => {
    const limits = fraudLimits([
      { key: 'large_quantity', enabled: true, value: 3 },
      { key: 'past_fraud', enabled: false, value: null },
      { key: 'from_a_newer_version', enabled: true, value: 1 },
    ]);
    expect(fraudSigns({ ...quiet, largestQty: 3, fraudChargebacks: 2 }, limits)).toEqual([
      { code: 'large_quantity', value: 3, limit: 3 },
    ]);
  });

  it('every setting has a start value, and holds start off (FR-P7)', () => {
    for (const key of FRAUD_SETTING_KEYS) expect(start[key]).toBeDefined();
    expect(start.holds.enabled).toBe(false);
  });
});

describe('manyOrdersSign (FR-P5)', () => {
  it('counts this order, and doubles the limit for a trusted buyer', () => {
    const newBuyer = { deliveredOrders: 0, fraudChargebacks: 0 };
    const trusted = { deliveredOrders: 3, fraudChargebacks: 0 };
    expect(manyOrdersSign(5, newBuyer, start)).toBeNull();
    expect(manyOrdersSign(6, newBuyer, start)).toMatchObject({ value: 6, limit: 6 });
    expect(manyOrdersSign(11, trusted, start)).toBeNull();
    expect(manyOrdersSign(12, trusted, start)).toMatchObject({ value: 12, limit: 12 });
    expect(manyOrdersSign(6, { ...trusted, fraudChargebacks: 1 }, start)).not.toBeNull();
  });
});

describe('worstRisk', () => {
  it('takes the worst part and falls back to the known card', () => {
    const part = { level: 'normal', postcodeFailed: false, fingerprint: null } as const;
    expect(worstRisk([], 'fp')).toBeNull();
    expect(worstRisk([part, { ...part, level: 'elevated', postcodeFailed: true }], 'fp')).toEqual({
      level: 'elevated',
      postcodeFailed: true,
      fingerprint: 'fp',
    });
  });
});

describe('publicAddress (FR-T16)', () => {
  it.each([
    '',
    '127.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '10.1.2.3',
    '172.20.0.5',
    '192.168.1.9',
    '169.254.1.1',
    '100.64.0.1',
    'fe80::1',
    'fd00::1',
    'nonsense',
  ])('ignores %s', (ip) => expect(publicAddress(ip)).toBeNull());

  it('keeps public ones, and only the first half of IPv6', () => {
    expect(publicAddress('203.0.113.7')).toBe('203.0.113.7');
    expect(publicAddress('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(publicAddress('172.32.0.1')).toBe('172.32.0.1');
    expect(publicAddress('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(publicAddress('2001:0db8:0001:0002::9')).toBe('2001:db8:1:2::/64');
    expect(publicAddress('2001:db8::1')).toBe('2001:db8:0:0::/64');
  });
});
