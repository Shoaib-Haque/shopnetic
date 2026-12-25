import { Injectable } from '@nestjs/common';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  effectivePriceMinor,
  evaluateCampaignEntryState,
  maxCampaignPriceMinor,
  type CampaignAcceptBody,
  type CampaignDecideBody,
  type CampaignDecideResult,
  type CampaignEntriesBody,
  type CampaignEntryDetail,
  type CampaignEntryListQuery,
  type CampaignEntryRule,
  type CampaignOfferPage,
  type CampaignOfferQuery,
  type CampaignPage,
  type CampaignReasonBody,
  type CampaignVersionBody,
  type SellerCampaign,
  type SellerCampaignListQuery,
} from '@shopnetic/contracts';
import {
  catchUpOfferPrice,
  lowestRecentPriceMinor,
  Prisma,
  type CampaignEntry,
  type PlatformCampaign,
} from '@shopnetic/db';
import { emitCampaignPriceChanged } from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  HOLDING_STATUSES,
  campaignNotFound,
  loadOfferFacts,
  lockCampaign,
  categoriesOf,
  noticeSellers,
  offerRule,
  searchWords,
  textOf,
  type OfferFacts,
} from './campaign-store.js';
import { CampaignsService } from './campaigns.service.js';
import { ownSellerWhere } from '../seller/acting-seller.js';

type Tx = Prisma.TransactionClient;
type Entry = CampaignEntriesBody['entries'][number];

const closed = (): AppError =>
  new AppError('CAMPAIGN_CLOSED', 409, { detail: 'The campaign no longer allows this' });
const changed = (): AppError =>
  new AppError('CONFLICT', 409, { detail: 'The entry was changed meanwhile' });
const sameVersion = (entry: CampaignEntry, expected: string): boolean =>
  entry.updatedAt.toISOString() === new Date(expected).toISOString();

/** The field of an application line that a broken rule belongs to. */
const RULE_FIELD: Record<CampaignEntryRule, string> = {
  price_too_high: 'campaignPriceMinor',
  deal_qty_required: 'dealQty',
  offer_not_available: 'offerId',
  out_of_scope: 'offerId',
  other_campaign: 'offerId',
  already_in_campaign: 'offerId',
};

