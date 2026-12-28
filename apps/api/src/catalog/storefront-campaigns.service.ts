import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  activeSalePriceMinor,
  buildTileSrcSet,
  mediaVariantsSchema,
  CAMPAIGN_PAGE_SIZE,
  effectivePriceMinor,
  listedPriceMinor,
  localizedTextSchema,
  type LocalizedText,
  type PublicCampaignCategoryFilter,
  type PublicCampaignDetail,
  type PublicCampaignProduct,
  type PublicCampaignProductsQuery,
  type PublicCampaignProductsResponse,
  type PublicCampaignSummary,
} from '@shopnetic/contracts';
import { loadListedCampaignPrices, type PlatformCampaign } from '@shopnetic/db';
import { AppError } from '../common/app-error.js';
import { publicMediaUrl } from '../common/media-url.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadProductDepartments } from './product-department.js';

function textOf(value: unknown, fallbackSlug: string): LocalizedText {
  const parsed = localizedTextSchema.safeParse(value);
  return parsed.success ? parsed.data : { en: fallbackSlug };
}

function isDescendantPath(childPath: string | null, ancestorPath: string | null): boolean {
  if (!childPath || !ancestorPath) return false;
  return childPath === ancestorPath || childPath.startsWith(`${ancestorPath}.`);
}

export function resolvePublicCampaignStatus(
  row: Pick<PlatformCampaign, 'status' | 'endsAt'>,
  now: Date,
): 'scheduled' | 'live' | 'ended' | null {
  if (row.status === 'draft' || row.status === 'open' || row.status === 'cancelled') {
    return null;
  }
  if (row.status === 'ended' || now.getTime() >= row.endsAt.getTime()) {
    return 'ended';
  }
  if (row.status === 'live') return 'live';
  return 'scheduled';
}

