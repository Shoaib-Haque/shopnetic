import { describe, expect, it } from 'vitest';
import { returnLineItemTaxes, returnRefundPreview } from './return-amounts.js';

describe('returnRefundPreview (plan/47 RT-T7, RT-P2)', () => {
  it('matches plan/47 section 3 Example A (card, changed-mind, 1 of 2 items -> $5.81)', () => {
    // Mug $10.00 + tax $0.80 - $4.99 pickup = $5.81
    const res = returnRefundPreview(
      { shippingMinor: 499n, shippingTaxMinor: 40n },
      [
        {
          qty: 1,
          lineQty: 1,
          lineTotalMinor: 1000n,
          itemTaxMinor: 80n,
        },
      ],
      'changed_mind',
      false,
      499n,
    );

    expect(res).toEqual({
      itemsMinor: 1000n,
      itemTaxMinor: 80n,
      shippingMinor: 0n,
      shippingTaxMinor: 0n,
      pickupFeeMinor: 499n,
      totalMinor: 581n,
    });
  });

  it('matches plan/47 section 3 Example B (seller-fault, whole parcel -> $48.99)', () => {
    // Lamp $40.00 + tax $3.60 + outbound shipping $4.99 + shipping tax $0.40 = $48.99
    const res = returnRefundPreview(
      { shippingMinor: 499n, shippingTaxMinor: 40n },
      [
        {
          qty: 1,
          lineQty: 1,
          lineTotalMinor: 4000n,
          itemTaxMinor: 360n,
        },
      ],
      'seller_fault',
      true,
      499n,
    );

    expect(res).toEqual({
      itemsMinor: 4000n,
      itemTaxMinor: 360n,
      shippingMinor: 499n,
      shippingTaxMinor: 40n,
      pickupFeeMinor: 0n,
      totalMinor: 4899n,
    });
  });

  it('does not refund outbound shipping for seller-fault partial return (RT-P2)', () => {
    const res = returnRefundPreview(
      { shippingMinor: 499n, shippingTaxMinor: 40n },
      [{ qty: 1, lineQty: 1, lineTotalMinor: 2000n, itemTaxMinor: 160n }],
      'seller_fault',
      false,
      499n,
    );
    expect(res.shippingMinor).toBe(0n);
    expect(res.shippingTaxMinor).toBe(0n);
    expect(res.totalMinor).toBe(2160n);
  });

  it('clamps changed-mind refund at 0 when pickup fee exceeds item + tax', () => {
    const res = returnRefundPreview(
      { shippingMinor: 499n, shippingTaxMinor: 40n },
      [{ qty: 1, lineQty: 1, lineTotalMinor: 300n, itemTaxMinor: 24n }],
      'changed_mind',
      true,
      499n,
    );
    expect(res.pickupFeeMinor).toBe(324n);
    expect(res.totalMinor).toBe(0n);
    expect(res.shippingMinor).toBe(0n);
  });
});

describe('returnLineItemTaxes (plan/47 RT-T7, plan/33 TX-T9)', () => {
  it("Stripe Tax: keeps each line's own tax, removing its shipping-tax share", () => {
    // Line a: $50 clothing, own tax $0 (exempt); line b: $50 general goods, own tax $4.44.
    // Shipping tax $0.40 spread 20/20 by gross amount, as checkout stored it.
    const taxes = returnLineItemTaxes(
      { itemsSubtotalMinor: 10_000n, itemsTaxMinor: 444n, shippingTaxMinor: 40n },
      [
        { id: 'a', lineTotalMinor: 5_000n, netItemsMinor: 5_000n, taxMinor: 20n },
        { id: 'b', lineTotalMinor: 5_000n, netItemsMinor: 5_000n, taxMinor: 464n },
      ],
      true,
    );
    expect(taxes.get('a')).toBe(0n);
    expect(taxes.get('b')).toBe(444n);
  });

  it('no provider: proportional split by net amount, remainder to the last line', () => {
    const taxes = returnLineItemTaxes(
      { itemsSubtotalMinor: 3_000n, itemsTaxMinor: 241n, shippingTaxMinor: 40n },
      [
        { id: 'b', lineTotalMinor: 2_000n, netItemsMinor: 2_000n, taxMinor: 0n },
        { id: 'a', lineTotalMinor: 1_000n, netItemsMinor: 1_000n, taxMinor: 0n },
      ],
      false,
    );
    expect(taxes.get('a')).toBe(80n);
    expect(taxes.get('b')).toBe(161n);
  });
});
