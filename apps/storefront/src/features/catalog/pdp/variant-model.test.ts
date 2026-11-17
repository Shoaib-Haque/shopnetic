import { describe, expect, it } from 'vitest';
import type { StorefrontMediaAsset, StorefrontVariant } from '@shopnetic/contracts';
import {
  buyBoxOffer,
  resolveGallery,
  resolveVariantParam,
  selectionOf,
  valueState,
  variantForValue,
} from './variant-model';

const COLOR = 'type-color';
const SIZE = 'type-size';

function v(id: string, color: string, size: string, inStock = true): StorefrontVariant {
  const ov = (typeId: string, valueId: string) => ({
    optionTypeId: typeId,
    optionValueId: valueId,
    optionTypeCode: typeId,
    optionTypeName: { en: typeId },
    optionValueCode: valueId,
    optionValueName: { en: valueId },
    hexColor: null,
    imageKey: null,
  });
  return {
    id,
    sku: id,
    comboSignature: id,
    status: 'active',
    optionValues: [ov(COLOR, color), ov(SIZE, size)],
    buyBoxOfferId: null,
    buyBoxPriceMinor: null,
    inStock,
    offers: [],
  };
}

// The demo tee: a sparse matrix.
const blackS = v('black-s', 'black', 's');
const blackM = v('black-m', 'black', 'm');
const whiteM = v('white-m', 'white', 'm', false);
const blueL = v('blue-l', 'blue', 'l');
const variants = [blackS, blackM, whiteM, blueL];

describe('variantForValue', () => {
  it('keeps the other choices when that combination exists', () => {
    expect(variantForValue(variants, selectionOf(blackS), SIZE, 'm')?.id).toBe('black-m');
    expect(variantForValue(variants, selectionOf(blackM), COLOR, 'white')?.id).toBe('white-m');
  });

  it('switches the other axes when the combination does not exist (the old picker ignored them)', () => {
    // Black/S → Blue: there is no Blue/S, only Blue/L.
    expect(variantForValue(variants, selectionOf(blackS), COLOR, 'blue')?.id).toBe('blue-l');
    // Blue/L → S: only Black/S has S.
    expect(variantForValue(variants, selectionOf(blueL), SIZE, 's')?.id).toBe('black-s');
  });

  it('prefers an in-stock variant when the overlap ties', () => {
    const a = v('red-s-oos', 'red', 's', false);
    const b = v('red-m', 'red', 'm', true);
    expect(variantForValue([a, b], selectionOf(blueL), COLOR, 'red')?.id).toBe('red-m');
  });

  it('is undefined when no variant has the value', () => {
    expect(variantForValue(variants, selectionOf(blackS), COLOR, 'green')).toBeUndefined();
  });
});

describe('valueState', () => {
  const current = selectionOf(blackM);
  it('classifies each value relative to the other current choices', () => {
    expect(valueState(variants, current, COLOR, 'black')).toBe('selected');
    expect(valueState(variants, current, COLOR, 'white')).toBe('outOfStock');
    expect(valueState(variants, current, COLOR, 'blue')).toBe('unavailable');
    expect(valueState(variants, current, SIZE, 's')).toBe('available');
    expect(valueState(variants, current, SIZE, 'l')).toBe('unavailable');
  });
});

function media(id: string, tags: string[] = []): StorefrontMediaAsset {
  return {
    id,
    ownerType: 'product',
    ownerId: 'p',
    kind: 'image',
    url: `${id}.jpg`,
    posterUrl: null,
    variants: null,
    blurhash: null,
    altI18n: null,
    width: null,
    height: null,
    position: 0,
    optionValueIds: tags,
  };
}

describe('resolveGallery', () => {
  const all = [
    media('lifestyle'),
    media('black-front', ['black']),
    media('white-front', ['white']),
    media('black-m-detail', ['black', 'm']),
    media('black-back', ['black']),
  ];

  it('puts the most specific matches first, hides other colours, keeps defaults last', () => {
    expect(resolveGallery(all, blackM).map((m) => m.id)).toEqual([
      'black-m-detail',
      'black-front',
      'black-back',
      'lifestyle',
    ]);
    expect(resolveGallery(all, blackS).map((m) => m.id)).toEqual([
      'black-front',
      'black-back',
      'lifestyle',
    ]);
  });

  it('falls back to default media when nothing is tagged for the variant', () => {
    expect(resolveGallery(all, blueL).map((m) => m.id)).toEqual(['lifestyle']);
  });

  it('shows only untagged media when there is no variant', () => {
    expect(resolveGallery(all, undefined).map((m) => m.id)).toEqual(['lifestyle']);
  });
});

describe('resolveVariantParam', () => {
  const product = { variants, selectedVariantId: 'black-m' };
  it('uses ?v= when it names a variant of this product', () => {
    expect(resolveVariantParam(product, 'blue-l')).toEqual({ variant: blueL, staleParam: false });
  });
  it('falls back to the default (with a notice) for an unknown id', () => {
    expect(resolveVariantParam(product, 'gone')).toEqual({ variant: blackM, staleParam: true });
  });
  it('uses the default without a notice when absent; first value of a repeated key', () => {
    expect(resolveVariantParam(product, undefined)).toEqual({ variant: blackM, staleParam: false });
    expect(resolveVariantParam(product, ['white-m', 'x']).variant?.id).toBe('white-m');
  });
});

describe('buyBoxOffer', () => {
  it('returns undefined for a variant without offers', () => {
    expect(buyBoxOffer(blackS)).toBeUndefined();
    expect(buyBoxOffer(undefined)).toBeUndefined();
  });
});
