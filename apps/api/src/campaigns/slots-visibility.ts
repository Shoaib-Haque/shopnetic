import { Prisma, type PrismaClient, type SlotItem } from '@shopnetic/db';
import {
  localizedTextSchema,
  type AdminSlotVisibility,
  type LocalizedText,
} from '@shopnetic/contracts';
import { resolvePublicCampaignStatus } from '../catalog/storefront-campaigns.service.js';

const CAMPAIGN_SELECT = {
  id: true,
  slug: true,
  type: true,
  status: true,
  name: true,
  bannerKey: true,
  bannerMobileKey: true,
  startsAt: true,
  endsAt: true,
} satisfies Prisma.PlatformCampaignSelect;

export type SlotVisibilityCampaignInfo = Prisma.PlatformCampaignGetPayload<{
  select: typeof CAMPAIGN_SELECT;
}>;

export interface SlotVisibilityCategoryInfo {
  id: string;
  slug: string;
  /** Slugs from the root, joined with `/`: the one real address of the category page. */
  slugPath: string;
  nameI18n: Prisma.JsonValue;
  visible: boolean;
}

export interface SlotVisibilityContext {
  campaigns: ReadonlyMap<string, SlotVisibilityCampaignInfo>;
  categories: ReadonlyMap<string, SlotVisibilityCategoryInfo>;
  showableProductIds: ReadonlySet<string>;
  /** Rails and home panels: targets (campaign or category ids) with at least one product to show. */
  stockedTargetIds: ReadonlySet<string>;
}

export type SlotVisibilityItemInput = Pick<
  SlotItem,
  | 'slot'
  | 'targetKind'
  | 'targetCampaignId'
  | 'targetCategoryId'
  | 'targetProductIds'
  | 'imageKey'
  | 'categoryId'
  | 'startsAt'
  | 'endsAt'
>;

/**
 * CM-T44: the one rule for whether a slot item shows now, and why not. Used by the storefront and
 * by the admin list.
 */
export function evaluateSlotVisibility(
  item: SlotVisibilityItemInput,
  ctx: SlotVisibilityContext,
  now: Date,
): AdminSlotVisibility {
  const hidden = (reason: NonNullable<AdminSlotVisibility['reason']>): AdminSlotVisibility => ({
    visible: false,
    reason,
  });
  if (item.startsAt > now) return hidden('scheduled');
  if (item.endsAt !== null && item.endsAt <= now) return hidden('ended');
  if (item.categoryId !== null && !ctx.categories.get(item.categoryId)?.visible) {
    return hidden('category_hidden');
  }

  if (item.slot === 'home_aisle') {
    // Best sellers stand in for chosen products that cannot be shown, so only an empty department
    // hides the panel (plan/54 SR-D9).
    if (!ctx.stockedTargetIds.has(item.categoryId ?? '')) return hidden('no_products');
    const totalCount = item.targetProductIds.length;
    if (totalCount === 0) return { visible: true, reason: null };
    const showableCount = item.targetProductIds.filter((id) =>
      ctx.showableProductIds.has(id),
    ).length;
    return { visible: true, reason: null, showableCount, totalCount };
  }

  const isRail = item.slot === 'home_rail';
  if (item.targetKind === 'campaign') {
    const campaign = ctx.campaigns.get(item.targetCampaignId ?? '');
    const status = campaign ? resolvePublicCampaignStatus(campaign, now) : null;
    if (!campaign || !status) return hidden('campaign_not_public');
    if (status === 'ended') return hidden('campaign_ended');
    if (isRail && status !== 'live') return hidden('campaign_not_live');
    if (isRail && !ctx.stockedTargetIds.has(campaign.id)) return hidden('no_products');
    // The campaign's banner was removed after this item was saved without its own image.
    if (!isRail && !item.imageKey && !campaign.bannerKey) return hidden('no_image');
  } else if (item.targetKind === 'category') {
    const category = ctx.categories.get(item.targetCategoryId ?? '');
    if (!category?.visible) return hidden('category_hidden');
    if (isRail && !ctx.stockedTargetIds.has(category.id)) return hidden('no_products');
  } else if (item.targetKind === 'products') {
    const totalCount = item.targetProductIds.length;
    const showableCount = item.targetProductIds.filter((id) =>
      ctx.showableProductIds.has(id),
    ).length;
    return showableCount === 0
      ? { ...hidden('no_products'), showableCount, totalCount }
      : { visible: true, reason: null, showableCount, totalCount };
  }
  return { visible: true, reason: null };
}

export function asLocalizedText(raw: unknown, fallback: string): LocalizedText {
  const parsed = localizedTextSchema.safeParse(raw);
  return parsed.success ? parsed.data : { en: fallback };
}

/** The item's own title, else the name of the campaign or category it points to (CM-T42). */
export function slotTargetName(
  item: Pick<SlotItem, 'targetCampaignId' | 'targetCategoryId'>,
  ctx: Pick<SlotVisibilityContext, 'campaigns' | 'categories'>,
): LocalizedText | null {
  const campaign = ctx.campaigns.get(item.targetCampaignId ?? '');
  if (campaign) return asLocalizedText(campaign.name, campaign.slug);
  const category = ctx.categories.get(item.targetCategoryId ?? '');
  return category ? asLocalizedText(category.nameI18n, category.slug) : null;
}

