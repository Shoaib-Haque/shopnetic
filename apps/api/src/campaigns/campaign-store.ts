import type {
  CampaignEntryRule,
  CampaignNoticeChange,
  CampaignSellerNoticePayload,
} from '@shopnetic/contracts';
import { localizedTextSchema, type LocalizedText } from '@shopnetic/contracts';
import { Prisma, type CampaignEntryStatus, type PlatformCampaign } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { AppError } from '../common/app-error.js';
import { writeSellerOutbox } from '../seller/seller-outbox.js';

type Tx = Prisma.TransactionClient;

/** Statuses that take the offer for the campaign's dates (the exclusion constraint of CM0). */
export const HOLDING_STATUSES: CampaignEntryStatus[] = ['pending', 'approved', 'sold_out'];

export const campaignNotFound = (): AppError =>
  new AppError('NOT_FOUND', 404, { detail: 'Campaign not found' });

/**
 * Reads a campaign under a lock: `SHARE` while its entries change, `UPDATE` while the campaign
 * itself changes. So a cancel or a status move never runs in the middle of an application.
 */
export async function lockCampaign(
  tx: Tx,
  id: string,
  mode: 'SHARE' | 'UPDATE',
): Promise<PlatformCampaign> {
  await tx.$queryRaw`
    SELECT "id" FROM "promotion"."platform_campaign" WHERE "id" = ${id}::uuid
    FOR ${mode === 'SHARE' ? Prisma.sql`SHARE` : Prisma.sql`UPDATE`}
  `;
  const row = await tx.platformCampaign.findUnique({ where: { id } });
  if (!row) throw campaignNotFound();
  return row;
}

export function textOf(value: Prisma.JsonValue): LocalizedText {
  return localizedTextSchema.parse(value);
}

/** The categories that still exist, in the order of the ids. */
export function categoriesOf(
  ids: readonly string[],
  names: ReadonlyMap<string, LocalizedText>,
): { id: string; name: LocalizedText }[] {
  return ids.flatMap((id) => {
    const name = names.get(id);
    return name ? [{ id, name }] : [];
  });
}

