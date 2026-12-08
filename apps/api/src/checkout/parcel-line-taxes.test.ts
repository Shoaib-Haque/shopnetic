import { describe, expect, it } from 'vitest';
import { parcelLineTaxes } from './checkout.service.js';

const lines = [
  { id: 'a', unitPriceMinor: 3000n, qty: 1 },
  { id: 'b', unitPriceMinor: 1000n, qty: 2 },
];

describe('parcelLineTaxes (plan/33 TX-T9)', () => {
  it('fake provider: splits the parcel tax by gross line amount, remainder last (C10)', () => {
    const out = parcelLineTaxes({
      taxMinor: 413n,
      shippingTaxMinor: 0n,
      taxCalculationRef: null,
      lineTaxMinor: new Map(),
      itemsMinor: 5000n,
      lines,
    });
    expect(out).toEqual([247n, 166n]);
    expect(out.reduce((a, b) => a + b, 0n)).toBe(413n);
  });

  it("Stripe: each line's own tax plus a share of shipping tax, adding up to the parcel tax", () => {
    // NY: clothing line a is exempt (0), general line b taxed 178; shipping tax 53.
    const out = parcelLineTaxes({
      taxMinor: 231n,
      shippingTaxMinor: 53n,
      taxCalculationRef: 'taxcalc_1',
      lineTaxMinor: new Map([
        ['a', 0n],
        ['b', 178n],
      ]),
      itemsMinor: 5000n,
      lines,
    });
    // a: 0 + 53 * 3000 / 5000 = 31; b: rest = 200.
    expect(out).toEqual([31n, 200n]);
    expect(out.reduce((a, b) => a + b, 0n)).toBe(231n);
  });

  it('one line takes the whole parcel tax', () => {
    expect(
      parcelLineTaxes({
        taxMinor: 462n,
        shippingTaxMinor: 49n,
        taxCalculationRef: 'taxcalc_1',
        lineTaxMinor: new Map([['a', 413n]]),
        itemsMinor: 3000n,
        lines: [lines[0]!],
      }),
    ).toEqual([462n]);
  });
});