/** The item's own image, else the campaign's banner; never a phone image from the other set. */
export function slotImageKeys(
  item: Pick<SlotItem, 'targetCampaignId' | 'imageKey' | 'imageMobileKey'>,
  ctx: Pick<SlotVisibilityContext, 'campaigns'>,
): { desktop: string | null; mobile: string | null } {
  if (item.imageKey) return { desktop: item.imageKey, mobile: item.imageMobileKey };
  const campaign = ctx.campaigns.get(item.targetCampaignId ?? '');
  return {
    desktop: campaign?.bannerKey ?? null,
    mobile: item.imageMobileKey ?? campaign?.bannerMobileKey ?? null,
  };
}

/** Active category without an archived or inactive category above it. */
export const CATEGORY_VISIBLE_SQL = Prisma.sql`NOT EXISTS (
  SELECT 1 FROM "catalog"."category" anc
  WHERE anc."path" @> c."path" AND (anc."deleted_at" IS NOT NULL OR NOT anc."is_active")
)`;

/** A product (`p`) a buyer can buy now: same stock rule as the search document. */
const SHOWABLE_OFFER_FROM_SQL = Prisma.sql`
  "catalog"."product" p
  JOIN "catalog"."variant" v
    ON v."product_id" = p."id" AND v."status" = 'active' AND v."deleted_at" IS NULL
  JOIN "inventory"."offer" o
    ON o."variant_id" = v."id" AND o."status" = 'active' AND o."deleted_at" IS NULL
  JOIN "seller"."seller" s
    ON s."id" = o."seller_id" AND s."status" = 'approved' AND s."deleted_at" IS NULL`;
const SHOWABLE_WHERE_SQL = Prisma.sql`
  p."status" = 'active' AND p."deleted_at" IS NULL
  AND EXISTS (
    SELECT 1 FROM "inventory"."stock" st
    WHERE st."offer_id" = o."id" AND (st."on_hand" > st."reserved" OR st."backorder")
  )`;

const unique = (ids: readonly (string | null)[]): string[] => [
  ...new Set(ids.filter((id): id is string => id !== null)),
];

/** Everything `evaluateSlotVisibility` needs for these items. */
export async function loadSlotVisibilityContext(
  prisma: Pick<PrismaClient, '$queryRaw' | 'platformCampaign'>,
  rows: readonly SlotVisibilityItemInput[],
  now: Date,
): Promise<SlotVisibilityContext> {
  const rails = rows.filter((r) => r.slot === 'home_rail');
  const campaignIds = unique(rows.map((r) => r.targetCampaignId));
  const categoryIds = unique(rows.flatMap((r) => [r.categoryId, r.targetCategoryId]));
  const productIds = unique(rows.flatMap((r) => r.targetProductIds));
  const railCampaignIds = unique(rails.map((r) => r.targetCampaignId));
  const railCategoryIds = unique([
    ...rails.map((r) => r.targetCategoryId),
    ...rows.filter((r) => r.slot === 'home_aisle').map((r) => r.categoryId),
  ]);
  const none = Promise.resolve([]);

  const [campaigns, categories, products, stockedCampaigns, stockedCategories] = await Promise.all([
    campaignIds.length === 0
      ? none
      : prisma.platformCampaign.findMany({
          where: { id: { in: campaignIds } },
          select: CAMPAIGN_SELECT,
        }),
    categoryIds.length === 0
      ? none
      : prisma.$queryRaw<SlotVisibilityCategoryInfo[]>`
          SELECT c."id", c."slug", c."name_i18n" AS "nameI18n",
            (SELECT string_agg(up."slug", '/' ORDER BY nlevel(up."path"))
               FROM "catalog"."category" up WHERE up."path" @> c."path") AS "slugPath",
            ${CATEGORY_VISIBLE_SQL} AS "visible"
          FROM "catalog"."category" c
          WHERE c."id" = ANY(${categoryIds}::uuid[])`,
    productIds.length === 0
      ? none
      : prisma.$queryRaw<{ id: string }[]>`
          SELECT DISTINCT p."id" FROM ${SHOWABLE_OFFER_FROM_SQL}
          WHERE p."id" = ANY(${productIds}::uuid[]) AND ${SHOWABLE_WHERE_SQL}`,
    railCampaignIds.length === 0
      ? none
      : prisma.$queryRaw<{ id: string }[]>`
          SELECT DISTINCT e."campaign_id" AS "id" FROM ${SHOWABLE_OFFER_FROM_SQL}
          JOIN "promotion"."campaign_entry" e ON e."offer_id" = o."id"
          JOIN "seller"."shop" sh ON sh."seller_id" = s."id" AND sh."deleted_at" IS NULL
          WHERE e."campaign_id" = ANY(${railCampaignIds}::uuid[])
            AND e."live_from" IS NOT NULL AND e."ends_at" > ${now}
            AND ((e."status" = 'approved' AND e."live_to" IS NULL) OR e."status" = 'sold_out')
            AND ${SHOWABLE_WHERE_SQL}`,
    railCategoryIds.length === 0
      ? none
      : prisma.$queryRaw<{ id: string }[]>`
          SELECT top."id" FROM "catalog"."category" top
          WHERE top."id" = ANY(${railCategoryIds}::uuid[]) AND EXISTS (
            SELECT 1 FROM ${SHOWABLE_OFFER_FROM_SQL}
            JOIN "catalog"."category" c ON c."id" = p."category_id"
            WHERE c."path" <@ top."path" AND ${SHOWABLE_WHERE_SQL}
          )`,
  ]);

  return {
    campaigns: new Map(campaigns.map((c) => [c.id, c])),
    categories: new Map(categories.map((c) => [c.id, c])),
    showableProductIds: new Set(products.map((p) => p.id)),
    stockedTargetIds: new Set([...stockedCampaigns, ...stockedCategories].map((r) => r.id)),
  };
}
