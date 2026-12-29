import { loadListedCampaignPrices, type PrismaClient } from '@shopnetic/db';
import {
  LOW_STOCK_LIMIT,
  activeSalePriceMinor,
  buildTileSrcSet,
  mediaVariantsSchema,
  effectivePriceMinor,
  listedPriceMinor,
  docToPlainText,
  productDescriptionValueSchema,
  resolveMediaUrl,
  type SearchDocument,
  type SearchSellerOffer,
  hasSellerRating,
  aisleColorTokenSchema,
  localizedTextSchema,
  type ProductDepartment,
} from '@shopnetic/contracts';

interface BuildDocumentOptions {
  /** Public address of the media store, e.g. a CDN. */
  storagePublicBaseUrl: string;
}

export async function buildSearchDocumentForVariant(
  prisma: PrismaClient,
  variantId: string,
  options: BuildDocumentOptions,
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
  const now = new Date();
  // Stored price: units in open checkouts are not counted, nothing refreshes it when they expire.
  const campaignPrices = await loadListedCampaignPrices(
    prisma,
    { offerIds: offers.map((o) => o.id) },
    { now, countHeld: false },
  );

  // plan/51 DG-T8: a digital offer has no stock rows. A file is always there; a key offer has
  // stock while it has free keys.
  const freeKeys =
    product.kind === 'digital_key'
      ? new Map(
          (
            await prisma.licenseKey.groupBy({
              by: ['offerId'],
              where: { offerId: { in: offers.map((o) => o.id) }, status: 'free' },
              _count: { _all: true },
            })
          ).map((r) => [r.offerId, r._count._all]),
        )
      : new Map<string, number>();
  const unitsOf = (o: (typeof offers)[number]): number =>
    product.kind === 'digital_file'
      ? 1
      : product.kind === 'digital_key'
        ? (freeKeys.get(o.id) ?? 0)
        : o.stocks.reduce((sum, s) => sum + Math.max(0, s.onHand - s.reserved), 0);

  for (const offer of offers) {
    const available = unitsOf(offer);
    const allowsBackorder = offer.stocks.some((s) => s.backorder);
    if (available > 0 || allowsBackorder) {
      inStock = true;
    }

    const effectivePrice = listedPriceMinor(offer, campaignPrices.get(offer.id), now);
    const price = Number(effectivePrice);
    if (Number.isFinite(price) && price >= 0) {
      prices.push(price);
    }
  }

  // Per-seller view for the shop page: only approved sellers with a live shop
  // have a public storefront (same rule as `GET /catalog/v1/sellers/:slug`).
  const sellers = await prisma.seller.findMany({
    where: { id: { in: [...new Set(offers.map((o) => o.sellerId))] }, status: 'approved' },
    include: { shop: true },
  });
  const shopSlugBySeller = new Map(
    sellers.flatMap((s) => (s.shop && !s.shop.deletedAt ? [[s.id, s.shop.slug] as const] : [])),
  );
  // C5 (plan/34 VP10): each seller's live volume price on this product, largest % for the badge.
  const volumeRules = await prisma.volumePrice.findMany({
    where: {
      productId: product.id,
      sellerId: { in: [...new Set(offers.map((o) => o.sellerId))] },
      status: 'active',
      deletedAt: null,
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      ],
    },
    include: { steps: { select: { percentBps: true } } },
  });
  const volumeMaxBySeller = new Map(
    volumeRules.flatMap((r) => {
      const max = r.steps.reduce((m, st) => Math.max(m, st.percentBps), 0);
      return max > 0 ? [[r.sellerId, max] as const] : [];
    }),
  );
  const sellerOffers = bestOfferPerSeller(
    offers.flatMap((o) => {
      const sellerSlug = shopSlugBySeller.get(o.sellerId);
      if (!sellerSlug) return [];
      const available = unitsOf(o);
      const activeSale = activeSalePriceMinor(o, now);
      const listed = campaignPrices.get(o.id);
      const campaign = listed?.soldOut ? undefined : listed;
      const ownListPrice = activeSale != null ? Number(o.priceMinor) : null;
      return [
        {
          sellerSlug,
          priceMinor: Number(listedPriceMinor(o, campaign, now)),
          listPriceMinor: campaign ? Number(effectivePriceMinor(o, now)) : ownListPrice,
          campaignName: listed?.campaignName ?? null,
          campaignSlug: listed?.campaignSlug ?? null,
          campaignType: listed?.campaignType ?? null,
          campaignEndsAt: listed ? listed.endsAt.toISOString() : null,
          campaignSoldOut: listed?.soldOut ?? false,
          currency: o.currency,
          inStock: available > 0 || o.stocks.some((s) => s.backorder),
          volumeMaxBps: volumeMaxBySeller.get(o.sellerId) ?? null,
        },
      ];
    }),
  );

  // Fetch Buybox record
  const buybox = await prisma.buybox.findUnique({
    where: { variantId },
  });

  // The card names the campaign only while the stored buy box price really is the campaign price.
  const winner = offers.find((o) => o.id === buybox?.winningOfferId);
  const winnerListed = winner ? campaignPrices.get(winner.id) : undefined;
  const winnerOnCampaignPrice =
    winnerListed !== undefined &&
    !winnerListed.soldOut &&
    winnerListed.priceMinor === buybox?.winningPriceMinor;
  const winnerCampaign = winnerOnCampaignPrice || winnerListed?.soldOut ? winnerListed : undefined;

  // Same sum as the price beside it: the regular price above what the winner costs now.
  const winnerPrice = buybox?.winningPriceMinor ?? null;
  const winnerRegular = !winner
    ? null
    : winnerOnCampaignPrice
      ? effectivePriceMinor(winner, now)
      : winner.priceMinor;
  const regularPriceMinor =
    winnerPrice !== null && winnerRegular !== null && winnerRegular > winnerPrice
      ? Number(winnerRegular)
      : null;
  const winnerUnits = winner && product.kind === 'physical' ? unitsOf(winner) : 0;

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

  // Primary & secondary image lookup (plan/54 SR-T20)
  // Only approved (`active`) media is buyer-visible; untagged (shared) images
  // make a better listing cover than a colour-specific one.
  const images = await prisma.mediaAsset.findMany({
    where: {
      ownerType: 'product',
      ownerId: product.id,
      kind: 'image',
      status: 'active',
    },
    include: { tags: { select: { optionValueId: true } } },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
  });
  const media = images.find((m) => m.tags.length === 0) ?? images[0];
  const secondaryMedia = images.find((m) => m.id !== media?.id);

  const resolveUrl = (fileKey: string | undefined): string | null =>
    resolveMediaUrl(fileKey, options.storagePublicBaseUrl) || null;
  const primaryImageUrl = resolveUrl(media?.fileKey);
  const secondaryImageUrl = resolveUrl(secondaryMedia?.fileKey);
  const srcSetOf = (asset: typeof media): string | null =>
    buildTileSrcSet(
      mediaVariantsSchema.safeParse(asset?.variants).data,
      options.storagePublicBaseUrl,
    );

  // Active variant count + deduplicated colour swatch hexes (plan/54 SR-T4, SR-T20)
  const siblingVariants = await prisma.variant.findMany({
    where: { productId: product.id, deletedAt: null, status: 'active' },
    select: {
      id: true,
      optionValues: {
        select: {
          optionValue: {
            select: { swatchHex: true },
          },
        },
      },
    },
  });
  const variantCount = Math.max(1, siblingVariants.length);
  const swatchSet = new Set<string>();
  for (const sv of siblingVariants) {
    for (const vov of sv.optionValues) {
      const hex = vov.optionValue.swatchHex?.trim();
      if (hex && /^#[0-9a-fA-F]{3,8}$/.test(hex)) swatchSet.add(hex);
      if (swatchSet.size >= 8) break;
    }
    if (swatchSet.size >= 8) break;
  }
  const swatchHexes = [...swatchSet];

  // Category Path & root department colour token resolution (plan/54 SR-T3)
  let categoryPathSegments: string[] = [product.category.slug];
  let categoryColorToken: string | null = product.category.colorToken ?? null;
  let department: ProductDepartment | null = null;
  try {
    const catRows = await prisma.$queryRawUnsafe<
      { slug: string; color_token: string | null; name_i18n: unknown }[]
    >(
      `SELECT c.slug, c.color_token, c.name_i18n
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
      categoryColorToken = catRows.find((r) => r.color_token)?.color_token ?? categoryColorToken;
      department = departmentOf(catRows[0]);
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

  // Description snippet — stored as a TipTap doc per locale (legacy rows may be strings).
  const descriptionI18n = (product.descriptionI18n ?? {}) as Record<string, unknown>;
  const description = descriptionText(
    descriptionI18n['en'] ?? Object.values(descriptionI18n)[0],
  ).slice(0, 500);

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
    primaryImageSrcSet: srcSetOf(media),
    primaryImageIsCutout: media?.isCutout ?? null,
    secondaryImageUrl,
    secondaryImageSrcSet: srcSetOf(secondaryMedia),
    swatchHexes,
    variantCount,
    categoryColorToken,
    department,
    sellerCount: buybox?.sellerCount ?? offers.length,
    buyBoxWinnerOfferId: buybox?.winningOfferId ?? null,
    buyBoxPriceMinor: buybox?.winningPriceMinor != null ? Number(buybox.winningPriceMinor) : null,
    buyBoxCampaignName: winnerCampaign?.campaignName ?? null,
    buyBoxCampaignSlug: winnerCampaign?.campaignSlug ?? null,
    buyBoxCampaignType: winnerCampaign?.campaignType ?? null,
    buyBoxCampaignEndsAt: winnerCampaign ? winnerCampaign.endsAt.toISOString() : null,
    buyBoxCampaignSoldOut: winnerCampaign?.soldOut ?? false,
    buyBoxListPriceMinor:
      winner && winnerOnCampaignPrice ? Number(effectivePriceMinor(winner, now)) : null,
    onSale: regularPriceMinor !== null,
    buyBoxRegularPriceMinor: regularPriceMinor,
    onSaleSellerSlugs: sellerOffers
      .filter((o) => o.inStock && o.listPriceMinor !== null && o.listPriceMinor > o.priceMinor)
      .map((o) => o.sellerSlug),
    buyBoxLowStock: winnerUnits > 0 && winnerUnits <= LOW_STOCK_LIMIT ? winnerUnits : null,
    buyBoxCurrency: buybox?.winningCurrency ?? product.currency ?? 'USD',
    buyBoxWinningSellerName: buybox?.winningSellerName ?? null,
    buyBoxVolumeMaxBps: buybox?.winningSellerId
      ? (volumeMaxBySeller.get(buybox.winningSellerId) ?? null)
      : null,
    buyBoxSellerRatingAvg: buyBoxSellerRating(sellers, buybox?.winningSellerId ?? null),
    sellerSlugs: sellerOffers.map((o) => o.sellerSlug),
    inStockSellerSlugs: sellerOffers.filter((o) => o.inStock).map((o) => o.sellerSlug),
    sellerOffers,
    ratingAvg: Number(product.ratingAvg ?? 0),
    ratingCount: product.ratingCount ?? 0,
    weightedRating: computeWeightedRating(Number(product.ratingAvg ?? 0), product.ratingCount ?? 0),
    inStock,
    productKind: product.kind,
    isDigital: product.kind === 'digital_file' || product.kind === 'digital_key',
    isActive: true,
    createdAt: variant.createdAt.getTime(),
    updatedAt: variant.updatedAt.getTime(),
  };
}

/** The top-level category as a department; without a usable name there is none. */
function departmentOf(
  root: { slug: string; color_token: string | null; name_i18n: unknown } | undefined,
): ProductDepartment | null {
  const name = localizedTextSchema.safeParse(root?.name_i18n);
  if (!root || !name.success) return null;
  return {
    slug: root.slug,
    name: name.data,
    colorToken: aisleColorTokenSchema.safeParse(root.color_token).data ?? null,
  };
}

/**
 * One entry per seller (a seller can list a variant more than once, e.g. new +
 * refurbished): its in-stock offer if any, cheapest first.
 */
export function bestOfferPerSeller(offers: SearchSellerOffer[]): SearchSellerOffer[] {
  const best = new Map<string, SearchSellerOffer>();
  for (const o of offers) {
    const cur = best.get(o.sellerSlug);
    if (
      !cur ||
      (o.inStock && !cur.inStock) ||
      (o.inStock === cur.inStock && o.priceMinor < cur.priceMinor)
    ) {
      best.set(o.sellerSlug, o);
    }
  }
  return [...best.values()].sort((a, b) => a.sellerSlug.localeCompare(b.sellerSlug));
}

/** Plain text of a description value; anything unparseable indexes as empty, never throws. */
export function descriptionText(value: unknown): string {
  if (typeof value === 'string') return value.replace(/<[^>]*>?/gm, '').trim();
  const parsed = productDescriptionValueSchema.safeParse(value);
  return parsed.success ? docToPlainText(parsed.data).replace(/\s+/g, ' ').trim() : '';
}

/** plan/43 BM-D6: the buy box seller's rating, null without one or under the minimum count. */
function buyBoxSellerRating(
  sellers: ReadonlyArray<{ id: string; ratingAvg: unknown; ratingCount: number }>,
  winningSellerId: string | null,
): number | null {
  const seller = winningSellerId ? sellers.find((s) => s.id === winningSellerId) : undefined;
  return seller && hasSellerRating(seller.ratingCount) ? Number(seller.ratingAvg) : null;
}

/**
 * Bayesian weighted rating score (plan/54 SR-T21, REPORT N2):
 * `(v * R + m * C) / (v + m)` with `m = 10` prior votes and `C = 4.0` prior mean.
 * Ensures a product with one 5.0 review (~4.09) ranks below twenty 4.8 reviews (~4.53).
 */
export function computeWeightedRating(ratingAvg: number, ratingCount: number): number {
  if (!Number.isFinite(ratingAvg) || !Number.isFinite(ratingCount) || ratingCount <= 0) {
    return 0;
  }
  const m = 10;
  const c = 4.0;
  const raw = (ratingCount * ratingAvg + m * c) / (ratingCount + m);
  return Math.round(Math.min(5, Math.max(0, raw)) * 1000) / 1000;
}
