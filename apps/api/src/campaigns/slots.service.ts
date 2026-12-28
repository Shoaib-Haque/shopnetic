import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from '@shopnetic/auth';
import {
  SLOT_IN_THE_WAY_RULE,
  SLOT_LIMITS,
  SLOT_PAGE_SIZE,
  aisleColorTokenSchema,
  isOrderedSlot,
  normalizeInternalSlotUrl,
  type AdminSlotItem,
  type AdminSlotListQuery,
  type AdminSlotListResponse,
  type AdminSlotOrderBody,
  type AdminSlotProduct,
  type SlotItemCreateBody,
  type SlotItemUpdateBody,
  type SlotKind,
  type SlotVersionBody,
} from '@shopnetic/contracts';
import { Prisma, type SlotItem } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { publicMediaUrl } from '../common/media-url.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertStoredBannerImage, isSeeThrough } from '../storage/campaign-banner.js';
import { StorageService } from '../storage/storage.service.js';
import {
  asLocalizedText,
  evaluateSlotVisibility,
  loadSlotVisibilityContext,
  slotImageKeys,
  slotTargetName,
  type SlotVisibilityContext,
} from './slots-visibility.js';

const fieldError = (field: string, rule: string, detail: string): AppError =>
  AppError.validation([{ field, rule, message: detail }]);

const slotNotFound = (): AppError =>
  new AppError('NOT_FOUND', 404, { detail: 'Slot item not found' });
const slotConflict = (): AppError => AppError.conflict('CONFLICT', 'The slot changed meanwhile');
const slotClosed = (detail: string): AppError => AppError.conflict('CAMPAIGN_CLOSED', detail);

/** What the audit log keeps of an item: where it shows, what it points to and when. */
const auditView = (r: SlotItem): Record<string, unknown> => ({
  slot: r.slot,
  targetKind: r.targetKind,
  target: r.targetCampaignId ?? r.targetCategoryId ?? r.targetUrl ?? r.targetProductIds,
  title: r.title,
  imageKey: r.imageKey,
  imageMobileKey: r.imageMobileKey,
  ...(r.panelImageKey ? { colorToken: r.colorToken, panelImageKey: r.panelImageKey } : {}),
  categoryId: r.categoryId,
  keywords: r.keywords,
  startsAt: r.startsAt.toISOString(),
  endsAt: r.endsAt?.toISOString() ?? null,
});

/**
 * plan/49 section 4.2d (CM-T42 – CM-T45, CM-T50): admin merchandising slot management.
 */
