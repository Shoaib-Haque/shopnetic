import { describe, expect, it } from 'vitest';
import { cashHandinRequestSchema, clearCodBlockRequestSchema } from './cash.js';
import { placeOrderSchema } from './checkout.js';
import { countsAsUnpaid, deliverRequestSchema } from './delivery.js';

const id = '00000000-0000-4000-8000-000000000001';

describe('cash contracts', () => {
  it('hand-in: a different amount needs a note', () => {
    const ok = (receivedMinor: number, note?: string) =>
      cashHandinRequestSchema.safeParse({
        id,
        staffAccountId: id,
        expectedMinor: 2704,
        receivedMinor,
        ...(note === undefined ? {} : { note }),
      }).success;
    expect(ok(2704)).toBe(true);
    expect(ok(2703)).toBe(false);
    expect(ok(2703, '  a ')).toBe(false);
    expect(ok(2703, 'coins')).toBe(true);
    expect(ok(0, 'stolen')).toBe(true);
    expect(ok(-1, 'coins')).toBe(false);
    expect(ok(10_000_001, 'coins')).toBe(false);
  });

  it('clearing needs parcels and a note', () => {
    const ok = (body: object) => clearCodBlockRequestSchema.safeParse(body).success;
    expect(ok({ parcelIds: [id], note: 'called' })).toBe(true);
    expect(ok({ parcelIds: [], note: 'called' })).toBe(false);
    expect(ok({ parcelIds: [id], note: '' })).toBe(false);
  });

  it('placing: a card may come without a reference, cash never has one', () => {
    const ok = (body: object) =>
      placeOrderSchema.safeParse({ expectedGrandTotalMinor: 1, ...body }).success;
    expect(ok({ paymentMethodRef: 'pm' })).toBe(true);
    // plan/47 RT4: the wallet may pay it all; the API answers PAYMENT_METHOD_REQUIRED otherwise.
    expect(ok({})).toBe(true);
    expect(ok({ paymentMethodType: 'cod' })).toBe(true);
    expect(ok({ paymentMethodType: 'cod', paymentMethodRef: 'pm' })).toBe(false);
  });

  it('delivering: cash and code do not mix', () => {
    const ok = (body: object) =>
      deliverRequestSchema.safeParse({ receivedBy: 'J', ...body }).success;
    expect(ok({ cashMinor: 2704 })).toBe(true);
    expect(ok({ cashMinor: 0 })).toBe(false);
    expect(ok({ cashMinor: 27.04 })).toBe(false);
    expect(ok({ cashMinor: 2704, code: '123456' })).toBe(false);
  });

  it.each([
    ['refused', 1, true],
    ['nobody_home', 2, false],
    ['nobody_home', 3, true],
    ['wrong_address', 1, false],
    ['wrong_address', 3, true],
    ['unsafe', 3, false],
    ['other', 3, false],
    ['damaged', 1, false],
    ['damaged', 3, false],
  ] as const)('unpaid: %s on visit %i is %s', (reason, no, want) => {
    expect(countsAsUnpaid(reason, no)).toBe(want);
  });
});
