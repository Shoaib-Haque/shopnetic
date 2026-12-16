import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  APPLICATIONS_CLOSE_BEFORE_MS,
  isInternalStorageKey,
  type AdminCampaign,
  type AdminCampaignListQuery,
  type CampaignBannerSlot,
  type CampaignCreateBody,
  type CampaignPage,
  type CampaignReasonBody,
  type CampaignUpdateBody,
  type CampaignVersionBody,
  type LocalizedText,
} from '@shopnetic/contracts';
import type { Actor } from '@shopnetic/auth';
import { Prisma, type PlatformCampaign } from '@shopnetic/db';
import { emitCampaignPriceChanged, recomputeCampaignBudgetState } from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { publicMediaUrl } from '../common/media-url.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { validateCampaignBannerBuffer } from '../storage/campaign-banner.js';
import { StorageService } from '../storage/storage.service.js';
import {
  campaignNotFound,
  lockCampaign,
  categoriesOf,
  noticeSellers,
  textOf,
} from './campaign-store.js';

type Tx = Prisma.TransactionClient;
type Columns = ReturnType<typeof columnsOf>;

const fieldError = (field: string, rule: string, detail: string): AppError =>
  AppError.validation([{ field, rule, message: `errors.campaign.${rule}` }], detail);

/** The request body as table columns. */
function columnsOf(body: CampaignCreateBody) {
  const startsAt = new Date(body.startsAt);
  return {
    type: body.type,
    slug: body.slug,
    name: body.name,
    description: body.description ?? Prisma.DbNull,
    bannerKey: body.bannerKey,
    bannerMobileKey: body.bannerMobileKey,
    startsAt,
    endsAt: new Date(body.endsAt),
    applicationsCloseAt: body.applicationsCloseAt
      ? new Date(body.applicationsCloseAt)
      : new Date(startsAt.getTime() - APPLICATIONS_CLOSE_BEFORE_MS),
    minDiscountBps: body.minDiscountBps,
    platformShareBps: body.platformShareBps,
    budgetMinor: body.budgetMinor === null ? null : BigInt(body.budgetMinor),
    allowSellerContinue: body.allowSellerContinue,
    categoryIds: [...new Set(body.categoryIds)].sort(),
  };
}

/** What sellers agreed to when they took part; fixed from the first entry on. */
const termsOf = (c: Columns | PlatformCampaign): string =>
  JSON.stringify([
    c.type,
    c.startsAt,
    c.endsAt,
    c.minDiscountBps,
    c.platformShareBps,
    c.allowSellerContinue,
    c.categoryIds,
  ]);

/** The readable fields of a campaign for the audit log. */
function auditFields(c: PlatformCampaign): Record<string, unknown> {
  return {
    name: c.name,
    slug: c.slug,
    type: c.type,
    status: c.status,
    startsAt: c.startsAt.toISOString(),
    endsAt: c.endsAt.toISOString(),
    applicationsCloseAt: c.applicationsCloseAt.toISOString(),
    minDiscountBps: c.minDiscountBps,
    platformShareBps: c.platformShareBps,
    budgetMinor: c.budgetMinor === null ? null : Number(c.budgetMinor),
    allowSellerContinue: c.allowSellerContinue,
    categoryIds: c.categoryIds,
  };
}

