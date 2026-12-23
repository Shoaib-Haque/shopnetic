import { searchDocumentSchema, type RecoRailItem, type SearchDocument } from '@shopnetic/contracts';

/** A card as the rails API sends it (plan/52 RC-T56). */
export function card(n: number, over: Partial<SearchDocument> = {}): SearchDocument {
  const hex = n.toString(16).padStart(12, '0');
  return searchDocumentSchema.parse({
    id: `0191c2b4-5a6e-7c3d-8e9f-${hex}`,
    variantId: `0191c2b4-5a6e-7c3d-8e9e-${hex}`,
    productId: `0191c2b4-5a6e-7c3d-8e9d-${hex}`,
    sku: `SKU-${n}`,
    slug: `product-${n}`,
    titleI18n: { en: `Product ${n}` },
    title: `Product ${n}`,
    description: '',
    brandName: null,
    brandSlug: null,
    categoryId: '0191c2b4-5a6e-7c3d-8e9c-000000000001',
    categoryPath: ['home'],
    categoryName: 'Home',
    attributes: {},
    priceRangeMinor: { min: 1000 * n, max: 1000 * n },
    primaryImageUrl: null,
    sellerCount: 1,
    buyBoxWinnerOfferId: `0191c2b4-5a6e-7c3d-8e9b-${hex}`,
    buyBoxPriceMinor: 1000 * n,
    buyBoxCurrency: 'USD',
    buyBoxWinningSellerName: 'Seller',
    sellerSlugs: ['seller'],
    inStockSellerSlugs: ['seller'],
    ratingAvg: 4,
    ratingCount: 3,
    inStock: true,
    isActive: true,
    createdAt: 1764547200,
    updatedAt: 1764547200,
    ...over,
  });
}

export function rail(
  name: RecoRailItem['rail'],
  products: SearchDocument[],
  over: Partial<RecoRailItem> = {},
): RecoRailItem {
  return {
    rail: name,
    titleKey: name,
    titleParams: {},
    reason: { source: 'also_bought', fallback: false },
    products,
    ...over,
  };
}
