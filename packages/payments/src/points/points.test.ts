import { describe, expect, it } from 'vitest';
import { refundJournal, saleJournal, pointsJournal } from '../ledger/journals.js';
import { batchExpiry, pointsForPaidItems } from './points.js';

const parcel = { subOrderId: '01a22c12-0000-7000-8000-0000000000f1', sellerId: 'seller-1' };
const amounts = {
  itemsMinor: 100_00n,
  platformDiscountMinor: 15_00n,
  pointsDiscountMinor: 10_00n,
  sellerDiscountMinor: 0n,
  shippingMinor: 5_00n,
  taxMinor: 0n,
  totalMinor: 90_00n,
};
const sum = (lines: { account: { code: string }; debitMinor: bigint; creditMinor: bigint }[]) =>
  lines.reduce<Record<string, bigint>>((m, l) => {
    m[l.account.code] = (m[l.account.code] ?? 0n) + l.debitMinor - l.creditMinor;
    return m;
  }, {});

describe('C6a points ledger (plan/34 LP6)', () => {
  it('sale: the points part debits points_liability, the rest is promotion expense', () => {
    const s = sum(saleJournal(parcel, amounts).lines);
    expect(s['points_liability']).toBe(10_00n);
    expect(s['promotion_expense']).toBe(5_00n);
    expect(s['escrow:seller-1']).toBe(-100_00n);
  });

  it('full refund: points are owed again', () => {
    const s = sum(refundJournal(parcel, amounts, 'full').lines);
    expect(s['points_liability']).toBe(-10_00n);
    expect(s['promotion_expense']).toBe(-5_00n);
  });

  it('buyer refused: points are owed again', () => {
    const s = sum(refundJournal(parcel, amounts, 'buyer_refused').lines);
    expect(s['points_liability']).toBe(-10_00n);
  });

  it('refuses points above the platform discount', () => {
    expect(() => saleJournal(parcel, { ...amounts, pointsDiscountMinor: 20_00n })).toThrow();
  });

  it('earn and its reversal swap sides', () => {
    expect(sum(pointsJournal('points_earn', parcel.subOrderId, 45n).lines)).toEqual({
      promotion_expense: 45n,
      points_liability: -45n,
    });
    expect(sum(pointsJournal('points_earn_reversal', parcel.subOrderId, -45n).lines)).toEqual({
      promotion_expense: -45n,
      points_liability: 45n,
    });
  });
});

describe('C6a points rules', () => {
  it('one point per whole dollar paid (CP-D43)', () => {
    expect(pointsForPaidItems(45_80n)).toBe(45);
    expect(pointsForPaidItems(99n)).toBe(0);
    expect(pointsForPaidItems(-1n)).toBe(0);
  });

  it('batches expire 12 months later (CP-D45)', () => {
    expect(batchExpiry(new Date('2026-12-01T10:00:00.000Z')).toISOString()).toBe(
      '2027-12-01T10:00:00.000Z',
    );
  });
});
