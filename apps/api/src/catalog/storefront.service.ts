import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type {
  StorefrontProductDetail,
  StorefrontSellerProfile,
  StorefrontVariant,
  StorefrontProductOffer,
  StorefrontMediaAsset,
  SearchDocument,
  LocalizedText,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { SearchService } from '../search/search.service.js';

@Injectable()
export class StorefrontService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly searchService: SearchService,
  ) {}

  private resolveMediaUrl(fileKey: string): string {
    if (fileKey.startsWith('http://') || fileKey.startsWith('https://')) {
      return fileKey;
    }
    const base = this.env.STORAGE_PUBLIC_BASE_URL.replace(/\/$/, '');
    return `${base}/${fileKey.replace(/^\//, '')}`;
  }

  async getMerchandisingRails(): Promise<{
    newArrivals: SearchDocument[];
    deals: SearchDocument[];
    trending: SearchDocument[];
  }> {
    const [newArrivalsRes, dealsRes, trendingRes] = await Promise.all([
      this.searchService.search({ page: 1, sortBy: 'newest', limit: 8 }),
      this.searchService.search({ page: 1, sortBy: 'price_asc', inStockOnly: true, limit: 8 }),
      this.searchService.search({ page: 1, sortBy: 'best_selling', limit: 8 }),
    ]);

    return {
      newArrivals: newArrivalsRes.hits,
      deals: dealsRes.hits,
      trending: trendingRes.hits,
    };
  }

  async getCategories(): Promise<
    Array<{
      id: string;
      slug: string;
      nameI18n: LocalizedText;
      parentId: string | null;
      path: string | null;
      position: number;
    }>
  > {
    const rows = await this.prisma.$queryRawUnsafe<
      Array<{
        id: string;
        slug: string;
        name_i18n: LocalizedText;
        parent_id: string | null;
        path: string | null;
        position: number;
      }>
    >(
      `SELECT id, slug, name_i18n, parent_id, path::text AS path, position
       FROM catalog.category
       WHERE deleted_at IS NULL AND is_active = true
       ORDER BY position ASC`,
    );

    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      nameI18n: r.name_i18n,
      parentId: r.parent_id,
      path: r.path,
      position: r.position,
    }));
  }

  async getProductBySlug(slug: string): Promise<StorefrontProductDetail> {
    const product = await this.prisma.product.findUnique({
      where: { slug },
      include: {
        category: true,
        brand: true,
        variants: {
          where: { deletedAt: null, status: 'active' },
          include: {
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
        },
      },
    });

    if (!product || product.deletedAt || product.status !== 'active') {
      throw new NotFoundException(`Product not found: ${slug}`);
    }

    const variantIds = product.variants.map((v) => v.id);

    // Fetch active offers for these variants
    const offers = await this.prisma.offer.findMany({
      where: {
        variantId: { in: variantIds },
        status: 'active',
        deletedAt: null,
      },
      include: {
        stocks: true,
      },
    });

    // Fetch seller profiles for these offers
    const sellerIds = [...new Set(offers.map((o) => o.sellerId))];
    const sellers = await this.prisma.seller.findMany({
      where: { id: { in: sellerIds } },
      include: { shop: true },
    });
    const sellerMap = new Map(sellers.map((s) => [s.id, s]));

    // Fetch buybox entries for variants
    const buyboxes = await this.prisma.buybox.findMany({
      where: { variantId: { in: variantIds } },
    });
    const buyboxMap = new Map(buyboxes.map((b) => [b.variantId, b]));

    // Fetch media for product and variants
    const mediaRows = await this.prisma.mediaAsset.findMany({
      where: {
        ownerType: 'product',
        ownerId: product.id,
      },
      include: { tags: true },
      orderBy: { position: 'asc' },
    });

    const media: StorefrontMediaAsset[] = mediaRows.map((m) => ({
      id: m.id,
      ownerType: m.ownerType,
      ownerId: m.ownerId,
      kind: m.kind,
      url: this.resolveMediaUrl(m.fileKey),
      width: m.width,
      height: m.height,
      position: m.position,
      optionValueIds: m.tags.map((t) => t.optionValueId),
    }));

    // Build storefront variants
    const variants: StorefrontVariant[] = product.variants.map((variant) => {
      const variantOffers = offers.filter((o) => o.variantId === variant.id);
      const buybox = buyboxMap.get(variant.id);

      const mappedOffers: StorefrontProductOffer[] = variantOffers.map((o) => {
        const seller = sellerMap.get(o.sellerId);
        const onHand = o.stocks.reduce((acc, s) => acc + Math.max(0, s.onHand - s.reserved), 0);
        const allowsBackorder = o.stocks.some((s) => s.backorder);
        const inStock = onHand > 0 || allowsBackorder;

        return {
          id: o.id,
          sellerId: o.sellerId,
          sellerName: seller?.shop?.displayName ?? seller?.legalName ?? 'Third-Party Seller',
          sellerSlug: seller?.shop?.slug ?? null,
          isSellerVerified: seller?.kycStatus === 'verified',
          variantId: o.variantId,
          priceMinor: Number(o.priceMinor),
          salePriceMinor: o.salePriceMinor != null ? Number(o.salePriceMinor) : null,
          currency: o.currency,
          condition: o.condition,
          conditionNotes: o.conditionNotes,
          handlingDays: o.handlingDays,
          inStock,
          availableQuantity: onHand,
        };
      });

      const optionValues = variant.optionValues.map((vov) => ({
        optionTypeCode: vov.optionValue.optionType.code,
        optionTypeName: (vov.optionValue.optionType.nameI18n as LocalizedText) || {
          en: vov.optionValue.optionType.code,
        },
        optionValueCode: vov.optionValue.code,
        optionValueName: (vov.optionValue.labelI18n as LocalizedText) || {
          en: vov.optionValue.code,
        },
        hexColor: vov.optionValue.swatchHex,
        imageKey: vov.optionValue.swatchImageKey,
      }));

      const hasStock = mappedOffers.some((o) => o.inStock);

      return {
        id: variant.id,
        sku: variant.skuCode || `SKU-${variant.id.slice(0, 8)}`,
        comboSignature: variant.comboSignature,
        status: variant.status,
        optionValues,
        buyBoxOfferId: buybox?.winningOfferId ?? mappedOffers[0]?.id ?? null,
        buyBoxPriceMinor:
          buybox?.winningPriceMinor != null
            ? Number(buybox.winningPriceMinor)
            : (mappedOffers[0]?.priceMinor ?? null),
        inStock: hasStock,
        offers: mappedOffers,
      };
    });

    // Category Path resolution
    let categoryPathSegments: string[] = [product.category.slug];
    try {
      const catRows = await this.prisma.$queryRawUnsafe<{ slug: string }[]>(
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
      categoryPathSegments = [product.category.slug];
    }

    return {
      id: product.id,
      slug: product.slug,
      titleI18n: (product.titleI18n as LocalizedText) || { en: '' },
      descriptionI18n: (product.descriptionI18n as LocalizedText) || null,
      categoryId: product.categoryId,
      categoryName: (product.category.nameI18n as LocalizedText) || { en: product.category.slug },
      categorySlug: product.category.slug,
      categoryPath: categoryPathSegments,
      brandId: product.brand?.id ?? null,
      brandName: product.brand?.name ?? null,
      brandSlug: product.brand?.slug ?? null,
      basePriceMinor: product.basePriceMinor != null ? Number(product.basePriceMinor) : null,
      currency: product.currency || 'USD',
      variants,
      media,
      selectedVariantId: variants[0]?.id ?? null,
      ratingAvg: 0,
      ratingCount: 0,
    };
  }

  async getSellerBySlug(slug: string): Promise<StorefrontSellerProfile> {
    const shop = await this.prisma.shop.findUnique({
      where: { slug },
      include: {
        seller: true,
      },
    });

    if (!shop || shop.deletedAt) {
      throw new NotFoundException(`Shop not found: ${slug}`);
    }

    const seller = shop.seller;

    // Fetch active offers for this seller
    const offers = await this.prisma.offer.findMany({
      where: {
        sellerId: seller.id,
        status: 'active',
        deletedAt: null,
      },
      include: {
        stocks: true,
      },
    });

    const variantIds = offers.map((o) => o.variantId);
    const variants = await this.prisma.variant.findMany({
      where: { id: { in: variantIds } },
      include: {
        product: true,
      },
    });
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    // Fetch media for products
    const productIds = [...new Set(variants.map((v) => v.productId))];
    const media = await this.prisma.mediaAsset.findMany({
      where: {
        ownerType: 'product',
        ownerId: { in: productIds },
        kind: 'image',
      },
      orderBy: { position: 'asc' },
    });
    const mediaMap = new Map<string, string>();
    for (const m of media) {
      if (!mediaMap.has(m.ownerId)) {
        mediaMap.set(m.ownerId, this.resolveMediaUrl(m.fileKey));
      }
    }

    const sellerOffers = offers
      .map((o) => {
        const v = variantMap.get(o.variantId);
        if (!v || v.deletedAt || v.status !== 'active') return null;
        const p = v.product;
        if (!p || p.deletedAt || p.status !== 'active') return null;

        const onHand = o.stocks.reduce((acc, s) => acc + Math.max(0, s.onHand - s.reserved), 0);
        const allowsBackorder = o.stocks.some((s) => s.backorder);
        const inStock = onHand > 0 || allowsBackorder;

        return {
          id: o.id,
          variantId: o.variantId,
          productId: p.id,
          productSlug: p.slug,
          productTitleI18n: (p.titleI18n as LocalizedText) || { en: '' },
          primaryImageUrl: mediaMap.get(p.id) ?? null,
          priceMinor: Number(o.priceMinor),
          salePriceMinor: o.salePriceMinor != null ? Number(o.salePriceMinor) : null,
          currency: o.currency,
          inStock,
        };
      })
      .filter((o): o is NonNullable<typeof o> => o !== null);

    return {
      id: seller.id,
      slug: shop.slug,
      storeName: shop.displayName || seller.legalName,
      description: shop.description,
      logoUrl: shop.logoUrl ? this.resolveMediaUrl(shop.logoUrl) : null,
      bannerUrl: shop.bannerUrl ? this.resolveMediaUrl(shop.bannerUrl) : null,
      isVerified: seller.kycStatus === 'verified',
      country: seller.country,
      offers: sellerOffers,
    };
  }
}
