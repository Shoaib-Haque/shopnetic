import { describe, expect, it } from 'vitest';
import { assertParcelAmounts, refundAmounts, splitTax, type ParcelAmounts } from './amounts.js';
import {
  cashHandinJournal,
  chargebackLostEscrowJournal,
  chargebackLostReleasedJournal,
  chargebackOpenedJournal,
  chargebackWonJournal,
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

  it('uses the shipping tax from the provider when given (plan/33 TX-T9)', () => {
    // PA-style: shipping taxed only in the share of taxable items, so pro-rata would be wrong.
    const split = splitTax({ ...amounts(5000, 599, 424), shippingTaxMinor: 24n });
    expect(split).toEqual({ itemsTaxMinor: 400n, shippingTaxMinor: 24n });
    expect(splitTax({ ...amounts(5000, 599, 0), shippingTaxMinor: 0n })).toEqual({
      itemsTaxMinor: 0n,
      shippingTaxMinor: 0n,
    });
  });

  it('refuses a shipping tax above the parcel tax', () => {
    expect(() => splitTax({ ...amounts(5000, 599, 10), shippingTaxMinor: 11n })).toThrow();
    expect(() => splitTax({ ...amounts(5000, 599, 10), shippingTaxMinor: -1n })).toThrow();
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

describe('journals with coupon discounts (plan/34 T13)', () => {
  const discounted: ParcelAmounts = {
    itemsMinor: 10000n,
    platformDiscountMinor: 1000n,
    sellerDiscountMinor: 2000n,
    shippingMinor: 500n,
    taxMinor: 750n, // on (10000 - 3000) + 500 = 7500
    totalMinor: 8250n, // 7000 + 500 + 750
  };

  it('rejects discounts exceeding items', () => {
    expect(() =>
      assertParcelAmounts({
        itemsMinor: 1000n,
        platformDiscountMinor: 600n,
        sellerDiscountMinor: 500n,
        shippingMinor: 0n,
        taxMinor: 0n,
        totalMinor: 0n,
      }),
    ).toThrow(/discounts/);
  });

  it('sale debits promotion_expense for platform part and credits escrow for items minus seller part', () => {
    expect(shown(saleJournal(parcel, discounted))).toEqual([
      'gateway_clearing 8250 0',
      'promotion_expense 1000 0',
      'escrow:s1 0 8000',
      'shipping_revenue 0 500',
      'tax_payable 0 750',
    ]);
  });

  it('codSale debits promotion_expense and cash_with_staff', () => {
    expect(shown(codSaleJournal(parcel, discounted, 'a1'))).toEqual([
      'cash_with_staff:a1 8250 0',
      'promotion_expense 1000 0',
      'escrow:s1 0 8000',
      'shipping_revenue 0 500',
      'tax_payable 0 750',
    ]);
  });

  it('release moves escrow (items - sellerDiscount) minus commission', () => {
    // Commission on items - sellerDiscount = 8000 * 10% = 800
    const sums = net(
      saleJournal(parcel, discounted),
      commissionJournal(parcel, discounted, 800n),
      releaseJournal(parcel, discounted, 800n),
    );
    expect(sums['escrow:s1']).toBe(0n);
    expect(sums['seller_available:s1']).toBe(7200n);
    expect(sums['promotion_expense']).toBe(-1000n);
  });

  it('commission above items - sellerDiscount is refused', () => {
    expect(() => commissionJournal(parcel, discounted, 8001n)).toThrow(/seller discount/);
  });

  it('full refund credits promotion_expense and zeros every account', () => {
    const sums = net(
      saleJournal(parcel, discounted),
      commissionJournal(parcel, discounted, 800n),
      refundJournal(parcel, discounted, 'full'),
      commissionReversalJournal(parcel, discounted, 800n),
    );
    expect(Object.values(sums).every((v) => v === 0n)).toBe(true);
  });

  it('buyer_refused refund undoes promotion_expense and keeps shipping + shipping tax', () => {
    const sums = net(
      saleJournal(parcel, discounted),
      commissionJournal(parcel, discounted, 800n),
      refundJournal(parcel, discounted, 'buyer_refused'),
      commissionReversalJournal(parcel, discounted, 800n),
    );
    expect(sums['escrow:s1']).toBe(0n);
    expect(sums['promotion_expense']).toBe(0n);
    expect(sums['shipping_revenue']).toBe(500n);
    expect(sums['tax_payable']).toBe(50n); // 750 - 700 (items tax on 7000/(7000+500))
    expect(sums['gateway_clearing']).toBe(-550n);
  });
});

describe('journals with free-shipping discounts (plan/34 S8)', () => {
  const platShip: ParcelAmounts = {
    itemsMinor: 5000n,
    platformDiscountMinor: 500n,
    sellerDiscountMinor: 0n,
    shippingMinor: 499n,
    platformShippingDiscountMinor: 499n,
    sellerShippingDiscountMinor: 0n,
    taxMinor: 450n, // on 4500 + 0 = 4500
    totalMinor: 4950n, // 4500 + 0 + 450
  };

  const sellerShip: ParcelAmounts = {
    itemsMinor: 5000n,
    platformDiscountMinor: 0n,
    sellerDiscountMinor: 0n,
    shippingMinor: 499n,
    platformShippingDiscountMinor: 0n,
    sellerShippingDiscountMinor: 499n,
    taxMinor: 500n, // on 5000 + 0 = 5000
    totalMinor: 5500n, // 5000 + 0 + 500
  };

  it('rejects shipping discounts exceeding shipping', () => {
    expect(() =>
      assertParcelAmounts({
        itemsMinor: 1000n,
        shippingMinor: 499n,
        platformShippingDiscountMinor: 300n,
        sellerShippingDiscountMinor: 200n,
        taxMinor: 0n,
        totalMinor: 999n,
      }),
    ).toThrow(/shipping discounts/);
  });

  it('platform free shipping: sale debits promotion_expense, release unchanged, full refund zeros all', () => {
    expect(shown(saleJournal(parcel, platShip))).toEqual([
      'gateway_clearing 4950 0',
      'promotion_expense 999 0',
      'escrow:s1 0 5000',
      'shipping_revenue 0 499',
      'tax_payable 0 450',
    ]);
    const releaseSums = net(
      saleJournal(parcel, platShip),
      commissionJournal(parcel, platShip, 500n),
      releaseJournal(parcel, platShip, 500n),
    );
    expect(releaseSums['escrow:s1']).toBe(0n);
    expect(releaseSums['seller_available:s1']).toBe(4500n);
    expect(releaseSums['promotion_expense']).toBe(-999n);

    const fullRefundSums = net(
      saleJournal(parcel, platShip),
      commissionJournal(parcel, platShip, 500n),
      refundJournal(parcel, platShip, 'full'),
      commissionReversalJournal(parcel, platShip, 500n),
    );
    expect(Object.values(fullRefundSums).every((v) => v === 0n)).toBe(true);
  });

  it('platform free shipping: buyer_refused keeps platform shipping discount as expense', () => {
    const sums = net(
      saleJournal(parcel, platShip),
      commissionJournal(parcel, platShip, 500n),
      refundJournal(parcel, platShip, 'buyer_refused'),
      commissionReversalJournal(parcel, platShip, 500n),
    );
    expect(sums['escrow:s1']).toBe(0n);
    expect(sums['promotion_expense']).toBe(-499n); // platform item discount reversed, shipping stays as expense
    expect(sums['shipping_revenue']).toBe(499n);
    expect(sums['tax_payable']).toBe(0n); // shipping after discount was 0, so itemsTax = 450
    expect(sums['gateway_clearing']).toBe(0n);
  });

  it('seller free shipping: sale reduces escrow, release is escrow minus commission, COD works', () => {
    expect(shown(codSaleJournal(parcel, sellerShip, 'a1'))).toEqual([
      'cash_with_staff:a1 5500 0',
      'escrow:s1 0 4501',
      'shipping_revenue 0 499',
      'tax_payable 0 500',
    ]);
    const releaseSums = net(
      saleJournal(parcel, sellerShip),
      commissionJournal(parcel, sellerShip, 500n), // 10% of 5000 (commission base ignores shipping discount)
      releaseJournal(parcel, sellerShip, 500n),
    );
    expect(releaseSums['escrow:s1']).toBe(0n);
    expect(releaseSums['seller_available:s1']).toBe(4001n); // 5000 - 499 - 500
  });

  it('seller free shipping: full refund zeros all; buyer_refused debits seller_available', () => {
    const fullSums = net(
      saleJournal(parcel, sellerShip),
      commissionJournal(parcel, sellerShip, 500n),
      refundJournal(parcel, sellerShip, 'full'),
      commissionReversalJournal(parcel, sellerShip, 500n),
    );
    expect(Object.values(fullSums).every((v) => v === 0n)).toBe(true);

    const refusedSums = net(
      saleJournal(parcel, sellerShip),
      commissionJournal(parcel, sellerShip, 500n),
      refundJournal(parcel, sellerShip, 'buyer_refused'),
      commissionReversalJournal(parcel, sellerShip, 500n),
    );
    expect(refusedSums['escrow:s1']).toBe(0n);
    expect(refusedSums['seller_available:s1']).toBe(-499n);
    expect(refusedSums['shipping_revenue']).toBe(499n);
    expect(refusedSums['gateway_clearing']).toBe(0n);
  });
});

describe('chargeback journals (plan/44 S3)', () => {
  it('chargebackOpenedJournal debits chargeback_hold + dispute_fee_expense and credits gateway_clearing', () => {
    const draft = chargebackOpenedJournal('dp_1', 2704n, 1500n);
    expect(draft.type).toBe('chargeback_opened');
    expect(shown(draft)).toEqual([
      'chargeback_hold 2704 0',
      'dispute_fee_expense 1500 0',
      'gateway_clearing 0 4204',
    ]);
  });

  it('chargebackWonJournal debits gateway_clearing and credits chargeback_hold (+ dispute_fee_expense when returned)', () => {
    const withFee = chargebackWonJournal('dp_1', 2704n, 1500n);
    expect(withFee.type).toBe('chargeback_won');
    expect(shown(withFee)).toEqual([
      'gateway_clearing 4204 0',
      'chargeback_hold 0 2704',
      'dispute_fee_expense 0 1500',
    ]);
    const openedPlusWon = net(
      chargebackOpenedJournal('dp_1', 2704n, 1500n),
      chargebackWonJournal('dp_1', 2704n, 1500n),
    );
    expect(Object.values(openedPlusWon).every((v) => v === 0n)).toBe(true);

    const noFeeReturn = chargebackWonJournal('dp_2', 2704n, 0n);
    expect(shown(noFeeReturn)).toEqual(['gateway_clearing 2704 0', 'chargeback_hold 0 2704']);
  });

  it('chargebackLostEscrowJournal zeroes escrow + commission and credits chargeback_hold', () => {
    const draft = chargebackLostEscrowJournal('dp_lost_1', parcel, example, 200n);
    expect(draft.type).toBe('chargeback_lost');
    expect(shown(draft)).toEqual([
      'escrow:s1 1799 0',
      'commission_revenue 200 0',
      'shipping_revenue 499 0',
      'tax_payable 206 0',
      'chargeback_hold 0 2704',
    ]);
    const sums = net(
      saleJournal(parcel, example),
      commissionJournal(parcel, example, 200n),
      chargebackOpenedJournal('dp_lost_1', 2704n, 1500n),
      draft,
    );
    expect(sums['escrow:s1']).toBe(0n);
    expect(sums['commission_revenue']).toBe(0n);
    expect(sums['chargeback_hold']).toBe(0n);
    expect(sums['dispute_fee_expense']).toBe(-1500n);
  });

  it('chargebackLostReleasedJournal debits seller_receivable:{seller} for net released + commission + shipping + tax', () => {
    const draft = chargebackLostReleasedJournal('dp_lost_2', parcel, example, 200n);
    expect(draft.type).toBe('chargeback_lost');
    expect(shown(draft)).toEqual([
      'seller_receivable:s1 1799 0',
      'commission_revenue 200 0',
      'shipping_revenue 499 0',
      'tax_payable 206 0',
      'chargeback_hold 0 2704',
    ]);
    const sums = net(
      saleJournal(parcel, example),
      commissionJournal(parcel, example, 200n),
      releaseJournal(parcel, example, 200n),
      chargebackOpenedJournal('dp_lost_2', 2704n, 1500n),
      draft,
    );
    expect(sums['escrow:s1']).toBe(0n);
    expect(sums['chargeback_hold']).toBe(0n);
    expect(sums['seller_available:s1']).toBe(1799n);
    expect(sums['seller_receivable:s1']).toBe(-1799n);
  });

  it('lost chargeback of a card + wallet parcel: only the card share is reversed (RV-8)', () => {
    // $27.04, $7.04 of it from the wallet: the bank took $20.00.
    const draft = chargebackLostEscrowJournal('dp_lost_3', parcel, example, 200n, 2000n);
    expect(shown(draft)).toEqual([
      'escrow:s1 1332 0',
      'commission_revenue 147 0',
      'shipping_revenue 369 0',
      'tax_payable 152 0',
      'chargeback_hold 0 2000',
    ]);
    const sums = net(chargebackOpenedJournal('dp_lost_3', 2000n, 1500n), draft);
    expect(sums['chargeback_hold']).toBe(0n);
    expect(() => chargebackLostReleasedJournal('dp_lost_4', parcel, example, 200n, 2705n)).toThrow(
      'Lost amount',
    );
  });
});