/** One `campaign.seller_notice` per shop, so the seller gets one bell row per change. */
export async function noticeSellers(
  tx: Tx,
  campaign: PlatformCampaign,
  change: CampaignNoticeChange,
  sellerIds: readonly string[],
  reason?: string,
): Promise<void> {
  const counts = new Map<string, number>();
  for (const id of sellerIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  const sellers = await tx.seller.findMany({
    where: { id: { in: [...counts.keys()] } },
    select: { id: true, accountId: true },
  });
  for (const seller of sellers) {
    const payload: CampaignSellerNoticePayload = {
      accountId: seller.accountId,
      campaignId: campaign.id,
      campaignName: textOf(campaign.name).en ?? campaign.slug,
      change,
      count: counts.get(seller.id) ?? 1,
      ...(reason ? { reason } : {}),
    };
    await writeSellerOutbox(
      tx,
      'campaign',
      DomainEvent.CAMPAIGN_SELLER_NOTICE,
      campaign.id,
      payload,
    );
  }
}

/**
 * Tells the shops whose offers just sold out at the deal price (CM-T12). At most once a day (UTC) per
 * offer: a cancelled order can put it back and let it sell out again.
 */
export async function noticeSoldOut(tx: Tx, entryIds: readonly string[], now: Date): Promise<void> {
  if (entryIds.length === 0) return;
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const entries = await tx.campaignEntry.findMany({
    where: {
      id: { in: [...entryIds] },
      OR: [{ soldOutNoticeAt: null }, { soldOutNoticeAt: { lt: today } }],
    },
    select: { id: true, sellerId: true, campaign: true },
  });
  if (entries.length === 0) return;
  await tx.campaignEntry.updateMany({
    where: { id: { in: entries.map((e) => e.id) } },
    data: { soldOutNoticeAt: now },
  });
  const campaigns = new Map(entries.map((e) => [e.campaign.id, e.campaign]));
  for (const [id, campaign] of campaigns) {
    const sellerIds = entries.filter((e) => e.campaign.id === id).map((e) => e.sellerId);
    await noticeSellers(tx, campaign, 'sold_out', sellerIds);
  }
}

export interface OfferFacts {
  id: string;
  sellerId: string;
  accountApproved: boolean;
  available: boolean;
  inScope: boolean;
  productTitle: string;
  variantLabel: string;
  sku: string | null;
  shopName: string;
  priceMinor: bigint;
  salePriceMinor: bigint | null;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
  availableQty: number;
  /** Status of this offer's entry in the campaign, if any. */
  entryStatus: CampaignEntryStatus | null;
  /** Taken by another campaign whose dates overlap. */
  otherCampaign: boolean;
}

/**
 * Offers with everything the campaign rules need. `where` narrows on `o` (offer), `v` (variant),
 * `p` (product) and `sh` (shop).
 */
export async function loadOfferFacts(
  db: Pick<Tx, '$queryRaw'>,
  campaign: PlatformCampaign,
  where: Prisma.Sql,
  page: Prisma.Sql = Prisma.empty,
): Promise<OfferFacts[]> {
  return db.$queryRaw<OfferFacts[]>`
    SELECT
      o."id",
      o."seller_id" AS "sellerId",
      (s."status" = 'approved' AND s."deleted_at" IS NULL) AS "accountApproved",
      (o."status" = 'active' AND o."deleted_at" IS NULL AND o."currency" = 'USD'
        AND v."status" = 'active' AND v."deleted_at" IS NULL
        AND p."status" = 'active' AND p."deleted_at" IS NULL) AS "available",
      (cardinality(${campaign.categoryIds}::uuid[]) = 0 OR EXISTS (
        SELECT 1 FROM "catalog"."category" own
        JOIN "catalog"."category" scope ON own."path" <@ scope."path"
        WHERE own."id" = p."category_id" AND scope."id" = ANY(${campaign.categoryIds}::uuid[])
      )) AS "inScope",
      COALESCE(p."title_i18n"->>'en', p."slug") AS "productTitle",
      COALESCE((
        SELECT string_agg(ov."label_i18n"->>'en', ' / ' ORDER BY vov."option_type_id")
        FROM "catalog"."variant_option_value" vov
        JOIN "catalog"."option_value" ov ON ov."id" = vov."option_value_id"
        WHERE vov."variant_id" = v."id"
      ), '') AS "variantLabel",
      v."sku_code" AS "sku",
      COALESCE(sh."display_name", s."legal_name") AS "shopName",
      o."price_minor" AS "priceMinor",
      o."sale_price_minor" AS "salePriceMinor",
      o."sale_starts_at" AS "saleStartsAt",
      o."sale_ends_at" AS "saleEndsAt",
      COALESCE((
        SELECT SUM(GREATEST(0, st."on_hand" - st."reserved" - st."safety_stock"))::int
        FROM "inventory"."stock" st WHERE st."offer_id" = o."id"
      ), 0) AS "availableQty",
      (
        SELECT e."status"::text FROM "promotion"."campaign_entry" e
        WHERE e."offer_id" = o."id" AND e."campaign_id" = ${campaign.id}::uuid
      ) AS "entryStatus",
      EXISTS (
        SELECT 1 FROM "promotion"."campaign_entry" e
        WHERE e."offer_id" = o."id" AND e."campaign_id" <> ${campaign.id}::uuid
          AND e."status" IN ('pending', 'approved', 'sold_out')
          AND tstzrange(e."starts_at", e."ends_at")
              && tstzrange(${campaign.startsAt}, ${campaign.endsAt})
      ) AS "otherCampaign"
    FROM "inventory"."offer" o
    JOIN "catalog"."variant" v ON v."id" = o."variant_id"
    JOIN "catalog"."product" p ON p."id" = v."product_id"
    JOIN "seller"."seller" s ON s."id" = o."seller_id"
    LEFT JOIN "seller"."shop" sh ON sh."seller_id" = o."seller_id"
    WHERE ${where}
    ${page}
  `;
}

/** Every word must be in the product title, the SKU or the shop name. */
export function searchWords(q: string | undefined): Prisma.Sql {
  const words = (q ?? '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return Prisma.sql`TRUE`;
  return Prisma.join(
    words.map((word) => {
      const like = `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      return Prisma.sql`(
        p."title_i18n"->>'en' ILIKE ${like} OR v."sku_code" ILIKE ${like}
        OR sh."display_name" ILIKE ${like}
      )`;
    }),
    ' AND ',
  );
}

/** The rule this offer breaks for this campaign, whatever price is asked. */
export function offerRule(f: OfferFacts | undefined): CampaignEntryRule | null {
  if (!f || !f.available || !f.accountApproved) return 'offer_not_available';
  if (!f.inScope) return 'out_of_scope';
  if (f.otherCampaign) return 'other_campaign';
  return null;
}
