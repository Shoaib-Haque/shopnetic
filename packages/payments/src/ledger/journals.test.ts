import { describe, expect, it } from 'vitest';
import { refundAmounts, splitTax, type ParcelAmounts } from './amounts.js';
import {
  cashHandinJournal,
  codSaleJournal,
  commissionJournal,
  commissionReversalJournal,
  refundJournal,
  releaseJournal,
  saleJournal,
  type JournalDraft,
} from './journals.js';

const parcel = { subOrderId: 'sub-1', sellerId: 's1' };

function amounts(items: number, shipping: number, tax: number): ParcelAmounts {
  return {
    itemsMinor: BigInt(items),
    shippingMinor: BigInt(shipping),
    taxMinor: BigInt(tax),
    totalMinor: BigInt(items + shipping + tax),
  };
}

/** The plan/42 section 4 example. */
const example = amounts(1999, 499, 206);

/** Non-zero lines as "code debit credit". */
function shown(draft: JournalDraft | null): string[] {
  return (draft?.lines ?? [])
    .filter((l) => l.debitMinor !== 0n || l.creditMinor !== 0n)
    .map((l) => `${l.account.code} ${l.debitMinor} ${l.creditMinor}`);
}

/** Credit minus debit per account over several journals. */
function net(...drafts: (JournalDraft | null)[]): Record<string, bigint> {
  const out: Record<string, bigint> = {};
  for (const l of drafts.flatMap((d) => d?.lines ?? [])) {
    out[l.account.code] = (out[l.account.code] ?? 0n) + l.creditMinor - l.debitMinor;
  }
  return out;
}

describe('splitTax', () => {
  it.each([
    // items, shipping, tax, items tax
    [1999, 499, 206, 165],
    [1999, 0, 165, 165],
    [1, 499, 41, 0],
    [1999, 499, 0, 0],
    [100, 100, 1, 1], // exactly .5 goes to the items
    [300, 100, 2, 2], // exactly 1.5
    [100, 300, 2, 1], // exactly .5
    [100, 201, 1, 0], // just below .5
  ])('items %i, shipping %i, tax %i -> items tax %i', (items, shipping, tax, itemsTax) => {
    const split = splitTax(amounts(items, shipping, tax));
    expect(split.itemsTaxMinor).toBe(BigInt(itemsTax));
    expect(split.itemsTaxMinor + split.shippingTaxMinor).toBe(BigInt(tax));
  });

  it.each([
    ['items 0', amounts(0, 499, 41)],
    ['negative shipping', amounts(100, -1, 0)],
    ['negative tax', amounts(100, 0, -1)],
    ['wrong total', { ...example, totalMinor: 2705n }],
  ])('refuses %s', (_name, bad) => {
    expect(() => splitTax(bad)).toThrow(/Parcel/);
  });
});

describe('refundAmounts', () => {
  it('gives everything back on a failed delivery', () => {
    expect(refundAmounts(example, 'full').totalMinor).toBe(2704n);
  });

  it('keeps shipping and its tax when the buyer refused', () => {
    expect(refundAmounts(example, 'buyer_refused')).toEqual({
      itemsMinor: 1999n,
      shippingMinor: 0n,
      taxMinor: 165n,
      totalMinor: 2164n,
    });
  });
});

