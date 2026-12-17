import { describe, expect, it } from 'vitest';
import { cancelPathOf } from '@shopnetic/contracts';
import { partPaymentOf } from './part-payment.js';

const part = (over: Partial<Parameters<typeof partPaymentOf>[0]> = {}) => ({
  isReplacement: false,
  isCard: true,
  walletPaidMinor: 0n,
  amounts: { itemsMinor: 2000n, shippingMinor: 0n, taxMinor: 165n, totalMinor: 2165n },
  ...over,
});

describe('partPaymentOf (plan/50 SH-T38)', () => {
  it('a card part is captured', () => {
    expect(partPaymentOf(part(), null)).toBe('card');
    expect(partPaymentOf(part({ walletPaidMinor: 500n }), 'pending')).toBe('card');
  });
  it('a part paid wholly with the wallet takes the capture of 0', () => {
    expect(partPaymentOf(part({ walletPaidMinor: 2165n }), null)).toBe('wallet_only');
  });
  it('a replacement parcel or a charged part pays nothing', () => {
    expect(partPaymentOf(part({ isReplacement: true }), null)).toBe('nothing');
    expect(partPaymentOf(part(), 'succeeded')).toBe('nothing');
  });
  it('cash on delivery pays at the door', () => {
    expect(partPaymentOf(part({ isCard: false }), null)).toBe('cod');
  });
});

describe('cancelPathOf (plan/50 SH-T45)', () => {
  it('not charged: the hold is released for everybody', () => {
    for (const by of ['buyer', 'seller', 'staff', 'system'] as const) {
      expect(cancelPathOf(false, by)).toBe('void');
    }
  });
  it('charged: the buyer cannot cancel, the others refund the whole part', () => {
    expect(cancelPathOf(true, 'buyer')).toBeNull();
    for (const by of ['seller', 'staff', 'system'] as const) {
      expect(cancelPathOf(true, by)).toBe('refund_part');
    }
  });
});
