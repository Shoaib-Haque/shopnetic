import { describe, expect, it } from 'vitest';
import type { StorefrontVariant } from '@shopnetic/contracts';
import {
  buildProductOptions,
  parseDescription,
  pickDefaultVariantId,
} from './storefront.service.js';

const COLOR = {
  id: '00000000-0000-4000-8000-0000000000c1',
  code: 'color',
  nameI18n: { en: 'Color' },
};
const SIZE = { id: '00000000-0000-4000-8000-0000000000c2', code: 'size', nameI18n: { en: 'Size' } };

function value(type: typeof COLOR, id: string, code: string, position = 0) {
  return {
    id,
    optionTypeId: type.id,
    code,
    labelI18n: { en: code.toUpperCase() },
    swatchHex: null,
    swatchImageKey: code === 'black' ? 'swatches/black.png' : null,
    position,
    optionType: type,
  };
}

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('buildProductOptions', () => {
  const black = value(COLOR, ID(1), 'black', 5);
  const white = value(COLOR, ID(2), 'white', 1);
  const s = value(SIZE, ID(3), 's');
  const m = value(SIZE, ID(4), 'm');

  it('orders axes by product_option.position and values by product_option_value.position', () => {
    const options = buildProductOptions(
      [
        {
          optionTypeId: SIZE.id,
          position: 0,
          values: [
            { optionValueId: m.id, position: 0 },
            { optionValueId: s.id, position: 1 },
          ],
        },
        {
          optionTypeId: COLOR.id,
          position: 1,
          values: [
            { optionValueId: black.id, position: 0 },
            { optionValueId: white.id, position: 1 },
          ],
        },
      ],
      [black, s, white, m, black],
      (k) => `https://cdn.test/${k}`,
    );
    expect(options.map((o) => o.code)).toEqual(['size', 'color']);
    expect(options[0]?.values.map((v) => v.code)).toEqual(['m', 's']);
    expect(options[1]?.values.map((v) => v.code)).toEqual(['black', 'white']);
    expect(options[1]?.values[0]?.swatchImageUrl).toBe('https://cdn.test/swatches/black.png');
  });

  it('falls back to the global value position when the product has no option rows', () => {
    const options = buildProductOptions([], [black, white], (k) => k);
    expect(options[0]?.values.map((v) => v.code)).toEqual(['white', 'black']);
  });

  it('lists only values some variant uses, once each', () => {
    const options = buildProductOptions([], [black, black], (k) => k);
    expect(options[0]?.values).toHaveLength(1);
  });
});

function variant(
  id: string,
  opts: { winnerInStock?: boolean; inStock?: boolean },
): StorefrontVariant {
  const offerId = ID(900 + Number(id.slice(-3)));
  return {
    id,
    sku: id,
    comboSignature: id,
    status: 'active',
    optionValues: [],
    buyBoxOfferId: offerId,
    buyBoxPriceMinor: 100,
    inStock: opts.inStock ?? false,
    offers: [
      {
        id: offerId,
        sellerId: ID(1),
        sellerName: 'S',
        sellerSlug: null,
        isSellerVerified: false,
        sellerRatingAvg: 0,
        sellerRatingCount: 0,
        sellerPolicy: null,
        variantId: id,
        priceMinor: 100,
        salePriceMinor: null,
        campaign: null,
        saleEndsAt: null,
        currency: 'USD',
        condition: 'new',
        conditionNotes: null,
        handlingDays: 1,
        inStock: opts.winnerInStock ?? false,
        availableQuantity: 0,
      },
    ],
  };
}

describe('pickDefaultVariantId', () => {
  it('prefers a variant whose buy-box winner is in stock', () => {
    expect(
      pickDefaultVariantId([
        variant(ID(11), { inStock: true }),
        variant(ID(12), { winnerInStock: true, inStock: true }),
      ]),
    ).toBe(ID(12));
  });

  it('falls back to any in-stock variant, then the first', () => {
    expect(pickDefaultVariantId([variant(ID(11), {}), variant(ID(12), { inStock: true })])).toBe(
      ID(12),
    );
    expect(pickDefaultVariantId([variant(ID(11), {}), variant(ID(12), {})])).toBe(ID(11));
    expect(pickDefaultVariantId([])).toBeNull();
  });
});

describe('parseDescription', () => {
  it('keeps valid docs and converts legacy plain strings', () => {
    const out = parseDescription({
      en: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }],
      },
      fr: 'Bonjour',
    });
    expect(out?.['en']?.type).toBe('doc');
    expect(out?.['fr']?.content?.[0]?.type).toBe('paragraph');
  });

  it('drops invalid locales (e.g. javascript: links) and returns null when nothing is left', () => {
    const bad = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'x',
              marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
            },
          ],
        },
      ],
    };
    expect(parseDescription({ en: bad })).toBeNull();
    expect(parseDescription(null)).toBeNull();
    expect(parseDescription(['x'])).toBeNull();
  });
});
