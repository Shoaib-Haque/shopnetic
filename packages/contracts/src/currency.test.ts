import { describe, expect, it } from 'vitest';
import { createOfferRequestSchema, updateOfferRequestSchema } from './inventory.js';
import { csvOfferRowSchema } from './bulk-import.js';
import { currencySchema, isOfferCurrency, offerCurrencySchema } from './currency.js';

const variantId = '01a21093-0e76-7cd3-bdb4-01e89a230142';

describe('offer currency (USD only at launch)', () => {
  it('accepts USD, any case', () => {
    expect(offerCurrencySchema.parse('usd')).toBe('USD');
    expect(isOfferCurrency('USD')).toBe(true);
  });

  it('rejects other supported currencies for new offers', () => {
    for (const code of ['JPY', 'GBP', 'EUR']) {
      expect(offerCurrencySchema.safeParse(code).success).toBe(false);
      expect(isOfferCurrency(code)).toBe(false);
      expect(
        createOfferRequestSchema.safeParse({ variantId, priceMinor: '100', currency: code })
          .success,
      ).toBe(false);
      expect(updateOfferRequestSchema.safeParse({ currency: code }).success).toBe(false);
      expect(
        csvOfferRowSchema.safeParse({ variantSku: 'SKU-1', priceMinor: '100', currency: code })
          .success,
      ).toBe(false);
    }
  });

  it('still reads older offers in other currencies', () => {
    expect(currencySchema.parse('JPY')).toBe('JPY');
    expect(updateOfferRequestSchema.safeParse({ priceMinor: '100' }).success).toBe(true);
  });
});
