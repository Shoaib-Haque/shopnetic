import { Inject, Injectable } from '@nestjs/common';
import {
  SLOT_AISLE_PRODUCTS_MAX,
  SLOT_RAIL_PRODUCTS_MAX,
  aisleColorTokenSchema,
  normalizeInternalSlotUrl,
  normalizeSlotKeyword,
  type LocalizedText,
  type PublicCategoryBanner,
  type PublicFeaturedSlotResponse,
  type PublicFeaturedSlotsQuery,
  type PublicHomeSlotsResponse,
  type PublicSlotAisle,
  type PublicSlotHeroSlide,
  type PublicSlotRail,
  type SearchDocument,
} from '@shopnetic/contracts';
import type { Prisma, SlotItem } from '@shopnetic/db';
import { createLogger } from '@shopnetic/observability';
import { publicMediaUrl } from '../common/media-url.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SearchService } from '../search/search.service.js';
import {
  CATEGORY_VISIBLE_SQL,
  asLocalizedText,
  evaluateSlotVisibility,
  loadSlotVisibilityContext,
  slotImageKeys,
  slotTargetName,
  type SlotVisibilityContext,
} from '../campaigns/slots-visibility.js';
import { StorefrontCampaignsService } from './storefront-campaigns.service.js';

const log = createLogger({ service: 'storefront-slots' });
const RAIL_SIZE = SLOT_RAIL_PRODUCTS_MAX;

interface CategoryNode {
  id: string;
  slug: string;
}

