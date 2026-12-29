import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  activeSalePriceMinor,
  aisleColorTokenSchema,
  listedPriceMinor,
  localizedTextSchema,
  SHOP_PAGE_SIZE,
  mediaVariantsSchema,
  productDescriptionValueSchema,
  resolveMediaVariantsUrls,
  type AisleColorTokenDto,
  type StorefrontProductDetail,
  type StorefrontProductOption,
  type StorefrontSellerProfile,
  type StorefrontShopQuery,
  type StorefrontVariant,
  type StorefrontProductOffer,
  type StorefrontMediaAsset,
  type StorefrontBrandItem,
  type StorefrontBrandDetail,
  RECO_RAIL_MIN,
  type SearchDocument,
  type LocalizedText,
  type DepartmentTile,
  type HomeDepartmentTilesResponse,
  type DepartmentTileSubCategory,
} from '@shopnetic/contracts';
import { loadFitSummary, loadSizeCharts } from './size-chart-lookup.js';
import { Prisma, loadListedCampaignPrices, offersAtLowestRecentPrice } from '@shopnetic/db';

/** Sub-category cells per department tile (2×2, plan/40 section 5.2). */
const TILE_CELLS = 4;
import { PrismaService } from '../prisma/prisma.service.js';
import { publicMediaUrl } from '../common/media-url.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { SearchService } from '../search/search.service.js';
import { digitalAvailable } from '@shopnetic/payments';
import {
  changedMindReturnable,
  resolveCategoryChangedMindReturnable,
  type CategoryReturnableNode,
} from './returnable.js';
import { loadStorefrontShopPolicies } from '../seller/shop-policy.service.js';

interface ShopProductDbRow {
  product_id: string;
  product_slug: string;
  product_title_i18n: LocalizedText;
  product_created_at: Date;
  brand_name: string | null;
  price_minor: bigint;
  campaign_name: string | null;
  campaign_slug: string | null;
  campaign_type: 'event' | 'flash' | null;
  campaign_ends_at: Date | null;
  campaign_sold_out: boolean;
  list_price_minor: bigint | null;
  currency: string;
  in_stock: boolean;
}

/** Cards in each home merchandising rail. */
const MERCH_RAIL_SIZE = 8;