@Injectable()
export class StorefrontCampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(API_ENV) private readonly env?: ApiEnv,
  ) {}

  private bannerUrl(key: string | null): string | null {
    if (!key) return null;
    const base = this.env?.STORAGE_PUBLIC_BASE_URL ?? 'http://localhost:4000/uploads';
    return publicMediaUrl(base, key);
  }

  private toSummary(row: PlatformCampaign, status: 'scheduled' | 'live'): PublicCampaignSummary {
    return {
      id: row.id,
      slug: row.slug,
      type: row.type,
      status,
      name: textOf(row.name, row.slug),
      description: row.description === null ? null : textOf(row.description, ''),
      bannerUrl: this.bannerUrl(row.bannerKey),
      bannerMobileUrl: this.bannerUrl(row.bannerMobileKey),
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private resolvePublicStatus(
    row: PlatformCampaign,
    now: Date,
  ): 'scheduled' | 'live' | 'ended' | null {
    return resolvePublicCampaignStatus(row, now);
  }

  async listPublicCampaigns(now = new Date()): Promise<PublicCampaignSummary[]> {
    const rows = await this.prisma.platformCampaign.findMany({
      where: {
        status: { in: ['scheduled', 'live'] },
        endsAt: { gt: now },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => this.toSummary(row, row.status === 'live' ? 'live' : 'scheduled'));
  }

  async getPublicCampaignBySlug(slug: string, now = new Date()): Promise<PublicCampaignDetail> {
    const row = await this.prisma.platformCampaign.findUnique({ where: { slug } });
    const status = row ? this.resolvePublicStatus(row, now) : null;
    if (!row || !status) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Campaign not found' });
    }
    const runningCampaigns =
      status === 'ended'
        ? (await this.listPublicCampaigns(now)).filter((c) => c.status === 'live')
        : [];
    return {
      id: row.id,
      slug: row.slug,
      type: row.type,
      status,
      name: textOf(row.name, row.slug),
      description: row.description === null ? null : textOf(row.description, ''),
      bannerUrl: this.bannerUrl(row.bannerKey),
      bannerMobileUrl: this.bannerUrl(row.bannerMobileKey),
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      runningCampaigns,
    };
  }

  async getPublicCampaignProducts(
    slug: string,
    query: PublicCampaignProductsQuery,
    now = new Date(),
  ): Promise<PublicCampaignProductsResponse> {
    const row = await this.prisma.platformCampaign.findUnique({ where: { slug } });
    const status = row ? this.resolvePublicStatus(row, now) : null;
    if (!row || !status) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Campaign not found' });
    }
    if (status !== 'live') {
      return { products: [], categories: [], page: 1, totalPages: 0, totalCount: 0 };
    }

    const candidates = await this.prisma.campaignEntry.findMany({
      where: {
        campaignId: row.id,
        endsAt: { gt: now },
        liveFrom: { not: null },
        OR: [{ status: 'approved', liveTo: null }, { status: 'sold_out' }],
        offer: {
          status: 'active',
          deletedAt: null,
        },
      },
      select: {
        offerId: true,
        offer: {
          select: {
            id: true,
            variantId: true,
            sellerId: true,
            currency: true,
            priceMinor: true,
            salePriceMinor: true,
            saleStartsAt: true,
            saleEndsAt: true,
            stocks: { select: { onHand: true, reserved: true, backorder: true } },
          },
        },
      },
    });

    if (candidates.length === 0) {
      return { products: [], categories: [], page: 1, totalPages: 0, totalCount: 0 };
    }

    const variantIds = [...new Set(candidates.map((c) => c.offer.variantId))];
    const sellerIds = [...new Set(candidates.map((c) => c.offer.sellerId))];

    const [variants, sellers, listedPrices] = await Promise.all([
      this.prisma.variant.findMany({
        where: {
          id: { in: variantIds },
          status: 'active',
          deletedAt: null,
          product: { status: 'active', deletedAt: null },
        },
        select: {
          id: true,
          product: {
            select: {
              id: true,
              slug: true,
              titleI18n: true,
              ratingAvg: true,
              ratingCount: true,
              brand: { select: { name: true, slug: true } },
              category: { select: { id: true, slug: true, nameI18n: true } },
            },
          },
        },
      }),
      this.prisma.seller.findMany({
        where: {
          id: { in: sellerIds },
          status: 'approved',
          deletedAt: null,
          shop: { is: { deletedAt: null } },
        },
        select: { id: true },
      }),
      loadListedCampaignPrices(
        this.prisma,
        { offerIds: candidates.map((c) => c.offerId) },
        { now },
      ),
    ]);

    const variantById = new Map(variants.map((v) => [v.id, v]));
    const approvedSellers = new Set(sellers.map((s) => s.id));

    interface MatchedProduct {
      productId: string;
      slug: string;
      variantId: string;
      titleI18n: LocalizedText;
      brandName: string | null;
      brandSlug: string | null;
      categoryId: string;
      categorySlug: string;
      categoryNameI18n: LocalizedText;
      priceMinor: bigint;
      listPriceMinor: bigint | null;
      currency: string;
      inStock: boolean;
      canBuy: boolean;
      discountBps: bigint;
      discountAmountMinor: bigint;
      ratingAvg: number;
      ratingCount: number;
      campaignName: string;
      campaignSlug: string;
      campaignType: 'event' | 'flash';
      campaignEndsAt: string;
      campaignSoldOut: boolean;
      dealClaimedPct: number | null;
    }

    const byProduct = new Map<string, MatchedProduct>();

    for (const c of candidates) {
      if (!approvedSellers.has(c.offer.sellerId)) continue;
      const variant = variantById.get(c.offer.variantId);
      if (!variant) continue;
      const listed = listedPrices.get(c.offerId);
      if (!listed) continue;

      const available = c.offer.stocks.reduce(
        (sum, s) => sum + Math.max(0, s.onHand - s.reserved),
        0,
      );
      const inStock = available > 0 || c.offer.stocks.some((s) => s.backorder);
      const canBuy = !listed.soldOut && inStock;

      const ownPriceMinor = effectivePriceMinor(c.offer, now);
      const shownPriceMinor = listedPriceMinor(c.offer, listed, now);
      const activeSale = activeSalePriceMinor(c.offer, now);
      const listPriceMinor = !listed.soldOut
        ? ownPriceMinor
        : activeSale !== null
          ? c.offer.priceMinor
          : null;

      const discountAmountMinor =
        ownPriceMinor > listed.priceMinor ? ownPriceMinor - listed.priceMinor : 0n;
      const discountBps = ownPriceMinor > 0n ? (discountAmountMinor * 10_000n) / ownPriceMinor : 0n;

      const product = variant.product;
      const item: MatchedProduct = {
        productId: product.id,
        slug: product.slug,
        variantId: variant.id,
        titleI18n: textOf(product.titleI18n, product.slug),
        brandName: product.brand?.name ?? null,
        brandSlug: product.brand?.slug ?? null,
        categoryId: product.category.id,
        categorySlug: product.category.slug,
        categoryNameI18n: textOf(product.category.nameI18n, product.category.slug),
        priceMinor: shownPriceMinor,
        listPriceMinor,
        currency: c.offer.currency,
        inStock,
        canBuy,
        discountBps,
        discountAmountMinor,
        ratingAvg: Number(product.ratingAvg ?? 0),
        ratingCount: product.ratingCount ?? 0,
        campaignName: listed.campaignName,
        campaignSlug: listed.campaignSlug,
        campaignType: listed.campaignType,
        campaignEndsAt: listed.endsAt.toISOString(),
        campaignSoldOut: listed.soldOut,
        dealClaimedPct: listed.dealClaimedPct,
      };

      const existing = byProduct.get(product.id);
      if (!existing) {
        byProduct.set(product.id, item);
        continue;
      }

      const replace =
        (item.canBuy && !existing.canBuy) ||
        (item.canBuy === existing.canBuy &&
          (item.priceMinor < existing.priceMinor ||
            (item.priceMinor === existing.priceMinor &&
              item.variantId.localeCompare(existing.variantId) < 0)));
      if (replace) {
        byProduct.set(product.id, item);
      }
    }

    const allProducts = [...byProduct.values()];
    if (allProducts.length === 0) {
      return { products: [], categories: [], page: 1, totalPages: 0, totalCount: 0 };
    }

    // Build category filter list from categories that have products here.
    const catMap = new Map<string, PublicCampaignCategoryFilter>();
    for (const p of allProducts) {
      const existing = catMap.get(p.categoryId);
      if (existing) {
        existing.count += 1;
      } else {
        catMap.set(p.categoryId, {
          id: p.categoryId,
          slug: p.categorySlug,
          nameI18n: p.categoryNameI18n,
          count: 1,
        });
      }
    }
    const categories = [...catMap.values()].sort((a, b) =>
      (a.nameI18n.en ?? a.slug).localeCompare(b.nameI18n.en ?? b.slug),
    );

    // Category filter: includes children via ltree path; unknown category falls back to all.
    let filtered = allProducts;
    if (query.category) {
      const catIds = [...catMap.keys()];
      const pathRows = await this.prisma.$queryRaw<
        { id: string; slug: string; path: string | null }[]
      >`
        SELECT "id", "slug", "path"::text AS "path"
        FROM "catalog"."category"
        WHERE "deleted_at" IS NULL AND ("id" = ANY(${catIds}::uuid[]) OR "slug" = ${query.category})
      `;
      const target = pathRows.find((r) => r.slug === query.category);
      if (target?.path) {
        const pathById = new Map(pathRows.map((r) => [r.id, r.path]));
        const matching = allProducts.filter((p) =>
          isDescendantPath(pathById.get(p.categoryId) ?? null, target.path),
        );
        if (matching.length > 0) {
          filtered = matching;
        }
      }
    }

    // Sort: can be bought first, then chosen sort, ties by productId.
    filtered.sort((a, b) => {
      if (a.canBuy !== b.canBuy) return a.canBuy ? -1 : 1;
      if (query.sort === 'price_asc') {
        if (a.priceMinor !== b.priceMinor) return a.priceMinor < b.priceMinor ? -1 : 1;
      } else if (query.sort === 'price_desc') {
        if (a.priceMinor !== b.priceMinor) return a.priceMinor > b.priceMinor ? -1 : 1;
      } else {
        if (a.discountBps !== b.discountBps) return a.discountBps > b.discountBps ? -1 : 1;
        if (a.discountAmountMinor !== b.discountAmountMinor) {
          return a.discountAmountMinor > b.discountAmountMinor ? -1 : 1;
        }
      }
      return a.productId.localeCompare(b.productId);
    });

    const totalCount = filtered.length;
    const totalPages = Math.ceil(totalCount / CAMPAIGN_PAGE_SIZE);
    const page = query.page <= totalPages ? query.page : 1;
    const slice = filtered.slice((page - 1) * CAMPAIGN_PAGE_SIZE, page * CAMPAIGN_PAGE_SIZE);

    const mediaRows = await this.prisma.mediaAsset.findMany({
      where: {
        ownerType: 'product',
        ownerId: { in: slice.map((p) => p.productId) },
        kind: 'image',
        status: 'active',
      },
      include: { tags: { select: { optionValueId: true } } },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    const imageByProduct = new Map<
      string,
      { url: string; srcSet: string | null; isCutout: boolean | null }
    >();
    const hasUntagged = new Set<string>();
    for (const m of mediaRows) {
      if (hasUntagged.has(m.ownerId)) continue;
      const url = this.bannerUrl(m.fileKey);
      if (!url) continue;
      const image = {
        url,
        srcSet: buildTileSrcSet(
          mediaVariantsSchema.safeParse(m.variants).data,
          this.env?.STORAGE_PUBLIC_BASE_URL,
        ),
        isCutout: m.isCutout,
      };
      if (m.tags.length === 0) {
        imageByProduct.set(m.ownerId, image);
        hasUntagged.add(m.ownerId);
      } else if (!imageByProduct.has(m.ownerId)) {
        imageByProduct.set(m.ownerId, image);
      }
    }

    const departments = await loadProductDepartments(
      this.prisma,
      slice.map((p) => p.productId),
    );

    const products: PublicCampaignProduct[] = slice.map((p) => ({
      productId: p.productId,
      slug: p.slug,
      variantId: p.variantId,
      titleI18n: p.titleI18n,
      brandName: p.brandName,
      brandSlug: p.brandSlug,
      primaryImageUrl: imageByProduct.get(p.productId)?.url ?? null,
      primaryImageSrcSet: imageByProduct.get(p.productId)?.srcSet ?? null,
      primaryImageIsCutout: imageByProduct.get(p.productId)?.isCutout ?? null,
      department: departments.get(p.productId) ?? null,
      priceMinor: Number(p.priceMinor),
      listPriceMinor: p.listPriceMinor !== null ? Number(p.listPriceMinor) : null,
      currency: p.currency,
      inStock: p.inStock,
      ratingAvg: p.ratingAvg,
      ratingCount: p.ratingCount,
      campaignName: p.campaignName,
      campaignSlug: p.campaignSlug,
      campaignType: p.campaignType,
      campaignEndsAt: p.campaignEndsAt,
      campaignSoldOut: p.campaignSoldOut,
      dealClaimedPct: p.dealClaimedPct,
    }));

    return { products, categories, page, totalPages, totalCount };
  }
}