/** plan/49 CM1: offers in campaigns — seller applications, invitations, admin decisions. */
@Injectable()
export class CampaignEntriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly campaigns: CampaignsService,
  ) {}

  // ─── Seller ───────────────────────────────────────────────────────────────

  async listForSeller(
    actor: Actor,
    query: SellerCampaignListQuery,
    now = new Date(),
  ): Promise<CampaignPage<SellerCampaign>> {
    const sellerId = await this.sellerId(actor);
    const rows = await this.prisma.platformCampaign.findMany({
      where: {
        ...(query.cursor ? { id: { lt: query.cursor } } : {}),
        ...(query.tab === 'open'
          ? { status: 'open', applicationsCloseAt: { gt: now } }
          : { entries: { some: { sellerId } } }),
      },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      data: await this.sellerViews(page, sellerId),
      meta: { nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null },
    };
  }

  async getForSeller(actor: Actor, id: string): Promise<SellerCampaign> {
    const sellerId = await this.sellerId(actor);
    const row = await this.visibleToSeller(id, sellerId);
    const [view] = await this.sellerViews([row], sellerId);
    if (!view) throw campaignNotFound();
    return view;
  }

  async entriesForSeller(
    actor: Actor,
    campaignId: string,
    query: CampaignEntryListQuery,
  ): Promise<CampaignPage<CampaignEntryDetail>> {
    const sellerId = await this.sellerId(actor);
    return this.entryPage(await this.visibleToSeller(campaignId, sellerId), query, sellerId);
  }

  async offersForSeller(
    actor: Actor,
    campaignId: string,
    query: CampaignOfferQuery,
  ): Promise<CampaignOfferPage> {
    const sellerId = await this.sellerId(actor);
    return this.offerPage(await this.visibleToSeller(campaignId, sellerId), query, sellerId);
  }

  /** Applies with offers, or changes applications admin has not decided yet. All or nothing. */
  async apply(
    actor: Actor,
    campaignId: string,
    body: CampaignEntriesBody,
    now = new Date(),
  ): Promise<{ count: number }> {
    const sellerId = await this.sellerId(actor);
    await this.write(async (tx) => {
      const campaign = await lockCampaign(tx, campaignId, 'SHARE');
      if (campaign.status === 'draft') throw campaignNotFound();
      if (campaign.status !== 'open' || campaign.applicationsCloseAt <= now) throw closed();
      await this.saveEntries(tx, campaign, body.entries, now, {
        origin: 'applied',
        status: 'pending',
        sellerId,
        mayReplace: ['pending', 'rejected', 'withdrawn'],
      });
    });
    return { count: body.entries.length };
  }

  /** Takes an application or approved entry back, or declines an invitation, before the start. */
  async withdraw(
    actor: Actor,
    entryId: string,
    body: CampaignVersionBody,
    now = new Date(),
  ): Promise<void> {
    const sellerId = await this.sellerId(actor);
    await this.write(async (tx) => {
      const { entry } = await this.lockEntry(tx, entryId, sellerId, now);
      if (!['pending', 'approved', 'invited'].includes(entry.status)) throw changed();
      if (!sameVersion(entry, body.expectedUpdatedAt)) throw changed();
      await tx.campaignEntry.update({ where: { id: entryId }, data: { status: 'withdrawn' } });
    });
  }

  /** CM-D1: an invited offer is in the campaign as soon as the seller accepts. */
  async accept(
    actor: Actor,
    entryId: string,
    body: CampaignAcceptBody,
    now = new Date(),
  ): Promise<void> {
    const sellerId = await this.sellerId(actor);
    await this.write(async (tx) => {
      const { entry, campaign } = await this.lockEntry(tx, entryId, sellerId, now);
      if (entry.status !== 'invited' || !sameVersion(entry, body.expectedUpdatedAt)) {
        throw changed();
      }
      const checked = await this.check(tx, campaign, [entry], now);
      const rule = checked[0]?.rule;
      if (rule) throw this.lineErrors([{ index: 0, rule }]);
      const fact = checked[0]?.facts;
      await tx.campaignEntry.update({
        where: { id: entryId },
        data: {
          status: 'approved',
          decidedAt: now,
          sellerContinue: body.sellerContinue && campaign.allowSellerContinue,
          ...(fact ? { fundingBaseMinor: effectivePriceMinor(fact, now) } : {}),
        },
      });
    });
  }

  // ─── Admin ────────────────────────────────────────────────────────────────

  async entriesForAdmin(
    campaignId: string,
    query: CampaignEntryListQuery,
  ): Promise<CampaignPage<CampaignEntryDetail>> {
    return this.entryPage(await this.campaignOrThrow(campaignId), query);
  }

  async offersForAdmin(campaignId: string, query: CampaignOfferQuery): Promise<CampaignOfferPage> {
    return this.offerPage(await this.campaignOrThrow(campaignId), query);
  }

  async invite(
    actor: Actor,
    campaignId: string,
    body: CampaignEntriesBody,
    meta: RequestMeta = {},
    now = new Date(),
  ): Promise<{ count: number }> {
    await this.write(async (tx) => {
      const campaign = await lockCampaign(tx, campaignId, 'SHARE');
      this.assertBeforeStart(campaign, now);
      const sellerIds = await this.saveEntries(tx, campaign, body.entries, now, {
        origin: 'invited',
        status: 'invited',
        decidedBy: actor.accountId,
        mayReplace: ['invited', 'rejected', 'withdrawn', 'removed'],
      });
      await noticeSellers(tx, campaign, 'invited', sellerIds);
      await this.record(tx, actor, 'campaign.offers_invited', campaignId, meta, {
        after: { offers: sellerIds.length, shops: new Set(sellerIds).size },
      });
    });
    return { count: body.entries.length };
  }

  /**
   * Approves or rejects applications. Lines the seller changed meanwhile, or whose price is no
   * longer low enough, are skipped and reported; the rest goes through.
   */
  async decide(
    actor: Actor,
    campaignId: string,
    body: CampaignDecideBody,
    meta: RequestMeta = {},
    now = new Date(),
  ): Promise<CampaignDecideResult> {
    return this.write(async (tx) => {
      const campaign = await lockCampaign(tx, campaignId, 'SHARE');
      this.assertBeforeStart(campaign, now);
      const expected = new Map(body.entries.map((e) => [e.id, e.expectedUpdatedAt]));
      const ids = [...expected.keys()].sort();
      await tx.$queryRaw`
        SELECT "id" FROM "promotion"."campaign_entry"
        WHERE "id" = ANY(${ids}::uuid[]) ORDER BY "id" FOR UPDATE
      `;
      const entries = await tx.campaignEntry.findMany({
        where: { id: { in: ids }, campaignId, status: 'pending' },
      });
      const current = entries.filter((e) => sameVersion(e, expected.get(e.id) ?? e.id));
      const skipped: CampaignDecideResult['skipped'] = ids
        .filter((id) => !current.some((e) => e.id === id))
        .map((id) => ({ id, reason: 'changed' }));

      let accepted = current;
      const fundingBaseByEntryId = new Map<string, bigint>();
      if (body.decision === 'approve') {
        const checked = await this.check(tx, campaign, current, now);
        accepted = current.filter((e, i) => {
          const item = checked[i];
          const rule = item?.rule;
          if (rule) skipped.push({ id: e.id, reason: rule });
          else if (item?.facts) {
            fundingBaseByEntryId.set(e.id, effectivePriceMinor(item.facts, now));
          }
          return !rule;
        });
      }
      if (accepted.length > 0) {
        const status = body.decision === 'approve' ? 'approved' : 'rejected';
        const reason = body.decision === 'reject' ? body.reason : undefined;
        if (body.decision === 'approve') {
          for (const e of accepted) {
            const base = fundingBaseByEntryId.get(e.id);
            await tx.campaignEntry.update({
              where: { id: e.id },
              data: {
                status,
                decidedBy: actor.accountId,
                decidedAt: now,
                rejectReason: null,
                ...(base !== undefined ? { fundingBaseMinor: base } : {}),
              },
            });
          }
        } else {
          await tx.campaignEntry.updateMany({
            where: { id: { in: accepted.map((e) => e.id) } },
            data: {
              status,
              decidedBy: actor.accountId,
              decidedAt: now,
              rejectReason: reason ?? null,
            },
          });
        }
        const sellerIds = accepted.map((e) => e.sellerId);
        await noticeSellers(tx, campaign, status, sellerIds, reason);
        await this.record(tx, actor, `campaign.entries_${status}`, campaignId, meta, {
          after: { offers: accepted.length, shops: new Set(sellerIds).size },
          ...(reason ? { reason } : {}),
        });
      }
      return { decidedIds: accepted.map((e) => e.id), skipped };
    });
  }

  /** Takes an approved or invited offer out, also while the campaign runs (CM-P2). */
  async remove(
    actor: Actor,
    entryId: string,
    body: CampaignReasonBody,
    meta: RequestMeta = {},
    now = new Date(),
  ): Promise<void> {
    await this.write(async (tx) => {
      const { entry, campaign } = await this.lockEntry(tx, entryId, null, now);
      if (!['approved', 'invited', 'sold_out'].includes(entry.status)) throw changed();
      const wasOn = entry.liveFrom !== null && entry.liveTo === null;
      await tx.campaignEntry.update({
        where: { id: entryId },
        data: {
          status: 'removed',
          decidedBy: actor.accountId,
          decidedAt: now,
          rejectReason: body.reason,
          ...(wasOn ? { liveTo: now } : {}),
        },
      });
      if (wasOn) await emitCampaignPriceChanged(tx, [entryId]);
      await noticeSellers(tx, campaign, 'removed', [entry.sellerId], body.reason);
      await this.record(tx, actor, 'campaign.entry_removed', campaign.id, meta, {
        before: { status: entry.status },
        after: { status: 'removed', offerId: entry.offerId },
        reason: body.reason,
      });
    });
  }

  // ─── Rules ────────────────────────────────────────────────────────────────

  /**
   * Checks each line against the campaign's rules, locking the offers in id order. The reference
   * price is the offer's lowest of the last 30 days at this moment (CM-D6).
   */
  private async check(
    tx: Tx,
    campaign: PlatformCampaign,
    lines: readonly {
      offerId: string;
      campaignPriceMinor: number | bigint;
      dealQty: number | null;
    }[],
    now: Date,
  ): Promise<{ rule: CampaignEntryRule | null; facts?: OfferFacts; reference: bigint }[]> {
    const ids = lines.map((l) => l.offerId);
    for (const id of [...ids].sort()) await catchUpOfferPrice(tx, id, now);
    const facts = new Map(
      (await loadOfferFacts(tx, campaign, Prisma.sql`o."id" = ANY(${ids}::uuid[])`)).map((f) => [
        f.id,
        f,
      ]),
    );
    const result = [];
    for (const line of lines) {
      const fact = facts.get(line.offerId);
      const reference = fact
        ? ((await lowestRecentPriceMinor(tx, fact.id, now, campaign.id)) ?? 0n)
        : 0n;
      const max = maxCampaignPriceMinor(reference, campaign.minDiscountBps);
      const rule =
        offerRule(fact) ??
        (campaign.type === 'flash' && line.dealQty === null ? 'deal_qty_required' : null) ??
        (BigInt(line.campaignPriceMinor) > max ? 'price_too_high' : null);
      result.push({ rule, reference, ...(fact ? { facts: fact } : {}) });
    }
    return result;
  }

  private async saveEntries(
    tx: Tx,
    campaign: PlatformCampaign,
    lines: readonly Entry[],
    now: Date,
    as: {
      origin: 'applied' | 'invited';
      status: 'pending' | 'invited';
      /** Only this shop's offers; left out for an admin invitation. */
      sellerId?: string;
      decidedBy?: string;
      mayReplace: CampaignEntry['status'][];
    },
  ): Promise<string[]> {
    const checked = await this.check(tx, campaign, lines, now);
    const broken = checked.flatMap(({ rule, facts }, index) => {
      // Another shop's offer looks like one that does not exist.
      if (as.sellerId && facts?.sellerId !== as.sellerId) {
        return [{ index, rule: 'offer_not_available' as const }];
      }
      if (facts?.entryStatus && !as.mayReplace.includes(facts.entryStatus)) {
        return [{ index, rule: 'already_in_campaign' as const }];
      }
      return rule ? [{ index, rule }] : [];
    });
    if (broken.length > 0) throw this.lineErrors(broken);

    const sellerIds: string[] = [];
    for (const [i, line] of lines.entries()) {
      const { facts, reference } = checked[i] ?? {};
      if (!facts || reference === undefined) continue;
      sellerIds.push(facts.sellerId);
      const data = {
        sellerId: facts.sellerId,
        campaignPriceMinor: BigInt(line.campaignPriceMinor),
        referencePriceMinor: reference,
        dealQty: line.dealQty,
        perBuyerLimit: line.perBuyerLimit,
        sellerContinue: line.sellerContinue && campaign.allowSellerContinue,
        origin: as.origin,
        status: as.status,
        decidedBy: as.decidedBy ?? null,
        decidedAt: null,
        rejectReason: null,
      };
      await tx.campaignEntry.upsert({
        where: { campaignId_offerId: { campaignId: campaign.id, offerId: line.offerId } },
        update: data,
        create: {
          ...data,
          campaignId: campaign.id,
          startsAt: campaign.startsAt,
          endsAt: campaign.endsAt,
          offerId: line.offerId,
        },
      });
    }
    return sellerIds;
  }

  private lineErrors(broken: { index: number; rule: CampaignEntryRule }[]): AppError {
    return AppError.validation(
      broken.map(({ index, rule }) => ({
        field: `entries.${index}.${RULE_FIELD[rule]}`,
        rule,
        message: `errors.campaign.${rule}`,
      })),
      'One or more offers cannot be added',
    );
  }

  /** Locks the entry's campaign, then the entry. `sellerId` null = staff, also while live. */
  private async lockEntry(
    tx: Tx,
    entryId: string,
    sellerId: string | null,
    now: Date,
  ): Promise<{ entry: CampaignEntry; campaign: PlatformCampaign }> {
    const notFound = new AppError('NOT_FOUND', 404, { detail: 'Entry not found' });
    const where = { id: entryId, ...(sellerId ? { sellerId } : {}) };
    const found = await tx.campaignEntry.findFirst({ where, select: { campaignId: true } });
    if (!found) throw notFound;
    const campaign = await lockCampaign(tx, found.campaignId, 'SHARE');
    if (sellerId || campaign.status !== 'live') this.assertBeforeStart(campaign, now);
    await tx.$queryRaw`
      SELECT "id" FROM "promotion"."campaign_entry" WHERE "id" = ${entryId}::uuid FOR UPDATE
    `;
    const entry = await tx.campaignEntry.findFirst({ where });
    if (!entry) throw notFound;
    return { entry, campaign };
  }

  private assertBeforeStart(campaign: PlatformCampaign, now: Date): void {
    const waiting = campaign.status === 'open' || campaign.status === 'scheduled';
    if (!waiting || campaign.startsAt <= now) throw closed();
  }

  // ─── Reading ──────────────────────────────────────────────────────────────

  private async campaignOrThrow(id: string): Promise<PlatformCampaign> {
    const row = await this.prisma.platformCampaign.findUnique({ where: { id } });
    if (!row) throw campaignNotFound();
    return row;
  }

  /** A seller sees open campaigns and those the shop has an entry in, never a draft. */
  private async visibleToSeller(id: string, sellerId: string): Promise<PlatformCampaign> {
    const row = await this.prisma.platformCampaign.findFirst({
      where: { id, OR: [{ status: 'open' }, { entries: { some: { sellerId } } }] },
    });
    if (!row) throw campaignNotFound();
    return row;
  }

  private async sellerId(actor: Actor): Promise<string> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true, status: true, deletedAt: true },
    });
    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'Seller not found' });
    }
    if (seller.status !== 'approved') {
      throw new AppError('SELLER_NOT_APPROVED', 403, { detail: 'Seller is not approved' });
    }
    assertCan(actor, Permission.SELLER_CAMPAIGNS_JOIN, { sellerId: seller.id });
    return seller.id;
  }

  private async sellerViews(rows: PlatformCampaign[], sellerId: string): Promise<SellerCampaign[]> {
    const [names, countsOf] = await Promise.all([
      this.campaigns.categoryNames(rows),
      this.campaigns.entryCounts(
        rows.map((r) => r.id),
        sellerId,
      ),
    ]);
    return rows.map((c) => {
      const { pending, invited, approved } = countsOf(c.id);
      return {
        id: c.id,
        type: c.type,
        status: c.status,
        name: textOf(c.name),
        description: c.description === null ? null : textOf(c.description),
        startsAt: c.startsAt.toISOString(),
        endsAt: c.endsAt.toISOString(),
        applicationsCloseAt: c.applicationsCloseAt.toISOString(),
        minDiscountBps: c.minDiscountBps,
        platformShareBps: c.platformShareBps,
        allowSellerContinue: c.allowSellerContinue,
        categories: categoriesOf(c.categoryIds, names),
        counts: { pending, invited, approved },
      };
    });
  }

  private async entryPage(
    campaign: PlatformCampaign,
    query: CampaignEntryListQuery,
    sellerId?: string,
  ): Promise<CampaignPage<CampaignEntryDetail>> {
    const ids = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT e."id"
      FROM "promotion"."campaign_entry" e
      JOIN "inventory"."offer" o ON o."id" = e."offer_id"
      JOIN "catalog"."variant" v ON v."id" = o."variant_id"
      JOIN "catalog"."product" p ON p."id" = v."product_id"
      LEFT JOIN "seller"."shop" sh ON sh."seller_id" = e."seller_id"
      WHERE e."campaign_id" = ${campaign.id}::uuid
        AND ${sellerId ? Prisma.sql`e."seller_id" = ${sellerId}::uuid` : Prisma.sql`TRUE`}
        AND ${query.status ? Prisma.sql`e."status"::text = ${query.status}` : Prisma.sql`TRUE`}
        AND ${query.cursor ? Prisma.sql`e."id" < ${query.cursor}::uuid` : Prisma.sql`TRUE`}
        AND ${searchWords(query.q)}
      ORDER BY e."id" DESC
      LIMIT ${query.limit + 1}
    `;
    const page = ids.slice(0, query.limit).map((r) => r.id);
    const entries = await this.prisma.campaignEntry.findMany({
      where: { id: { in: page } },
      orderBy: { id: 'desc' },
    });
    const offerIds = entries.map((e) => e.offerId);
    const facts = new Map(
      (
        await loadOfferFacts(this.prisma, campaign, Prisma.sql`o."id" = ANY(${offerIds}::uuid[])`)
      ).map((f) => [f.id, f]),
    );
    const now = new Date();
    const heldAgg =
      campaign.platformShareBps > 0 && campaign.budgetMinor !== null
        ? await this.prisma.campaignClaim.aggregate({
            where: { campaignId: campaign.id, expiresAt: { gt: now } },
            _sum: { platformPartMinor: true },
          })
        : null;
    const heldBudgetMinor = heldAgg?._sum.platformPartMinor ?? 0n;
    const budgetLeftMinor =
      campaign.platformShareBps > 0 && campaign.budgetMinor !== null
        ? campaign.budgetMinor > campaign.spentMinor + heldBudgetMinor
          ? campaign.budgetMinor - campaign.spentMinor - heldBudgetMinor
          : 0n
        : null;
    return {
      data: entries.flatMap((e) => {
        const f = facts.get(e.offerId);
        if (!f) return [];
        const ownPriceMinor = effectivePriceMinor(f, now);
        const evaluated = evaluateCampaignEntryState({
          campaignStatus: campaign.status,
          entryStatus: e.status,
          ownPriceMinor,
          campaignPriceMinor: e.campaignPriceMinor,
          fundingBaseMinor: e.fundingBaseMinor ?? ownPriceMinor,
          platformShareBps: campaign.platformShareBps,
          budgetLeftMinor,
          allowSellerContinue: campaign.allowSellerContinue,
          sellerContinue: e.sellerContinue,
          liveFrom: e.liveFrom,
          liveTo: e.liveTo,
          endsAt: e.endsAt,
          now,
        });
        return [
          {
            id: e.id,
            campaignId: e.campaignId,
            offerId: e.offerId,
            sellerId: e.sellerId,
            campaignPriceMinor: Number(e.campaignPriceMinor),
            referencePriceMinor: Number(e.referencePriceMinor),
            dealQty: e.dealQty,
            soldQty: e.soldQty,
            perBuyerLimit: e.perBuyerLimit,
            sellerContinue: e.sellerContinue,
            origin: e.origin,
            status: e.status,
            rejectReason: e.rejectReason,
            priceState: evaluated.priceState,
            budgetShortfall:
              !sellerId && evaluated.budgetShortfall
                ? {
                    unitPlatformPartMinor: Number(evaluated.budgetShortfall.unitPlatformPartMinor),
                    budgetLeftMinor: Number(evaluated.budgetShortfall.budgetLeftMinor),
                  }
                : null,
            createdAt: e.createdAt.toISOString(),
            updatedAt: e.updatedAt.toISOString(),
            ...this.shown(f, now),
          },
        ];
      }),
      meta: { nextCursor: ids.length > query.limit ? (page.at(-1) ?? null) : null },
    };
  }

  private async offerPage(
    campaign: PlatformCampaign,
    query: CampaignOfferQuery,
    sellerId?: string,
  ): Promise<CampaignOfferPage> {
    const now = new Date();
    const scope = campaign.categoryIds;
    const rows = await loadOfferFacts(
      this.prisma,
      campaign,
      Prisma.sql`
        o."status" = 'active' AND o."deleted_at" IS NULL AND o."currency" = 'USD'
        AND v."status" = 'active' AND v."deleted_at" IS NULL
        AND p."status" = 'active' AND p."deleted_at" IS NULL
        AND s."status" = 'approved' AND s."deleted_at" IS NULL
        AND ${sellerId ? Prisma.sql`o."seller_id" = ${sellerId}::uuid` : Prisma.sql`TRUE`}
        AND (cardinality(${scope}::uuid[]) = 0 OR p."category_id" IN (
          SELECT own."id" FROM "catalog"."category" own
          JOIN "catalog"."category" scope ON own."path" <@ scope."path"
          WHERE scope."id" = ANY(${scope}::uuid[])
        ))
        AND ${searchWords(query.q)}`,
      Prisma.sql`
        ORDER BY "productTitle", "variantLabel", o."id"
        LIMIT ${query.limit + 1} OFFSET ${query.offset}`,
    );
    const page = rows.slice(0, query.limit);
    const data = await Promise.all(
      page.map(async (f) => {
        const shown = this.shown(f, now);
        // A sale that began after the last sweep counts already; applying records it.
        const lowest = await lowestRecentPriceMinor(this.prisma, f.id, now);
        const reference =
          lowest === null
            ? shown.currentPriceMinor
            : Math.min(Number(lowest), shown.currentPriceMinor);
        const taken =
          f.entryStatus !== null && [...HOLDING_STATUSES, 'invited'].includes(f.entryStatus);
        return {
          offerId: f.id,
          ...shown,
          referencePriceMinor: reference,
          maxCampaignPriceMinor: Number(
            maxCampaignPriceMinor(BigInt(reference), campaign.minDiscountBps),
          ),
          availableQty: f.availableQty,
          blocked: taken
            ? ('already_in_campaign' as const)
            : f.otherCampaign
              ? ('other_campaign' as const)
              : null,
        };
      }),
    );
    return {
      data,
      meta: { nextOffset: rows.length > query.limit ? query.offset + query.limit : null },
    };
  }

  private shown(f: OfferFacts, now: Date) {
    return {
      productTitle: f.productTitle,
      variantLabel: f.variantLabel,
      sku: f.sku,
      shopName: f.shopName,
      currentPriceMinor: Number(effectivePriceMinor(f, now)),
    };
  }

  private async write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(fn, { timeout: 20_000 });
    } catch (err) {
      // The rules above already refuse this; the constraint is the last line of defence.
      if (err instanceof Error && err.message.includes('campaign_entry_one_at_a_time_excl')) {
        throw changed();
      }
      throw err;
    }
  }

  private async record(
    tx: Tx,
    actor: Actor,
    action: string,
    campaignId: string,
    meta: RequestMeta,
    change: { before?: unknown; after?: unknown; reason?: string },
  ): Promise<void> {
    await this.audit.record(
      {
        actorAccountId: actor.accountId,
        action,
        targetType: 'platform_campaign',
        targetId: campaignId,
        ...change,
        ...(meta.ip ? { ip: meta.ip } : {}),
        ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
      },
      tx,
    );
  }
}