/** The last part of a `/c/…` link: the category it opens. */
function linkedCategorySlug(href: string): string | null {
  const path = href.split(/[?#]/)[0] ?? '';
  return path.startsWith('/c/') ? (path.split('/').filter(Boolean).at(-1) ?? null) : null;
}

/**
 * plan/49 section 4.2d (CM-T44, CM-T46 – CM-T49): public storefront slots.
 * Never returns hidden items or `createdBy`. Fails open on search errors for hero/banner.
 */
@Injectable()
export class StorefrontSlotsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly searchService: SearchService,
    private readonly storefrontCampaigns: StorefrontCampaignsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** Items of these slots that are on now and can be shown (CM-T44). */
  private async visibleItems(
    where: Prisma.SlotItemWhereInput,
    now: Date,
  ): Promise<{ rows: SlotItem[]; ctx: SlotVisibilityContext }> {
    const rows = await this.prisma.slotItem.findMany({
      where: { ...where, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      orderBy: [{ position: 'asc' }, { startsAt: 'asc' }, { id: 'asc' }],
    });
    const ctx = await loadSlotVisibilityContext(this.prisma, rows, now);
    return { rows: rows.filter((r) => evaluateSlotVisibility(r, ctx, now).visible), ctx };
  }

  private static titleOf(row: SlotItem, ctx: SlotVisibilityContext): LocalizedText {
    return row.title === null
      ? (slotTargetName(row, ctx) ?? { en: '' })
      : asLocalizedText(row.title, '');
  }

  /** Where the item leads, without the language; `null` for hand-picked products. */
  private static hrefOf(row: SlotItem, ctx: SlotVisibilityContext): string | null {
    if (row.targetKind === 'url') return row.targetUrl && normalizeInternalSlotUrl(row.targetUrl);
    const campaign = ctx.campaigns.get(row.targetCampaignId ?? '');
    if (campaign) return `/campaigns/${campaign.slug}`;
    const category = ctx.categories.get(row.targetCategoryId ?? '');
    return category ? `/c/${category.slugPath}` : null;
  }

  private banner(row: SlotItem, ctx: SlotVisibilityContext): PublicSlotHeroSlide | null {
    const keys = slotImageKeys(row, ctx);
    const href = StorefrontSlotsService.hrefOf(row, ctx);
    if (!keys.desktop || !href || row.targetKind === 'products') return null;
    const url = (key: string): string => publicMediaUrl(this.env.STORAGE_PUBLIC_BASE_URL, key);
    const campaign = ctx.campaigns.get(row.targetCampaignId ?? '');
    const color = aisleColorTokenSchema.safeParse(row.colorToken).data;
    return {
      id: row.id,
      title: StorefrontSlotsService.titleOf(row, ctx),
      targetKind: row.targetKind,
      href,
      imageUrl: url(keys.desktop),
      imageMobileUrl: keys.mobile ? url(keys.mobile) : null,
      campaign: campaign
        ? {
            slug: campaign.slug,
            type: campaign.type,
            startsAt: campaign.startsAt.toISOString(),
            endsAt: campaign.endsAt.toISOString(),
          }
        : null,
      panel:
        color && row.panelImageKey
          ? {
              colorToken: color,
              imageUrl: url(row.panelImageKey),
              isPhoto: row.panelImageIsCutout !== true,
            }
          : null,
    };
  }

  /** Cards from the search index, back in the given order; only products that can be shown. */
  private async cards(productIds: readonly string[]): Promise<SearchDocument[]> {
    const hits = await this.searchService.findInStockByProductIds(productIds);
    const byId = new Map(hits.map((h) => [h.productId, h]));
    return productIds.flatMap((id) => byId.get(id) ?? []);
  }

  private async bestSellers(categorySlug: string, limit: number): Promise<SearchDocument[]> {
    const res = await this.searchService.search({
      categoryPath: categorySlug,
      sortBy: 'best_selling',
      inStockOnly: true,
      limit,
      page: 1,
    });
    return res.hits;
  }

  /** plan/54 SR-T11: the chosen products first, then the department's best sellers. */
  private async aisles(rows: SlotItem[], ctx: SlotVisibilityContext): Promise<PublicSlotAisle[]> {
    if (rows.length === 0) return [];
    const departments = await this.prisma.category.findMany({
      where: { id: { in: rows.flatMap((r) => r.categoryId ?? []) } },
      select: { id: true, slug: true, nameI18n: true, colorToken: true },
    });
    const aisles = await Promise.all(
      rows.map(async (row): Promise<PublicSlotAisle[]> => {
        const department = departments.find((d) => d.id === row.categoryId);
        if (!department) return [];
        try {
          const chosen = await this.cards(
            row.targetProductIds.filter((id) => ctx.showableProductIds.has(id)),
          );
          const missing = SLOT_AISLE_PRODUCTS_MAX - chosen.length;
          const ids = new Set(chosen.map((p) => p.productId));
          const backup =
            missing > 0 ? await this.bestSellers(department.slug, SLOT_AISLE_PRODUCTS_MAX) : [];
          const products = [
            ...chosen,
            ...backup.filter((p) => !ids.has(p.productId)).slice(0, missing),
          ];
          if (products.length === 0) return [];
          return [
            {
              id: row.id,
              title: asLocalizedText(row.title, department.slug),
              department: {
                slug: department.slug,
                name: asLocalizedText(department.nameI18n, department.slug),
                colorToken: aisleColorTokenSchema.safeParse(department.colorToken).data ?? null,
              },
              href: `/c/${department.slug}`,
              products,
            },
          ];
        } catch (err: unknown) {
          log.warn({ err, slotItemId: row.id }, 'home panel left out');
          return [];
        }
      }),
    );
    return aisles.flat();
  }

  private async railProducts(
    row: SlotItem,
    ctx: SlotVisibilityContext,
    now: Date,
  ): Promise<SearchDocument[]> {
    const campaign = ctx.campaigns.get(row.targetCampaignId ?? '');
    const category = ctx.categories.get(row.targetCategoryId ?? '');
    if (campaign) {
      const page = await this.storefrontCampaigns.getPublicCampaignProducts(
        campaign.slug,
        { category: '', page: 1, sort: 'discount_desc' },
        now,
      );
      return this.cards(page.products.slice(0, RAIL_SIZE).map((p) => p.productId));
    }
    if (category) {
      // By path, not by id: products sit in the sub-categories of a department.
      return this.bestSellers(category.slug, RAIL_SIZE);
    }
    return this.cards(row.targetProductIds.filter((id) => ctx.showableProductIds.has(id)));
  }

  async getHomeSlots(now = new Date()): Promise<PublicHomeSlotsResponse> {
    const { rows, ctx } = await this.visibleItems(
      { slot: { in: ['home_hero', 'home_aisle', 'home_rail'] } },
      now,
    );
    const hero = rows
      .filter((r) => r.slot === 'home_hero')
      .flatMap((r) => this.banner(r, ctx) ?? []);
    const aisles = this.aisles(
      rows.filter((r) => r.slot === 'home_aisle'),
      ctx,
    );
    const rails = await Promise.all(
      rows
        .filter((r) => r.slot === 'home_rail')
        .map(async (row): Promise<PublicSlotRail[]> => {
          if (row.targetKind === 'url') return [];
          const products = await this.railProducts(row, ctx, now).catch((err: unknown) => {
            // CM-T49: without search the rail is left out; the hero still answers.
            log.warn({ err, slotItemId: row.id }, 'curated rail left out');
            return [];
          });
          if (products.length === 0) return [];
          return [
            {
              id: row.id,
              title: StorefrontSlotsService.titleOf(row, ctx),
              targetKind: row.targetKind,
              href: StorefrontSlotsService.hrefOf(row, ctx),
              products,
            },
          ];
        }),
    );
    return { hero, aisles: await aisles, rails: rails.flat() };
  }

  /** The category itself, then its parent, and so on; empty when it is not on the storefront. */
  private async categoryChain(slug: string): Promise<CategoryNode[]> {
    return this.prisma.$queryRaw<CategoryNode[]>`
      SELECT up."id", up."slug"
      FROM "catalog"."category" c
      JOIN "catalog"."category" up ON up."path" @> c."path"
      WHERE c."slug" = ${slug} AND c."deleted_at" IS NULL AND ${CATEGORY_VISIBLE_SQL}
      ORDER BY nlevel(up."path") DESC
    `;
  }

  /** CM-T47: the category's own banner, else the nearest parent's. */
  async getCategoryBanner(slug: string, now = new Date()): Promise<PublicCategoryBanner | null> {
    const chain = await this.categoryChain(slug);
    const current = chain[0];
    if (!current) return null;
    const { rows, ctx } = await this.visibleItems(
      { slot: 'category_banner', categoryId: { in: chain.map((c) => c.id) } },
      now,
    );
    for (const node of chain) {
      const row = rows.find((r) => r.categoryId === node.id);
      const banner = row && this.banner(row, ctx);
      if (!banner) continue;
      const { campaign: _campaign, panel: _panel, ...rest } = banner;
      return { ...rest, isSelfTarget: linkedCategorySlug(banner.href) === current.slug };
    }
    return null;
  }

  /** CM-T48: the one "Featured" row for this search text and category, or `null`. */
  async getFeatured(
    query: PublicFeaturedSlotsQuery,
    now = new Date(),
  ): Promise<PublicFeaturedSlotResponse> {
    const q = normalizeSlotKeyword(query.q ?? '');
    const chain = query.category ? await this.categoryChain(query.category) : [];
    if (!q && chain.length === 0) return null;

    const { rows, ctx } = await this.visibleItems(
      {
        slot: 'search_featured',
        ...(q ? { keywords: { has: q } } : { keywords: { isEmpty: true } }),
      },
      now,
    );
    // Nearest category first; a row without a category fits every search with its keyword.
    const places = [...chain.map((c) => c.id), ...(q ? [null] : [])];
    const winner = places
      .map((id) => rows.find((r) => r.categoryId === id))
      .find((r) => r !== undefined);
    if (!winner) return null;

    const products = await this.cards(
      winner.targetProductIds.filter((id) => ctx.showableProductIds.has(id)),
    ).catch((err: unknown) => {
      log.warn({ err, slotItemId: winner.id }, 'featured row left out');
      return [];
    });
    return products.length === 0
      ? null
      : { title: winner.title === null ? null : asLocalizedText(winner.title, ''), products };
  }
}