describe('journals (plan/42 section 4 example)', () => {
  it('sale', () => {
    expect(shown(saleJournal(parcel, example))).toEqual([
      'gateway_clearing 2704 0',
      'escrow:s1 0 1999',
      'shipping_revenue 0 499',
      'tax_payable 0 206',
    ]);
  });

  it('cash on delivery', () => {
    expect(shown(codSaleJournal(parcel, example, 'a1'))).toEqual([
      'cash_with_staff:a1 2704 0',
      'escrow:s1 0 1999',
      'shipping_revenue 0 499',
      'tax_payable 0 206',
    ]);
  });

  it.each([
    [2704n, ['cash_office 2704 0', 'cash_with_staff:a1 0 2704']],
    [2700n, ['cash_office 2700 0', 'cash_difference 4 0', 'cash_with_staff:a1 0 2704']],
    [2710n, ['cash_office 2710 0', 'cash_difference 0 6', 'cash_with_staff:a1 0 2704']],
    [0n, ['cash_difference 2704 0', 'cash_with_staff:a1 0 2704']],
  ])('hand-in of %s', (received, lines) => {
    expect(shown(cashHandinJournal('h1', 'a1', 2704n, received))).toEqual(lines);
  });

  it('sale with free shipping has no shipping line', () => {
    expect(shown(saleJournal(parcel, amounts(6000, 0, 495)))).toEqual([
      'gateway_clearing 6495 0',
      'escrow:s1 0 6000',
      'tax_payable 0 495',
    ]);
  });

  it('commission uses the saved amount', () => {
    expect(shown(commissionJournal(parcel, example, 200n))).toEqual([
      'escrow:s1 200 0',
      'commission_revenue 0 200',
    ]);
    expect(shown(commissionJournal(parcel, example, 137n))).toEqual([
      'escrow:s1 137 0',
      'commission_revenue 0 137',
    ]);
  });

  it('commission 0 posts nothing', () => {
    expect(commissionJournal(parcel, example, 0n)).toBeNull();
    expect(commissionReversalJournal(parcel, example, 0n)).toBeNull();
  });

  it.each([
    ['missing', null],
    ['negative', -1n],
    ['above the items', 2000n],
  ])('refuses a commission that is %s', (_name, minor) => {
    expect(() => commissionJournal(parcel, example, minor)).toThrow(/ommission/);
    expect(() => commissionReversalJournal(parcel, example, minor)).toThrow(/ommission/);
    expect(() => releaseJournal(parcel, example, minor)).toThrow(/ommission/);
  });

  it('release moves items minus commission', () => {
    expect(shown(releaseJournal(parcel, example, 200n))).toEqual([
      'escrow:s1 1799 0',
      'seller_available:s1 0 1799',
    ]);
    expect(releaseJournal(parcel, example, 1999n)).toBeNull();
  });

  it('full refund', () => {
    expect(shown(refundJournal(parcel, example, 'full'))).toEqual([
      'escrow:s1 1999 0',
      'shipping_revenue 499 0',
      'tax_payable 206 0',
      'gateway_clearing 0 2704',
    ]);
  });

  it('refund after the buyer refused', () => {
    expect(shown(refundJournal(parcel, example, 'buyer_refused'))).toEqual([
      'escrow:s1 1999 0',
      'tax_payable 165 0',
      'gateway_clearing 0 2164',
    ]);
  });

  it('every account is 0 after a full refund', () => {
    const sums = net(
      saleJournal(parcel, example),
      commissionJournal(parcel, example, 200n),
      refundJournal(parcel, example, 'full'),
      commissionReversalJournal(parcel, example, 200n),
    );
    expect(Object.values(sums).every((v) => v === 0n)).toBe(true);
  });

  it('after a refused parcel the seller has 0 and the platform keeps shipping and its tax', () => {
    expect(
      net(
        saleJournal(parcel, example),
        commissionJournal(parcel, example, 200n),
        refundJournal(parcel, example, 'buyer_refused'),
        commissionReversalJournal(parcel, example, 200n),
      ),
    ).toEqual({
      gateway_clearing: -540n,
      'escrow:s1': 0n,
      shipping_revenue: 499n,
      tax_payable: 41n,
      commission_revenue: 0n,
    });
  });

  it('sale, commission and release leave escrow at 0', () => {
    const sums = net(
      saleJournal(parcel, example),
      commissionJournal(parcel, example, 200n),
      releaseJournal(parcel, example, 200n),
    );
    expect(sums['escrow:s1']).toBe(0n);
    expect(sums['seller_available:s1']).toBe(1799n);
  });
});
