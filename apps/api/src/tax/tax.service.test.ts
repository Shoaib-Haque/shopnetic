import { describe, expect, it } from 'vitest';
import { TaxService } from './tax.service.js';

describe('TaxService', () => {
  const service = new TaxService();

  it('quotes fake tax at 825 bps half-up', () => {
    // 10000 taxable -> 825 tax
    const quotes = service.quote({
      address: null,
      subOrders: [
        { itemsMinor: 8000n, shippingMinor: 2000n }, // 10000 -> 825
        { itemsMinor: 2000n, shippingMinor: 399n }, // 2399 * 825 = 1979175 + 5000 = 1984175 / 10000 = 198
        { itemsMinor: 0n, shippingMinor: 0n },
      ],
    });

    expect(quotes[0]).toBe(825n);
    expect(quotes[1]).toBe(198n);
    expect(quotes[2]).toBe(0n);
  });
});