@Injectable()
export class SlotsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private async lockSlot(tx: Prisma.TransactionClient, slot: SlotKind): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`slot:${slot}`}))`;
  }

  /** The item as it is after taking its slot's lock: another admin may have just changed it. */
  private async lockItem(tx: Prisma.TransactionClient, id: string): Promise<SlotItem> {
    const found = await tx.slotItem.findUnique({ where: { id }, select: { slot: true } });
    if (!found) throw slotNotFound();
    await this.lockSlot(tx, found.slot);
    const row = await tx.slotItem.findUnique({ where: { id } });
    if (!row) throw slotNotFound();
    return row;
  }

  private async assertValidSlotImages(
    imageKey: string | null,
    imageMobileKey: string | null,
    before?: { imageKey: string | null; imageMobileKey: string | null },
  ): Promise<void> {
    if (imageKey !== null && imageKey !== before?.imageKey) {
      await assertStoredBannerImage(this.storage, {
        prefix: 'slot/',
        key: imageKey,
        slot: 'desktop',
        makeError: (rule, detail) => fieldError('imageKey', rule, detail),
      });
    }
    if (imageMobileKey !== null && imageMobileKey !== before?.imageMobileKey) {
      await assertStoredBannerImage(this.storage, {
        prefix: 'slot/',
        key: imageMobileKey,
        slot: 'mobile',
        makeError: (rule, detail) => fieldError('imageMobileKey', rule, detail),
      });
    }
  }

  /** plan/54 SR-T10: checks a new panel picture and notes whether it is see-through. */
  private async panelData(
    body: SlotItemCreateBody,
    before?: SlotItem,
  ): Promise<Pick<SlotItem, 'colorToken' | 'panelImageKey' | 'panelImageIsCutout'>> {
    const { colorToken, panelImageKey } = body;
    if (panelImageKey === null || panelImageKey === before?.panelImageKey) {
      const panelImageIsCutout = panelImageKey === null ? null : before?.panelImageIsCutout;
      return { colorToken, panelImageKey, panelImageIsCutout: panelImageIsCutout ?? null };
    }
    const file = await assertStoredBannerImage(this.storage, {
      prefix: 'slot/',
      key: panelImageKey,
      slot: 'panel',
      makeError: (rule, detail) => fieldError('panelImageKey', rule, detail),
    });
    return {
      colorToken,
      panelImageKey,
      panelImageIsCutout: file === null ? null : await isSeeThrough(file),
    };
  }

  private async validateTargetsAndNormalize(
    tx: Prisma.TransactionClient,
    body: SlotItemCreateBody,
    now: Date,
  ): Promise<{ normalizedUrl: string | null }> {
    if (body.endsAt !== null && new Date(body.endsAt) <= now) {
      throw fieldError('endsAt', 'past', 'The end must be in the future');
    }
    let normalizedUrl: string | null = null;
    if (body.targetKind === 'url') {
      normalizedUrl = body.targetUrl ? normalizeInternalSlotUrl(body.targetUrl) : null;
      if (!normalizedUrl) {
        throw fieldError('targetUrl', 'invalid_url', 'Enter a site path starting with /');
      }
    }

    if (body.targetKind === 'campaign' && body.targetCampaignId) {
      const campaign = await tx.platformCampaign.findUnique({
        where: { id: body.targetCampaignId },
        select: { id: true, bannerKey: true },
      });
      if (!campaign) {
        throw fieldError('targetCampaignId', 'not_found', 'Campaign not found');
      }
      if (
        (body.slot === 'home_hero' || body.slot === 'category_banner') &&
        !body.imageKey &&
        !campaign.bannerKey
      ) {
        throw fieldError(
          'imageKey',
          'image_required',
          'Upload a desktop image (this campaign has no banner)',
        );
      }
    }

    if (body.targetKind === 'category' && body.targetCategoryId) {
      const cat = await tx.category.findUnique({
        where: { id: body.targetCategoryId },
        select: { id: true, deletedAt: true },
      });
      if (!cat || cat.deletedAt) {
        throw fieldError('targetCategoryId', 'not_found', 'Category not found');
      }
    }

    if (body.categoryId !== null) {
      const cat = await tx.category.findUnique({
        where: { id: body.categoryId },
        select: { id: true, deletedAt: true, parentId: true },
      });
      if (!cat || cat.deletedAt) {
        throw fieldError('categoryId', 'not_found', 'Category not found');
      }
      if (body.slot === 'home_aisle' && cat.parentId !== null) {
        throw fieldError('categoryId', 'not_department', 'Choose a top-level department');
      }
    }

    if (body.targetKind === 'products' && body.targetProductIds.length > 0) {
      const found = await tx.product.count({
        where: { id: { in: body.targetProductIds }, deletedAt: null },
      });
      if (found !== body.targetProductIds.length) {
        throw fieldError('targetProductIds', 'not_found', 'One or more products were not found');
      }
      if (body.slot === 'home_aisle') {
        const [row] = await tx.$queryRaw<{ outside: number }[]>`
          SELECT count(*)::int AS "outside"
          FROM "catalog"."product" p
          JOIN "catalog"."category" c ON c."id" = p."category_id"
          JOIN "catalog"."category" top ON top."id" = ${body.categoryId}::uuid
          WHERE p."id" = ANY(${body.targetProductIds}::uuid[]) AND NOT c."path" <@ top."path"`;
        if (row && row.outside > 0) {
          throw fieldError(
            'targetProductIds',
            'not_in_department',
            'Choose products of this department',
          );
        }
      }
    }

    return { normalizedUrl };
  }

  /**
   * CM-T43: Enforces per-slot capacity and overlap rules under the slot advisory lock.
   */
  private async assertNoCapacityOrOverlap(
    tx: Prisma.TransactionClient,
    body: SlotItemCreateBody,
    excludeId?: string,
  ): Promise<void> {
    const startsAt = new Date(body.startsAt);
    const endsAt = body.endsAt ? new Date(body.endsAt) : null;

    // Every other item that is on at some moment of these dates.
    const overlapping = await tx.slotItem.findMany({
      where: {
        slot: body.slot,
        ...(excludeId ? { id: { not: excludeId } } : {}),
        ...(endsAt ? { startsAt: { lt: endsAt } } : {}),
        OR: [{ endsAt: null }, { endsAt: { gt: startsAt } }],
      },
      orderBy: [{ position: 'asc' }, { startsAt: 'asc' }],
    });

    // plan/54 SR-T11: one panel per department at a time.
    if (body.slot === 'home_aisle') {
      const same = overlapping.filter((c) => c.categoryId === body.categoryId);
      if (same.length > 0) throw await this.inTheWay(tx, 'SLOT_OVERLAP', same);
    }

    if (isOrderedSlot(body.slot)) {
      // The number of items only goes up at a start, so the starts are the moments to check.
      const starts = [startsAt, ...overlapping.map((c) => c.startsAt).filter((t) => t > startsAt)];
      for (const t of starts) {
        const on = overlapping.filter(
          (c) => c.startsAt <= t && (c.endsAt === null || c.endsAt > t),
        );
        if (on.length >= SLOT_LIMITS[body.slot]) throw await this.inTheWay(tx, 'SLOT_FULL', on);
      }
      return;
    }

    const conflicts = overlapping.filter(
      (c) =>
        c.categoryId === body.categoryId &&
        (body.slot === 'category_banner' ||
          (body.keywords.length === 0 && c.keywords.length === 0) ||
          c.keywords.some((k) => body.keywords.includes(k))),
    );
    if (conflicts.length > 0) throw await this.inTheWay(tx, 'SLOT_OVERLAP', conflicts);
  }

  /** 409 that names the items in the way, so the admin screen can list them. */
  private async inTheWay(
    tx: Prisma.TransactionClient,
    code: 'SLOT_FULL' | 'SLOT_OVERLAP',
    rows: SlotItem[],
  ): Promise<AppError> {
    const ids = (key: 'targetCampaignId' | 'targetCategoryId'): string[] =>
      rows.map((r) => r[key]).filter((id): id is string => id !== null);
    const [campaigns, categories] = await Promise.all([
      tx.platformCampaign.findMany({
        where: { id: { in: ids('targetCampaignId') } },
        select: { id: true, name: true, slug: true },
      }),
      tx.category.findMany({
        where: { id: { in: ids('targetCategoryId') } },
        select: { id: true, nameI18n: true, slug: true },
      }),
    ]);
    const names = new Map([
      ...campaigns.map((c): [string, string] => [
        c.id,
        asLocalizedText(c.name, c.slug).en ?? c.slug,
      ]),
      ...categories.map((c): [string, string] => [
        c.id,
        asLocalizedText(c.nameI18n, c.slug).en ?? c.slug,
      ]),
    ]);
    return new AppError(code, 409, {
      detail: 'Other items are in the way during these dates',
      fields: rows.map((r) => {
        const target = names.get(r.targetCampaignId ?? r.targetCategoryId ?? '') ?? r.id;
        return {
          field: 'slot',
          rule: SLOT_IN_THE_WAY_RULE,
          message: r.title === null ? target : (asLocalizedText(r.title, target).en ?? target),
        };
      }),
    });
  }

  private async toAdminItems(rows: SlotItem[], now: Date): Promise<AdminSlotItem[]> {
    const productIds = [...new Set(rows.flatMap((r) => r.targetProductIds))];
    const [ctx, products, media] = await Promise.all([
      loadSlotVisibilityContext(this.prisma, rows, now),
      this.prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, slug: true, titleI18n: true },
      }),
      this.prisma.mediaAsset.findMany({
        where: {
          ownerType: 'product',
          ownerId: { in: productIds },
          kind: 'image',
          status: 'active',
        },
        select: { ownerId: true, fileKey: true },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      }),
    ]);
    const images = new Map<string, string>();
    for (const m of media) if (!images.has(m.ownerId)) images.set(m.ownerId, m.fileKey);
    const previews = new Map(
      products.map((p) => [
        p.id,
        {
          id: p.id,
          title: asLocalizedText(p.titleI18n, p.slug),
          imageUrl: this.mediaUrl(images.get(p.id) ?? null),
          canShow: ctx.showableProductIds.has(p.id),
        },
      ]),
    );
    return rows.map((r) => this.toAdminItem(r, ctx, previews, now));
  }

  private mediaUrl(key: string | null): string | null {
    return key ? publicMediaUrl(this.env.STORAGE_PUBLIC_BASE_URL, key) : null;
  }

  private toAdminItem(
    row: SlotItem,
    ctx: SlotVisibilityContext,
    previews: ReadonlyMap<string, AdminSlotProduct>,
    now: Date,
  ): AdminSlotItem {
    const images = slotImageKeys(row, ctx);
    const placement = ctx.categories.get(row.categoryId ?? '');
    const targetName = slotTargetName(row, ctx);
    const title = row.title === null ? null : asLocalizedText(row.title, '');
    return {
      id: row.id,
      slot: row.slot,
      position: row.position,
      targetKind: row.targetKind,
      targetCampaignId: row.targetCampaignId,
      targetCategoryId: row.targetCategoryId,
      targetProductIds: row.targetProductIds,
      targetProducts: row.targetProductIds.flatMap((id) => previews.get(id) ?? []),
      targetUrl: row.targetUrl,
      title,
      resolvedTitle: title ?? targetName,
      imageKey: row.imageKey,
      imageUrl: this.mediaUrl(images.desktop),
      imageMobileKey: row.imageMobileKey,
      imageMobileUrl: this.mediaUrl(images.mobile),
      colorToken: aisleColorTokenSchema.safeParse(row.colorToken).data ?? null,
      panelImageKey: row.panelImageKey,
      panelImageUrl: this.mediaUrl(row.panelImageKey),
      categoryId: row.categoryId,
      categoryName: placement ? asLocalizedText(placement.nameI18n, placement.slug) : null,
      keywords: row.keywords,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt?.toISOString() ?? null,
      state:
        row.endsAt !== null && row.endsAt <= now
          ? 'ended'
          : row.startsAt > now
            ? 'scheduled'
            : 'active',
      visibility: evaluateSlotVisibility(row, ctx, now),
      targetName,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async toAdmin(row: SlotItem, now: Date): Promise<AdminSlotItem> {
    const [item] = await this.toAdminItems([row], now);
    if (!item) throw slotNotFound();
    return item;
  }

  async list(query: AdminSlotListQuery, now = new Date()): Promise<AdminSlotListResponse> {
    const stateFilter: Prisma.SlotItemWhereInput =
      query.state === 'ended'
        ? { endsAt: { lte: now } }
        : query.state === 'scheduled'
          ? { startsAt: { gt: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] }
          : { startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] };

    const rows = await this.prisma.slotItem.findMany({
      where: {
        slot: query.slot,
        ...stateFilter,
      },
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy:
        query.state === 'ended'
          ? [{ endsAt: 'desc' }, { id: 'desc' }]
          : [{ position: 'asc' }, { startsAt: 'asc' }, { id: 'asc' }],
      take: SLOT_PAGE_SIZE + 1,
    });

    const pageRows = rows.slice(0, SLOT_PAGE_SIZE);
    const nextCursor = rows.length > SLOT_PAGE_SIZE ? (pageRows.at(-1)?.id ?? null) : null;
    return { items: await this.toAdminItems(pageRows, now), nextCursor };
  }

  async create(
    actor: Actor,
    body: SlotItemCreateBody,
    meta: RequestMeta = {},
    now = new Date(),
  ): Promise<AdminSlotItem> {
    await this.assertValidSlotImages(body.imageKey, body.imageMobileKey);
    const panel = await this.panelData(body);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.lockSlot(tx, body.slot);
      const { normalizedUrl } = await this.validateTargetsAndNormalize(tx, body, now);
      await this.assertNoCapacityOrOverlap(tx, body);

      const agg = await tx.slotItem.aggregate({
        where: { slot: body.slot },
        _max: { position: true },
      });
      const position = (agg._max.position ?? -1) + 1;

      const row = await tx.slotItem.create({
        data: {
          slot: body.slot,
          position,
          targetKind: body.targetKind,
          targetCampaignId: body.targetCampaignId,
          targetCategoryId: body.targetCategoryId,
          targetProductIds: body.targetProductIds,
          targetUrl: normalizedUrl,
          title: body.title ?? Prisma.DbNull,
          imageKey: body.imageKey,
          imageMobileKey: body.imageMobileKey,
          ...panel,
          categoryId: body.categoryId,
          keywords: body.keywords,
          startsAt: new Date(body.startsAt),
          endsAt: body.endsAt ? new Date(body.endsAt) : null,
          createdBy: actor.accountId,
        },
      });

      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'slot_item.created',
          targetType: 'slot_item',
          targetId: row.id,
          after: auditView(row),
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return row;
    });

    return this.toAdmin(created, now);
  }

  async update(
    actor: Actor,
    id: string,
    body: SlotItemUpdateBody,
    meta: RequestMeta = {},
    now = new Date(),
  ): Promise<AdminSlotItem> {
    const beforeCheck = await this.prisma.slotItem.findUnique({ where: { id } });
    if (!beforeCheck) throw slotNotFound();
    await this.assertValidSlotImages(body.imageKey, body.imageMobileKey, beforeCheck);
    const panel = await this.panelData(body, beforeCheck);

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockSlot(tx, body.slot);
      const before = await tx.slotItem.findUnique({ where: { id } });
      if (!before) throw slotNotFound();
      if (before.slot !== body.slot) {
        throw fieldError('slot', 'slot_locked', 'Slot type cannot change after creation');
      }
      if (before.updatedAt.toISOString() !== body.expectedUpdatedAt) {
        throw slotConflict();
      }
      if (before.endsAt !== null && before.endsAt <= now) {
        throw slotClosed('Ended slot items are read-only.');
      }

      const { normalizedUrl } = await this.validateTargetsAndNormalize(tx, body, now);
      await this.assertNoCapacityOrOverlap(tx, body, id);

      const row = await tx.slotItem.update({
        where: { id },
        data: {
          targetKind: body.targetKind,
          targetCampaignId: body.targetCampaignId,
          targetCategoryId: body.targetCategoryId,
          targetProductIds: body.targetProductIds,
          targetUrl: normalizedUrl,
          title: body.title ?? Prisma.DbNull,
          imageKey: body.imageKey,
          imageMobileKey: body.imageMobileKey,
          ...panel,
          categoryId: body.categoryId,
          keywords: body.keywords,
          startsAt: new Date(body.startsAt),
          endsAt: body.endsAt ? new Date(body.endsAt) : null,
        },
      });

      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'slot_item.updated',
          targetType: 'slot_item',
          targetId: row.id,
          before: auditView(before),
          after: auditView(row),
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return row;
    });

    return this.toAdmin(updated, now);
  }

  async order(
    actor: Actor,
    body: AdminSlotOrderBody,
    meta: RequestMeta = {},
    now = new Date(),
  ): Promise<{ ordered: number }> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockSlot(tx, body.slot);

      const notEnded = await tx.slotItem.findMany({
        where: {
          slot: body.slot,
          OR: [{ endsAt: null }, { endsAt: { gt: now } }],
        },
        select: { id: true },
      });

      const currentIds = new Set(notEnded.map((r) => r.id));
      const givenIds = new Set(body.itemIds);
      if (
        givenIds.size !== body.itemIds.length ||
        givenIds.size !== currentIds.size ||
        body.itemIds.some((id) => !currentIds.has(id))
      ) {
        throw slotConflict();
      }

      // Raw SQL update keeps updated_at unchanged (CM-T50).
      for (const [i, itemId] of body.itemIds.entries()) {
        await tx.$executeRaw`
          UPDATE "promotion"."slot_item"
          SET "position" = ${i}
          WHERE "id" = ${itemId}::uuid AND "slot" = ${body.slot}::"promotion"."SlotKind"
        `;
      }

      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'slot_item.reordered',
          targetType: 'slot_item',
          targetId: body.slot,
          after: { slot: body.slot, itemIds: body.itemIds },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return { ordered: body.itemIds.length };
    });
  }

  async endNow(
    actor: Actor,
    id: string,
    body: SlotVersionBody,
    meta: RequestMeta = {},
    now = new Date(),
  ): Promise<AdminSlotItem> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const before = await this.lockItem(tx, id);

      if (before.updatedAt.toISOString() !== body.expectedUpdatedAt) {
        throw slotConflict();
      }
      if (before.startsAt >= now || (before.endsAt !== null && before.endsAt <= now)) {
        throw slotClosed('Only active slot items can be ended now.');
      }

      const row = await tx.slotItem.update({
        where: { id },
        data: { endsAt: now },
      });

      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'slot_item.ended',
          targetType: 'slot_item',
          targetId: row.id,
          after: { slot: row.slot, endsAt: now.toISOString() },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return row;
    });

    return this.toAdmin(updated, now);
  }

  async remove(
    actor: Actor,
    id: string,
    meta: RequestMeta = {},
    now = new Date(),
  ): Promise<{ id: string }> {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.lockItem(tx, id);

      if (before.startsAt <= now) {
        throw slotClosed('An item that has started cannot be deleted; end it now instead.');
      }

      await tx.slotItem.delete({ where: { id } });

      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'slot_item.deleted',
          targetType: 'slot_item',
          targetId: id,
          before: auditView(before),
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return { id };
    });
  }
}