/** plan/49 CM1: platform campaigns as admin runs them (CM-T13). */
@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly storage?: StorageService,
    @Optional() @Inject(API_ENV) private readonly env?: ApiEnv,
  ) {}

  async list(query: AdminCampaignListQuery): Promise<CampaignPage<AdminCampaign>> {
    // Prisma cannot search inside JSON without case, so the search is SQL.
    const like = query.q ? `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const matches = like
      ? await this.prisma.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "promotion"."platform_campaign"
          WHERE "name"->>'en' ILIKE ${like} OR "slug" ILIKE ${like}
        `
      : null;
    const rows = await this.prisma.platformCampaign.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        id: {
          ...(query.cursor ? { lt: query.cursor } : {}),
          ...(matches ? { in: matches.map((m) => m.id) } : {}),
        },
      },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      data: await this.views(page),
      meta: { nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null },
    };
  }

  async get(id: string): Promise<AdminCampaign> {
    const row = await this.prisma.platformCampaign.findUnique({ where: { id } });
    if (!row) throw campaignNotFound();
    return this.view(row);
  }

  async create(
    actor: Actor,
    body: CampaignCreateBody,
    meta: RequestMeta = {},
  ): Promise<AdminCampaign> {
    if (body.bannerKey !== null) {
      await this.assertValidBanner(body.bannerKey, 'desktop', 'bannerKey');
    }
    if (body.bannerMobileKey !== null) {
      await this.assertValidBanner(body.bannerMobileKey, 'mobile', 'bannerMobileKey');
    }
    const row = await this.write(async (tx) => {
      const data = columnsOf(body);
      await this.assertCategories(tx, data.categoryIds);
      const created = await tx.platformCampaign.create({
        data: { ...data, createdBy: actor.accountId },
      });
      await this.record(tx, actor, 'campaign.created', created, meta, {
        after: auditFields(created),
      });
      return created;
    });
    return this.view(row);
  }

  /**
   * A draft can change fully. After it opened, the terms change only while no seller took part;
   * once live only the texts and the budget do.
   */
  async update(
    actor: Actor,
    id: string,
    body: CampaignUpdateBody,
    meta: RequestMeta = {},
    now = new Date(),
  ): Promise<AdminCampaign> {
    const row = await this.write(async (tx) => {
      const before = await this.lockVersion(tx, id, body.expectedUpdatedAt);
      if (before.status === 'ended' || before.status === 'cancelled') throw this.closed();
      const data = columnsOf(body);
      const live = before.status === 'live';

      if (termsOf(data) !== termsOf(before) && (live || (await this.hasEntries(tx, id)))) {
        throw new AppError('CAMPAIGN_TERMS_LOCKED', 409, {
          detail: 'The terms cannot change after a seller took part',
        });
      }
      const closeMoved =
        data.applicationsCloseAt.getTime() !== before.applicationsCloseAt.getTime();
      if (live && (closeMoved || data.slug !== before.slug)) {
        throw new AppError('CAMPAIGN_TERMS_LOCKED', 409, { detail: 'The campaign has started' });
      }
      if (data.budgetMinor !== null && data.budgetMinor < before.spentMinor) {
        throw fieldError('budgetMinor', 'below_spent', 'The budget is below what is already spent');
      }
      let status = before.status;
      if (status === 'open' || status === 'scheduled') {
        if (data.startsAt <= now) throw fieldError('startsAt', 'in_past', 'The start has passed');
        if (closeMoved && data.applicationsCloseAt <= now) {
          throw fieldError('applicationsCloseAt', 'in_past', 'The closing time has passed');
        }
        status = data.applicationsCloseAt > now ? 'open' : 'scheduled';
      }
      await this.assertCategories(tx, data.categoryIds);
      if (data.bannerKey !== null && data.bannerKey !== before.bannerKey) {
        await this.assertValidBanner(data.bannerKey, 'desktop', 'bannerKey');
      }
      if (data.bannerMobileKey !== null && data.bannerMobileKey !== before.bannerMobileKey) {
        await this.assertValidBanner(data.bannerMobileKey, 'mobile', 'bannerMobileKey');
      }
      const budgetChanged = data.budgetMinor !== before.budgetMinor;
      let after = await tx.platformCampaign.update({
        where: { id },
        data: {
          ...data,
          status,
          ...(budgetChanged ? { budgetWarnedAt: null, budgetUsedUpBellAt: null } : {}),
        },
      });
      if (budgetChanged) {
        await recomputeCampaignBudgetState(tx, id, now);
        after = await tx.platformCampaign.findUniqueOrThrow({ where: { id } });
      }
      await this.record(tx, actor, 'campaign.updated', after, meta, {
        before: auditFields(before),
        after: auditFields(after),
      });
      return after;
    });
    return this.view(row);
  }

  /** Draft → open: sellers see it and can apply. */
  async open(
    actor: Actor,
    id: string,
    body: CampaignVersionBody,
    meta: RequestMeta = {},
    now = new Date(),
  ): Promise<AdminCampaign> {
    const row = await this.write(async (tx) => {
      const before = await this.lockVersion(tx, id, body.expectedUpdatedAt);
      if (before.status !== 'draft') throw this.closed();
      if (before.applicationsCloseAt <= now) {
        throw fieldError('applicationsCloseAt', 'in_past', 'The closing time has passed');
      }
      const after = await tx.platformCampaign.update({ where: { id }, data: { status: 'open' } });
      await this.record(tx, actor, 'campaign.opened', after, meta, {
        before: { status: before.status },
        after: { status: after.status },
      });
      return after;
    });
    return this.view(row);
  }

  /** Ends the campaign for good and frees every offer in it. */
  async cancel(
    actor: Actor,
    id: string,
    body: CampaignReasonBody,
    meta: RequestMeta = {},
  ): Promise<AdminCampaign> {
    const row = await this.write(async (tx) => {
      const before = await lockCampaign(tx, id, 'UPDATE');
      if (before.status === 'ended' || before.status === 'cancelled') throw this.closed();
      const entries = await tx.campaignEntry.findMany({
        where: { campaignId: id, status: { in: ['pending', 'invited', 'approved', 'sold_out'] } },
        select: { id: true, sellerId: true },
      });
      const now = new Date();
      await tx.campaignEntry.updateMany({
        where: { id: { in: entries.map((e) => e.id) } },
        data: { status: 'removed', decidedBy: actor.accountId, decidedAt: now },
      });
      const on = await tx.campaignEntry.findMany({
        where: { campaignId: id, liveFrom: { not: null }, liveTo: null },
        select: { id: true },
      });
      await tx.campaignEntry.updateMany({
        where: { id: { in: on.map((e) => e.id) } },
        data: { liveTo: now },
      });
      const after = await tx.platformCampaign.update({
        where: { id },
        data: { status: 'cancelled' },
      });
      await emitCampaignPriceChanged(
        tx,
        on.map((e) => e.id),
      );
      await noticeSellers(
        tx,
        after,
        'cancelled',
        entries.map((e) => e.sellerId),
      );
      await this.record(tx, actor, 'campaign.cancelled', after, meta, {
        before: { status: before.status },
        after: { status: after.status, entriesRemoved: entries.length },
        reason: body.reason,
      });
      return after;
    });
    return this.view(row);
  }

  /** Category names for a set of campaigns, by id. */
  async categoryNames(
    rows: readonly Pick<PlatformCampaign, 'categoryIds'>[],
  ): Promise<Map<string, LocalizedText>> {
    const ids = [...new Set(rows.flatMap((r) => r.categoryIds))];
    if (ids.length === 0) return new Map();
    const found = await this.prisma.category.findMany({
      where: { id: { in: ids } },
      select: { id: true, nameI18n: true },
    });
    return new Map(found.map((c) => [c.id, textOf(c.nameI18n)]));
  }

  /** Entries per campaign and status, for all shops or one. */
  async entryCounts(
    campaignIds: string[],
    sellerId?: string,
  ): Promise<(id: string) => AdminCampaign['counts'] & { total: number }> {
    const groups = await this.prisma.campaignEntry.groupBy({
      by: ['campaignId', 'status'],
      where: { campaignId: { in: campaignIds }, ...(sellerId ? { sellerId } : {}) },
      _count: { _all: true },
    });
    return (id) => {
      const own = groups.filter((g) => g.campaignId === id);
      const of = (...statuses: string[]): number =>
        own.filter((g) => statuses.includes(g.status)).reduce((n, g) => n + g._count._all, 0);
      return {
        pending: of('pending'),
        invited: of('invited'),
        approved: of('approved', 'sold_out'),
        total: own.reduce((n, g) => n + g._count._all, 0),
      };
    };
  }

  private async views(rows: PlatformCampaign[]): Promise<AdminCampaign[]> {
    const [names, countsOf] = await Promise.all([
      this.categoryNames(rows),
      this.entryCounts(rows.map((r) => r.id)),
    ]);
    return rows.map((c) => {
      const { total, ...counts } = countsOf(c.id);
      return {
        id: c.id,
        slug: c.slug,
        type: c.type,
        status: c.status,
        name: textOf(c.name),
        description: c.description === null ? null : textOf(c.description),
        bannerKey: c.bannerKey,
        bannerMobileKey: c.bannerMobileKey,
        bannerUrl: this.bannerUrl(c.bannerKey),
        bannerMobileUrl: this.bannerUrl(c.bannerMobileKey),
        startsAt: c.startsAt.toISOString(),
        endsAt: c.endsAt.toISOString(),
        applicationsCloseAt: c.applicationsCloseAt.toISOString(),
        minDiscountBps: c.minDiscountBps,
        platformShareBps: c.platformShareBps,
        budgetMinor: c.budgetMinor === null ? null : Number(c.budgetMinor),
        spentMinor: Number(c.spentMinor),
        allowSellerContinue: c.allowSellerContinue,
        categoryIds: c.categoryIds,
        categories: categoriesOf(c.categoryIds, names),
        counts,
        termsLocked: c.status === 'live' || (c.status !== 'draft' && total > 0),
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      };
    });
  }

  private async view(row: PlatformCampaign): Promise<AdminCampaign> {
    const [view] = await this.views([row]);
    if (!view) throw campaignNotFound();
    return view;
  }

  private async lockVersion(tx: Tx, id: string, expected: string): Promise<PlatformCampaign> {
    const row = await lockCampaign(tx, id, 'UPDATE');
    if (row.updatedAt.toISOString() !== new Date(expected).toISOString()) {
      throw new AppError('CONFLICT', 409, { detail: 'The campaign was changed by someone else' });
    }
    return row;
  }

  private async hasEntries(tx: Tx, campaignId: string): Promise<boolean> {
    return (await tx.campaignEntry.count({ where: { campaignId } })) > 0;
  }

  private bannerUrl(key: string | null): string | null {
    if (!key) return null;
    const base = this.env?.STORAGE_PUBLIC_BASE_URL ?? 'http://localhost:4000/uploads';
    return publicMediaUrl(base, key);
  }

  private async assertValidBanner(
    key: string,
    slot: CampaignBannerSlot,
    field: 'bannerKey' | 'bannerMobileKey',
  ): Promise<void> {
    if (!key.startsWith('campaign/') || !isInternalStorageKey(key)) {
      throw fieldError(field, 'invalid_banner_key', 'Banner key must be under campaign/');
    }
    if (!this.storage) return;
    let buf: Buffer;
    try {
      buf = await this.storage.readFileBuffer(key);
    } catch {
      throw fieldError(field, 'banner_not_found', 'Uploaded banner file was not found');
    }
    try {
      await validateCampaignBannerBuffer(buf, key, slot);
    } catch (err) {
      if (err instanceof AppError) {
        const rule =
          err.code === 'MEDIA_FILE_TOO_LARGE'
            ? 'banner_too_large'
            : err.code === 'MEDIA_DIMENSIONS_TOO_SMALL'
              ? 'banner_too_small'
              : 'banner_invalid_type';
        throw fieldError(field, rule, err.detail ?? 'Invalid banner image');
      }
      throw err;
    }
  }

  private async assertCategories(tx: Tx, ids: string[]): Promise<void> {
    const found = await tx.category.count({ where: { id: { in: ids }, deletedAt: null } });
    if (found !== ids.length) {
      throw fieldError('categoryIds', 'not_found', 'A chosen category does not exist');
    }
  }

  private closed(): AppError {
    return new AppError('CAMPAIGN_CLOSED', 409, {
      detail: 'The campaign no longer allows this change',
    });
  }

  private async write(fn: (tx: Tx) => Promise<PlatformCampaign>): Promise<PlatformCampaign> {
    try {
      return await this.prisma.$transaction(fn);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new AppError('CAMPAIGN_SLUG_TAKEN', 409, { detail: 'This link is already used' });
      }
      throw err;
    }
  }

  private async record(
    tx: Tx,
    actor: Actor,
    action: string,
    campaign: PlatformCampaign,
    meta: RequestMeta,
    change: { before?: unknown; after?: unknown; reason?: string },
  ): Promise<void> {
    await this.audit.record(
      {
        actorAccountId: actor.accountId,
        action,
        targetType: 'platform_campaign',
        targetId: campaign.id,
        ...change,
        ...(meta.ip ? { ip: meta.ip } : {}),
        ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
      },
      tx,
    );
  }
}
