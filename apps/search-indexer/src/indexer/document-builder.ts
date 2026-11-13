import type { PrismaClient } from '@shopnetic/db';
import type { SearchDocument } from '@shopnetic/contracts';

interface BuildDocumentOptions {
  storagePublicBaseUrl?: string;
}

export async function buildSearchDocumentForVariant(
  prisma: PrismaClient,
  variantId: string,
  options: BuildDocumentOptions = {},
): Promise<SearchDocument | null> {
  const variant = await prisma.variant.findUnique({
    where: { id: variantId },
    include: {
      product: {
        include: {
          category: true,
          brand: true,
        },
      },
      optionValues: {
        include: {
          optionValue: {
            include: {
              optionType: true,
            },
          },
        },
      },
    },
  });

  if (!variant || variant.deletedAt || variant.status !== 'active') {
    return null;
  }

  const product = variant.product;
  if (!product || product.deletedAt || product.status !== 'active') {
    return null;
  }

  // Fetch active offers and stocks
  const offers = await prisma.offer.findMany({
    where: {
      variantId,
      status: 'active',
      deletedAt: null,
    },
    include: {
      stocks: true,
    },
  });

  // Calculate availability and price range across active offers
  let inStock = false;
  const prices: number[] = [];

  for (const offer of offers) {
    const available = offer.stocks.reduce((sum, s) => sum + Math.max(0, s.onHand - s.reserved), 0);
    const allowsBackorder = offer.stocks.some((s) => s.backorder);
    if (available > 0 || allowsBackorder) {
      inStock = true;
    }

    const price = Number(offer.salePriceMinor ?? offer.priceMinor);
    if (Number.isFinite(price) && price >= 0) {
      prices.push(price);
    }
  }

  // Fetch Buybox record
  const buybox = await prisma.buybox.findUnique({
    where: { variantId },
  });

  // Price range calculation
  let minPrice = prices.length > 0 ? Math.min(...prices) : 0;
  let maxPrice = prices.length > 0 ? Math.max(...prices) : 0;
  if (buybox?.minPriceMinor != null && buybox?.maxPriceMinor != null) {
    minPrice = Number(buybox.minPriceMinor);
    maxPrice = Number(buybox.maxPriceMinor);
  } else if (prices.length === 0 && product.basePriceMinor != null) {
    minPrice = Number(product.basePriceMinor);
    maxPrice = Number(product.basePriceMinor);
  }

  // Primary image lookup
  const media = await prisma.mediaAsset.findFirst({
    where: {
      ownerType: 'product',
      ownerId: product.id,
      kind: 'image',
    },
    orderBy: {
      position: 'asc',
    },
  });

  let primaryImageUrl: string | null = null;
  if (media?.fileKey) {
    const base = (options.storagePublicBaseUrl || 'http://localhost:4000/uploads').replace(
      /\/$/,
      '',
    );
    primaryImageUrl = media.fileKey.startsWith('http')
      ? media.fileKey
      : `${base}/${media.fileKey.replace(/^\//, '')}`;
  }

  // Category Path resolution (slug hierarchy)
  let categoryPathSegments: string[] = [product.category.slug];
  try {
    const catRows = await prisma.$queryRawUnsafe<{ slug: string }[]>(
      `SELECT c.slug
       FROM catalog.category c, catalog.category target
       WHERE target.id = $1::uuid
         AND target.path IS NOT NULL
         AND c.path IS NOT NULL
         AND c.path @> target.path
       ORDER BY nlevel(c.path) ASC`,
      product.categoryId,
    );
    if (catRows.length > 0) {
      categoryPathSegments = catRows.map((r) => r.slug);
    }
  } catch {
    // Fallback if ltree is not initialized or query fails
    categoryPathSegments = [product.category.slug];
  }

  // Flattened attributes for faceted search
  const attributes: Record<string, string | number | boolean> = {};
  for (const vov of variant.optionValues) {
    const typeCode = vov.optionValue.optionType.code;
    const valueCode = vov.optionValue.code;
    attributes[typeCode] = valueCode;
  }

  // Title strings
  const titleI18n = (product.titleI18n as Record<string, string>) || { en: '' };
  const title = titleI18n.en ?? Object.values(titleI18n)[0] ?? '';

  // Description snippet
  const descriptionI18n = (product.descriptionI18n as Record<string, string>) || {};
  const rawDescription = descriptionI18n.en ?? Object.values(descriptionI18n)[0] ?? '';
  const description = rawDescription
    .replace(/<[^>]*>?/gm, '')
    .trim()
    .slice(0, 500);

  // Category name
  const categoryNameI18n = (product.category.nameI18n as Record<string, string>) || { en: '' };
  const categoryName =
    categoryNameI18n.en ?? Object.values(categoryNameI18n)[0] ?? product.category.slug;

  return {
    id: variant.id,
    variantId: variant.id,
    productId: product.id,
    sku: variant.skuCode || `SKU-${variant.id.slice(0, 8)}`,
    slug: product.slug,
    titleI18n,
    title,
    description,
    brandId: product.brand?.id ?? null,
    brandName: product.brand?.name ?? null,
    brandSlug: product.brand?.slug ?? null,
    categoryId: product.categoryId,
    categoryPath: categoryPathSegments,
    categoryName,
    attributes,
    priceRangeMinor: {
      min: minPrice,
      max: maxPrice,
    },
    primaryImageUrl,
    sellerCount: buybox?.sellerCount ?? offers.length,
    buyBoxWinnerOfferId: buybox?.winningOfferId ?? null,
    buyBoxPriceMinor: buybox?.winningPriceMinor != null ? Number(buybox.winningPriceMinor) : null,
    buyBoxCurrency: buybox?.winningCurrency ?? product.currency ?? 'USD',
    buyBoxWinningSellerName: buybox?.winningSellerName ?? null,
    ratingAvg: 0,
    ratingCount: 0,
    inStock,
    isActive: true,
    createdAt: variant.createdAt.getTime(),
    updatedAt: variant.updatedAt.getTime(),
  };
}