@Injectable()
export class StorefrontService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly searchService: SearchService,
  ) {}

  /** Why a variant without a buyable offer has none; a variant nobody offers is not in the map. */
  private async waitingOffers(
    variantIds: string[],
    digital: boolean,
  ): Promise<Map<string, 'out_of_stock' | 'in_review'>> {
    if (variantIds.length === 0) return new Map();
    const offers = await this.prisma.offer.findMany({
      where: {
        variantId: { in: variantIds },
        status: { in: digital ? ['out_of_stock', 'under_review'] : ['out_of_stock'] },
        deletedAt: null,
      },
      select: { variantId: true, sellerId: true, status: true },
    });
    const approved = await this.prisma.seller.findMany({
      where: { id: { in: offers.map((o) => o.sellerId) }, status: 'approved', deletedAt: null },
      select: { id: true },
    });
    const approvedIds = new Set(approved.map((s) => s.id));
    const reasons = new Map<string, 'out_of_stock' | 'in_review'>();
    for (const o of offers) {
      if (!approvedIds.has(o.sellerId)) continue;
      if (o.status === 'out_of_stock') reasons.set(o.variantId, 'out_of_stock');
      else if (!reasons.has(o.variantId)) reasons.set(o.variantId, 'in_review');
    }
    return reasons;
  }

  private resolveMediaUrl(fileKey: string): string {
    return publicMediaUrl(this.env.STORAGE_PUBLIC_BASE_URL, fileKey);
  }

  async getMerchandisingRails(): Promise<{
    newArrivals: SearchDocument[];
    deals: SearchDocument[];
    trending: SearchDocument[];
  }> {
    const [newArrivalsRes, dealsRes, trending] = await Promise.all([
      this.searchService.search({ page: 1, sortBy: 'newest', limit: MERCH_RAIL_SIZE }),
      this.searchService.search({
        page: 1,
        sortBy: 'price_asc',
        inStockOnly: true,
        limit: MERCH_RAIL_SIZE,
      }),
      this.trendingRail(),
    ]);

    return {
      newArrivals: newArrivalsRes.hits,
      deals: dealsRes.hits,
      trending: trending ?? newArrivalsRes.hits,
    };
  }

  /**
   * plan/52 RC-T29, RC-D4: units sold in the last 7 days (`reco.product_list` `trending_7d`,
   * written hourly), in stock, not hidden by staff. `null` (show newest) with fewer than 4; an
   * empty rail when staff switched "Trending" off.
   */
  private async trendingRail(): Promise<SearchDocument[] | null> {
    const [setting, rows] = await Promise.all([
      this.prisma.recoRailSetting.findUnique({ where: { rail: 'trending' } }),
      this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT pl."product_id"::text AS "id" FROM "reco"."product_list" pl
        WHERE pl."list" = 'trending_7d' AND pl."scope" = 'global'
          AND NOT EXISTS (SELECT 1 FROM "reco"."hidden_product" h WHERE h."product_id" = pl."product_id")
        ORDER BY pl."rank" LIMIT 40`,
    ]);
    if (setting && !setting.enabled) return [];
    const ids = rows.map((r) => r.id);
    const hits = ids.length > 0 ? await this.searchService.findInStockByProductIds(ids) : [];
    const byId = new Map(hits.map((h) => [h.productId, h]));
    const cards = ids.flatMap((id) => byId.get(id) ?? []).slice(0, MERCH_RAIL_SIZE);
    return cards.length >= RECO_RAIL_MIN ? cards : null;
  }

  async getCategories(): Promise<
    Array<{
      id: string;
      slug: string;
      nameI18n: LocalizedText;
      parentId: string | null;
      path: string | null;
      position: number;
      colorToken: AisleColorTokenDto | null;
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
        color_token: string | null;
      }>
    >(
      `SELECT id, slug, name_i18n, parent_id, path::text AS path, position, color_token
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
      colorToken: aisleColorTokenSchema.safeParse(r.color_token).data ?? null,
    }));
  }

  async getBrandDirectory(): Promise<{ brands: StorefrontBrandItem[] }> {
    const dbBrands = await this.prisma.brand.findMany({
      where: {
        status: 'active',
        deletedAt: null,
      },
      orderBy: [{ name: 'asc' }],
    });

    if (dbBrands.length === 0) {
      return { brands: [] };
    }

    const productCounts = await this.searchService.getBrandProductCounts();

    const brands: StorefrontBrandItem[] = [];
    for (const b of dbBrands) {
      const count = productCounts[b.slug] ?? 0;
      if (count <= 0) continue;
      brands.push({
        id: b.id,
        name: b.name,
        slug: b.slug,
        displayNameI18n: (b.displayNameI18n as LocalizedText | null) ?? null,
        logoUrl: b.logoKey ? this.resolveMediaUrl(b.logoKey) : null,
        productCount: count,
      });
    }

    return { brands };
  }

  async getBrandBySlug(slug: string): Promise<StorefrontBrandDetail> {
    const brand = await this.prisma.brand.findUnique({
      where: { slug },
      include: {
        mergedInto: true,
      },
    });

    if (!brand) {
      throw new NotFoundException(`Brand not found: ${slug}`);
    }

    // A merged brand has mergedIntoBrandId (and is typically soft-deleted)
    if (brand.mergedIntoBrandId) {
      const visited = new Set<string>([brand.id]);
      let current = brand.mergedInto;
      let depth = 0;
      while (current && depth < 10) {
        if (visited.has(current.id)) break;
        visited.add(current.id);

        if (current.status === 'active' && current.deletedAt === null) {
          if (!current.mergedIntoBrandId) {
            return {
              kind: 'redirect',
              canonicalSlug: current.slug,
            };
          }
        }

        if (current.mergedIntoBrandId) {
          current = await this.prisma.brand.findUnique({
            where: { id: current.mergedIntoBrandId },
            include: { mergedInto: true },
          });
        } else {
          break;
        }
        depth++;
      }
      throw new NotFoundException(`Merged brand target not active: ${slug}`);
    }

    if (brand.deletedAt !== null || brand.status !== 'active') {
      throw new NotFoundException(`Brand not found or inactive: ${slug}`);
    }

    const productCount = await this.searchService.getBrandProductCount(brand.slug);

    return {
      kind: 'canonical',
      brand: {
        id: brand.id,
        name: brand.name,
        slug: brand.slug,
        displayNameI18n: (brand.displayNameI18n as LocalizedText | null) ?? null,
        logoUrl: brand.logoKey ? this.resolveMediaUrl(brand.logoKey) : null,
        productCount,
      },
    };
  }

  async getProductBySlug(slug: string): Promise<StorefrontProductDetail> {
    const product = await this.prisma.product.findUnique({
      where: { slug },
      include: {
        category: true,
        brand: true,
        options: {
          include: { optionType: true, values: true },
        },
        variants: {
          where: { deletedAt: null, status: 'active' },
          // Stable order — the default variant and value order must not flip between requests.
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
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

    const withoutOffers = variantIds.filter((v) => !offers.some((o) => o.variantId === v));
    const waiting = await this.waitingOffers(withoutOffers, product.kind !== 'physical');

    // Fetch seller profiles for these offers
    const sellerIds = [...new Set(offers.map((o) => o.sellerId))];
    const sellers = await this.prisma.seller.findMany({
      where: { id: { in: sellerIds } },
      include: { shop: true },
    });
    const sellerMap = new Map(sellers.map((s) => [s.id, s]));
    // plan/53 SD-T22: each seller's policy in force for the buy box.
    const policyMap = await loadStorefrontShopPolicies(this.prisma, sellerIds);

    // Fetch buybox entries for variants
    const buyboxes = await this.prisma.buybox.findMany({
      where: { variantId: { in: variantIds } },
    });
    const buyboxMap = new Map(buyboxes.map((b) => [b.variantId, b]));

    // Shared catalog media. Only `active` assets are buyer-visible — pending and
    // rejected uploads stay in moderation (plan/26 section 5).
    const mediaRows = await this.prisma.mediaAsset.findMany({
      where: {
        ownerType: 'product',
        ownerId: product.id,
        status: 'active',
      },
      include: { tags: true },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });

    const base = this.env.STORAGE_PUBLIC_BASE_URL;
    const media: StorefrontMediaAsset[] = mediaRows.map((m) => {
      const variants = mediaVariantsSchema.safeParse(m.variants);
      return {
        id: m.id,
        ownerType: m.ownerType,
        ownerId: m.ownerId,
        kind: m.kind,
        url: this.resolveMediaUrl(m.fileKey),
        posterUrl: m.posterKey ? this.resolveMediaUrl(m.posterKey) : null,
        variants: variants.success ? resolveMediaVariantsUrls(variants.data, base) : null,
        blurhash: m.blurhash,
        isCutout: m.isCutout,
        altI18n: (m.altI18n as LocalizedText | null) ?? null,
        width: m.width,
        height: m.height,
        position: m.position,
        optionValueIds: m.tags.map((t) => t.optionValueId),
      };
    });

    // Category Path & changed-mind returnability resolution (plan/47 RT-T4)
    let categoryPathSegments: string[] = [product.category.slug];
    let departmentColor: string | null = null;
    let categoryReturnableChain: CategoryReturnableNode[] = [
      { changedMindReturnable: product.category.changedMindReturnable ?? null },
    ];
    try {
      const catRows = await this.prisma.$queryRawUnsafe<
        { slug: string; changed_mind_returnable: boolean | null; color_token: string | null }[]
      >(
        `SELECT c.slug, c.changed_mind_returnable, c.color_token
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
        departmentColor = catRows[0]?.color_token ?? null;
        categoryReturnableChain = catRows.map((r) => ({
          changedMindReturnable: r.changed_mind_returnable,
        }));
      }
    } catch {
      categoryPathSegments = [product.category.slug];
    }
    const categoryReturnable = resolveCategoryChangedMindReturnable(categoryReturnableChain);

    const sizeCharts = await loadSizeCharts(this.prisma, product);

    // Build storefront variants
    const now = new Date();
    const campaignPrices = await loadListedCampaignPrices(
      this.prisma,
      { offerIds: offers.map((o) => o.id) },
      { now },
    );
    const lowestOffers = await offersAtLowestRecentPrice(
      this.prisma,
      offers.map((o) => ({
        offerId: o.id,
        priceMinor: listedPriceMinor(o, campaignPrices.get(o.id), now),
        currency: o.currency,
      })),
      now,
    );
    // plan/51 DG-T8: free keys of a key offer; a file offer is always available.
    const digitalUnits =
      product.kind === 'physical'
        ? new Map<string, number>()
        : await digitalAvailable(
            this.prisma,
            offers.map((o) => o.id),
          );
    const variants: StorefrontVariant[] = product.variants.map((variant) => {
      const variantOffers = offers.filter((o) => o.variantId === variant.id);
      const buybox = buyboxMap.get(variant.id);

      const mappedOffers: StorefrontProductOffer[] = variantOffers.map((o) => {
        const seller = sellerMap.get(o.sellerId);
        const digital = digitalUnits.get(o.id);
        const onHand =
          digital ?? o.stocks.reduce((acc, s) => acc + Math.max(0, s.onHand - s.reserved), 0);
        const allowsBackorder = digital === undefined && o.stocks.some((s) => s.backorder);
        const inStock = onHand > 0 || allowsBackorder;
        const activeSale = activeSalePriceMinor(o, now);
        const campaign = campaignPrices.get(o.id);

        return {
          id: o.id,
          sellerId: o.sellerId,
          sellerName: seller?.shop?.displayName ?? seller?.legalName ?? 'Third-Party Seller',
          sellerSlug: seller?.shop?.slug ?? null,
          isSellerVerified: seller?.kycStatus === 'verified',
          sellerRatingAvg: Number(seller?.ratingAvg ?? 0),
          sellerRatingCount: seller?.ratingCount ?? 0,
          sellerReplyBucket: seller?.replyBucket ?? null,
          sellerPolicy: policyMap.get(o.sellerId) ?? null,
          variantId: o.variantId,
          priceMinor: Number(o.priceMinor),
          salePriceMinor: activeSale != null ? Number(activeSale) : null,
          saleEndsAt:
            activeSale != null && o.saleEndsAt != null ? o.saleEndsAt.toISOString() : null,
          campaign: campaign
            ? {
                name: campaign.campaignName,
                slug: campaign.campaignSlug,
                type: campaign.campaignType,
                priceMinor: Number(campaign.priceMinor),
                endsAt: campaign.endsAt.toISOString(),
                soldOut: campaign.soldOut,
                dealClaimedPct: campaign.dealClaimedPct,
              }
            : null,
          currency: o.currency,
          condition: o.condition,
          conditionNotes: o.conditionNotes,
          handlingDays: o.handlingDays,
          changedMindReturnable: changedMindReturnable(categoryReturnableChain, {
            changedMindReturnable: o.changedMindReturnable,
          }),
          lowestIn30Days: lowestOffers.has(o.id),
          inStock,
          availableQuantity: onHand,
        };
      });

      const optionValues = variant.optionValues.map((vov) => ({
        optionTypeId: vov.optionTypeId,
        optionValueId: vov.optionValueId,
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
      const shownOffer =
        variantOffers.find((o) => o.id === buybox?.winningOfferId) ?? variantOffers[0];

      return {
        id: variant.id,
        sku: variant.skuCode || `SKU-${variant.id.slice(0, 8)}`,
        comboSignature: variant.comboSignature,
        status: variant.status,
        optionValues,
        buyBoxOfferId: shownOffer?.id ?? null,
        // From the offer itself, so it always equals the price shown for that offer.
        buyBoxPriceMinor: shownOffer
          ? Number(listedPriceMinor(shownOffer, campaignPrices.get(shownOffer.id), now))
          : null,
        inStock: hasStock,
        noOfferReason: waiting.get(variant.id) ?? null,
        offers: mappedOffers,
      };
    });

    const options = buildProductOptions(
      product.options,
      product.variants.flatMap((v) => v.optionValues.map((vov) => vov.optionValue)),
      (key) => this.resolveMediaUrl(key),
    );

    return {
      id: product.id,
      slug: product.slug,
      titleI18n: (product.titleI18n as LocalizedText) || { en: '' },
      descriptionI18n: parseDescription(product.descriptionI18n),
      categoryId: product.categoryId,
      categoryName: (product.category.nameI18n as LocalizedText) || { en: product.category.slug },
      categorySlug: product.category.slug,
      categoryPath: categoryPathSegments,
      categoryColorToken: aisleColorTokenSchema.safeParse(departmentColor).data ?? null,
      brandId: product.brand?.id ?? null,
      brandName: product.brand?.name ?? null,
      brandSlug: product.brand?.slug ?? null,
      basePriceMinor: product.basePriceMinor != null ? Number(product.basePriceMinor) : null,
      currency: product.currency || 'USD',
      options,
      variants,
      media,
      selectedVariantId: pickDefaultVariantId(variants),
      returnWindowDays: this.env.RETURN_WINDOW_DAYS ?? 14,
      changedMindReturnable: categoryReturnable,
      kind: product.kind,
      ratingAvg: Number(product.ratingAvg ?? 0),
      ratingCount: product.ratingCount ?? 0,
      sizeCharts,
      // Only next to a size table (SR-T22).
      fit: sizeCharts.length > 0 ? await loadFitSummary(this.prisma, product.id) : null,
    };
  }

  /**
   * Public shop (plan/04 Group 8): profile + one page of the products it sells,
   * one entry per product at *this* shop's price. Only approved sellers have a
   * public shop — draft, in-review, suspended, offboarding and closed → 404.
   *
   * Query runs directly in PostgreSQL with `DISTINCT ON (product_id)` (best offer:
   * in-stock first, then cheapest), outer sort, and pagination.
   */
  async getSellerBySlug(
    slug: string,
    query: StorefrontShopQuery,
  ): Promise<StorefrontSellerProfile> {
    const shop = await this.prisma.shop.findUnique({
      where: { slug },
      include: { seller: true },
    });
    if (!shop || shop.deletedAt || shop.seller.status !== 'approved') {
      throw new NotFoundException(`Shop not found: ${slug}`);
    }
    const seller = shop.seller;
    const now = new Date();

    const orderByClause =
      query.sort === 'price_asc'
        ? Prisma.sql`ORDER BY price_minor ASC, product_slug ASC`
        : query.sort === 'price_desc'
          ? Prisma.sql`ORDER BY price_minor DESC, product_slug ASC`
          : Prisma.sql`ORDER BY product_created_at DESC, product_slug ASC`;

    const listed = [
      ...(await loadListedCampaignPrices(this.prisma, { sellerId: seller.id }, { now })),
    ];
    const campaignOfferIds = listed.map(([offerId]) => offerId);
    const campaignPricesMinor = listed.map(([, c]) => c.priceMinor);
    const campaignNames = listed.map(([, c]) => c.campaignName);
    const campaignSlugs = listed.map(([, c]) => c.campaignSlug);
    const campaignTypes = listed.map(([, c]) => c.campaignType);
    const campaignEndsAt = listed.map(([, c]) => c.endsAt);
    const campaignSoldOut = listed.map(([, c]) => c.soldOut);

    const limit = SHOP_PAGE_SIZE;
    const offset = (query.page - 1) * SHOP_PAGE_SIZE;

    const [countResult, rows] = await Promise.all([
      this.prisma.$queryRaw<[{ count: number }]>`
        SELECT COUNT(DISTINCT v.product_id)::int AS count
        FROM "inventory"."offer" o
        JOIN "catalog"."variant" v ON v.id = o.variant_id AND v.status = 'active' AND v.deleted_at IS NULL
        JOIN "catalog"."product" p ON p.id = v.product_id AND p.status = 'active' AND p.deleted_at IS NULL
        WHERE o.seller_id = ${seller.id}::uuid
          AND o.status = 'active'
          AND o.deleted_at IS NULL
      `,
      this.prisma.$queryRaw<ShopProductDbRow[]>`
        WITH campaign_price AS (
          SELECT * FROM unnest(
            ${campaignOfferIds}::uuid[],
            ${campaignPricesMinor}::bigint[],
            ${campaignNames}::text[],
            ${campaignSlugs}::text[],
            ${campaignTypes}::text[],
            ${campaignEndsAt}::timestamptz[],
            ${campaignSoldOut}::boolean[]
          ) AS c(offer_id, price_minor, campaign_name, campaign_slug, campaign_type, campaign_ends_at, sold_out)
        ),
        priced_offer AS (
          SELECT
            o.id, o.variant_id, o.currency, o.price_minor AS normal_price_minor,
            CASE
              WHEN o.sale_price_minor IS NOT NULL
                AND (o.sale_starts_at IS NULL OR o.sale_starts_at <= ${now})
                AND (o.sale_ends_at IS NULL OR o.sale_ends_at >= ${now})
              THEN o.sale_price_minor
              ELSE NULL
            END AS sale_price_minor,
            CASE WHEN NOT c.sold_out THEN c.price_minor END AS campaign_price_minor,
            c.campaign_name,
            c.campaign_slug,
            c.campaign_type,
            c.campaign_ends_at,
            COALESCE(c.sold_out, false) AS campaign_sold_out
          FROM "inventory"."offer" o
          LEFT JOIN campaign_price c ON c.offer_id = o.id
          WHERE o.seller_id = ${seller.id}::uuid
            AND o.status = 'active'
            AND o.deleted_at IS NULL
        ),
        stocked_offer AS (
          SELECT
            o.*,
            COALESCE(o.campaign_price_minor, o.sale_price_minor, o.normal_price_minor)::bigint
              AS price_minor,
            -- Struck through: the own price during a campaign, the normal price during a sale.
            (CASE
              WHEN o.campaign_price_minor IS NOT NULL
              THEN COALESCE(o.sale_price_minor, o.normal_price_minor)
              WHEN o.sale_price_minor IS NOT NULL THEN o.normal_price_minor
              ELSE NULL
            END)::bigint AS list_price_minor,
            (
              COALESCE(
                (
                  SELECT SUM(GREATEST(0, s.on_hand - s.reserved)) > 0
                    OR BOOL_OR(COALESCE(s.backorder, false))
                  FROM "inventory"."stock" s
                  WHERE s.offer_id = o.id
                ),
                false
              )
              -- plan/51 DG-T8: a file is always there; a key offer has stock while it has free keys.
              OR EXISTS (
                SELECT 1
                FROM "catalog"."variant" dv
                JOIN "catalog"."product" dp ON dp.id = dv.product_id
                WHERE dv.id = o.variant_id
                  AND (
                    dp.kind = 'digital_file'
                    OR (
                      dp.kind = 'digital_key'
                      AND EXISTS (
                        SELECT 1 FROM "digital"."license_key" k
                        WHERE k.offer_id = o.id AND k.status = 'free'
                      )
                    )
                  )
              )
            ) AS in_stock
          FROM priced_offer o
        ),
        product_best_offers AS (
          SELECT DISTINCT ON (v.product_id)
            v.product_id,
            p.slug AS product_slug,
            p.title_i18n AS product_title_i18n,
            p.created_at AS product_created_at,
            b.name AS brand_name,
            o.price_minor,
            o.list_price_minor,
            o.campaign_name,
            o.campaign_slug,
            o.campaign_type,
            o.campaign_ends_at,
            o.campaign_sold_out,
            o.currency,
            o.in_stock
          FROM stocked_offer o
          JOIN "catalog"."variant" v ON v.id = o.variant_id AND v.status = 'active' AND v.deleted_at IS NULL
          JOIN "catalog"."product" p ON p.id = v.product_id AND p.status = 'active' AND p.deleted_at IS NULL
          LEFT JOIN "catalog"."brand" b ON b.id = p.brand_id AND b.deleted_at IS NULL
          ORDER BY v.product_id, o.in_stock DESC, o.price_minor ASC, o.id ASC
        )
        SELECT *
        FROM product_best_offers
        ${orderByClause}
        LIMIT ${limit} OFFSET ${offset}
      `,
    ]);

    const totalCount = countResult[0]?.count ?? 0;
    const totalPages = Math.ceil(totalCount / SHOP_PAGE_SIZE);

    // Cover image per product: approved images only, untagged (shared) first.
    const productIds = rows.map((r) => r.product_id);
    const coverByProduct = new Map<string, string>();
    if (productIds.length > 0) {
      const images = await this.prisma.mediaAsset.findMany({
        where: {
          ownerType: 'product',
          ownerId: { in: productIds },
          kind: 'image',
          status: 'active',
        },
        include: { tags: { select: { optionValueId: true } } },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      });
      for (const untaggedPass of [true, false]) {
        for (const m of images) {
          if (coverByProduct.has(m.ownerId) || (untaggedPass && m.tags.length > 0)) continue;
          coverByProduct.set(m.ownerId, this.resolveMediaUrl(m.fileKey));
        }
      }
    }

    return {
      id: seller.id,
      slug: shop.slug,
      storeName: shop.displayName,
      description: shop.description ?? null,
      logoUrl: shop.logoUrl ? this.resolveMediaUrl(shop.logoUrl) : null,
      bannerUrl: shop.bannerUrl ? this.resolveMediaUrl(shop.bannerUrl) : null,
      isVerified: seller.kycStatus === 'verified',
      ratingAvg: Number(seller.ratingAvg),
      ratingCount: seller.ratingCount,
      replyBucket: seller.replyBucket ?? null,
      policy: (await loadStorefrontShopPolicies(this.prisma, [seller.id])).get(seller.id) ?? null,
      country: seller.country,
      createdAt: shop.createdAt.toISOString(),
      productCount: totalCount,
      page: query.page,
      totalPages,
      products: rows.map((r) => ({
        productId: r.product_id,
        slug: r.product_slug,
        titleI18n: (r.product_title_i18n as LocalizedText) || { en: '' },
        brandName: r.brand_name ?? null,
        primaryImageUrl: coverByProduct.get(r.product_id) ?? null,
        priceMinor: Number(r.price_minor),
        listPriceMinor: r.list_price_minor != null ? Number(r.list_price_minor) : null,
        campaignName: r.campaign_name,
        campaignSlug: r.campaign_slug,
        campaignType: r.campaign_type,
        campaignEndsAt: r.campaign_ends_at ? r.campaign_ends_at.toISOString() : null,
        campaignSoldOut: r.campaign_sold_out,
        currency: r.currency,
        inStock: r.in_stock,
      })),
    };
  }

  /**
   * Home department tiles (plan/40 section 5.2). `departments` is the storefront's
   * curated, ordered root list (apps/storefront/src/config/nav.ts). Each active
   * root gets up to 4 active children (by position); the cell image is the top
   * product image of that child, all fetched in ONE multi-search round trip.
   */
  async getDepartmentTiles(departments: readonly string[]): Promise<HomeDepartmentTilesResponse> {
    const cats = await this.prisma.category.findMany({
      where: { deletedAt: null, isActive: true },
      select: { id: true, slug: true, nameI18n: true, parentId: true, position: true },
      orderBy: { position: 'asc' },
    });
    const name = (raw: unknown, slug: string): LocalizedText => {
      const parsed = localizedTextSchema.safeParse(raw);
      return parsed.success ? parsed.data : { en: slug };
    };

    const roots = departments.flatMap((slug) => {
      const root = cats.find((c) => c.slug === slug && c.parentId === null);
      if (!root) return [];
      const children = cats.filter((c) => c.parentId === root.id).slice(0, TILE_CELLS);
      return [{ root, children }];
    });

    const images = await this.searchService.getDepartmentTileImages(
      roots.flatMap((r) => r.children.map((c) => c.slug)),
    );

    const tiles: DepartmentTile[] = roots.map(({ root, children }) => ({
      departmentSlug: root.slug,
      departmentNameI18n: name(root.nameI18n, root.slug),
      subCategories: children.map(
        (c): DepartmentTileSubCategory => ({
          slug: c.slug,
          nameI18n: name(c.nameI18n, c.slug),
          imageUrl: images.get(c.slug) ?? null,
        }),
      ),
    }));
    return { tiles };
  }
}

// ── PDP read-model helpers (exported for unit tests) ────────────────────────

interface OptionValueRow {
  id: string;
  optionTypeId: string;
  code: string;
  labelI18n: unknown;
  swatchHex: string | null;
  swatchImageKey: string | null;
  position: number;
  optionType: { id: string; code: string; nameI18n: unknown };
}

interface ProductOptionRow {
  optionTypeId: string;
  position: number;
  values: { optionValueId: string; position: number }[];
}

/**
 * One picker per variant axis (plan/26 section 4): axes in `product_option.position`
 * order, values in `product_option_value.position` (then global value position).
 * Only values some active variant actually uses — a value no variant has can't be bought.
 */
export function buildProductOptions(
  productOptions: ProductOptionRow[],
  usedValues: OptionValueRow[],
  resolveUrl: (key: string) => string,
): StorefrontProductOption[] {
  const axisPos = new Map(productOptions.map((po) => [po.optionTypeId, po.position]));
  const valuePos = new Map(
    productOptions.flatMap((po) => po.values.map((v) => [v.optionValueId, v.position] as const)),
  );

  const byType = new Map<
    string,
    { type: OptionValueRow['optionType']; values: Map<string, OptionValueRow> }
  >();
  for (const v of usedValues) {
    const entry = byType.get(v.optionTypeId) ?? { type: v.optionType, values: new Map() };
    entry.values.set(v.id, v);
    byType.set(v.optionTypeId, entry);
  }

  const last = Number.MAX_SAFE_INTEGER;
  return [...byType.values()]
    .sort(
      (a, b) =>
        (axisPos.get(a.type.id) ?? last) - (axisPos.get(b.type.id) ?? last) ||
        a.type.code.localeCompare(b.type.code),
    )
    .map(({ type, values }) => ({
      optionTypeId: type.id,
      code: type.code,
      nameI18n: (type.nameI18n as LocalizedText | null) ?? { en: type.code },
      values: [...values.values()]
        .sort(
          (a, b) =>
            (valuePos.get(a.id) ?? last) - (valuePos.get(b.id) ?? last) ||
            a.position - b.position ||
            a.code.localeCompare(b.code),
        )
        .map((v) => ({
          id: v.id,
          code: v.code,
          nameI18n: (v.labelI18n as LocalizedText | null) ?? { en: v.code },
          hexColor: v.swatchHex,
          swatchImageUrl: v.swatchImageKey ? resolveUrl(v.swatchImageKey) : null,
        })),
    }));
}

/** First variant whose buy-box offer is in stock; else the first in-stock; else the first. */
export function pickDefaultVariantId(variants: StorefrontVariant[]): string | null {
  const winnerInStock = variants.find((v) =>
    v.offers.some((o) => o.id === v.buyBoxOfferId && o.inStock),
  );
  return (winnerInStock ?? variants.find((v) => v.inStock) ?? variants[0])?.id ?? null;
}

/**
 * Description JSON → validated TipTap docs per locale. Legacy plain strings are
 * converted; a locale whose value fails validation is dropped rather than sent
 * to the browser unchecked.
 */
export function parseDescription(raw: unknown): StorefrontProductDetail['descriptionI18n'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: NonNullable<StorefrontProductDetail['descriptionI18n']> = {};
  for (const [locale, value] of Object.entries(raw)) {
    const parsed = productDescriptionValueSchema.safeParse(value);
    if (parsed.success) out[locale] = parsed.data;
  }
  return Object.keys(out).length > 0 ? out : null;
}
