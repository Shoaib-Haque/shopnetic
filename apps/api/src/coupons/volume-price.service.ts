import { Injectable } from '@nestjs/common';
import { Permission, assertCan, type Actor } from '@shopnetic/auth';
import type {
  CreateVolumePriceInput,
  PauseResumeVolumePriceInput,
  PublicVolumePrice,
  UpdateVolumePriceInput,
  VolumePriceListQuery,
  VolumePriceView,
  VolumeProductOption,
  VolumeProductOptionQuery,
} from '@shopnetic/contracts';
import { Prisma, type VolumePrice, type VolumePriceStep } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { writeInventoryOutbox } from '../inventory/inventory-outbox.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadDealProductInfo } from './bogo-deal-loader.js';
import { auditDiff } from './bogo-deal.service.js';
import { CouponService } from './coupon.service.js';
import { loadLiveVolumeRules } from './volume-price-loader.js';

type Row = VolumePrice & { steps: VolumePriceStep[] };
type AuditValue = string | number | boolean | null;

function viewStatus(r: Row, now: Date): VolumePriceView['status'] {
  if (r.endsAt && r.endsAt <= now) return 'ended';
  return r.status === 'paused' ? 'paused' : 'active';
}

function toView(
  r: Row,
  product: { title: string; slug: string } | undefined,
  sellerName: string | null,
  now: Date,
): VolumePriceView {
  const status = viewStatus(r, now);
  return {
    id: r.id,
    sellerId: r.sellerId,
    sellerName,
    productId: r.productId,
    productTitle: product?.title || product?.slug || '(deleted product)',
    productSlug: product?.slug ?? '',
    status,
    scheduled: status === 'active' && r.startsAt !== null && r.startsAt > now,
    pausedBy: r.pausedBy === 'admin' || r.pausedBy === 'seller' ? r.pausedBy : null,
    startsAt: r.startsAt?.toISOString() ?? null,
    endsAt: r.endsAt?.toISOString() ?? null,
    steps: [...r.steps]
      .sort((a, b) => a.minQty - b.minQty)
      .map((s) => ({ minQty: s.minQty, percentBps: s.percentBps })),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/** Audit fields (VP8): what a reader needs, product by title, never ids. */
function auditFields(v: VolumePriceView): Record<string, AuditValue> {
  return {
    product: v.productTitle,
    status: v.status,
    steps: v.steps.map((s) => `${s.minQty}+ ${s.percentBps / 100}%`).join(', '),
    startsAt: v.startsAt,
    endsAt: v.endsAt,
  };
}

function auditMeta(meta: RequestMeta): { ip?: string; correlationId?: string } {
  return {
    ...(meta.ip ? { ip: meta.ip } : {}),
    ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
  };
}

/** plan/34 C5 (VP1–VP11): seller volume prices. */
@Injectable()
export class VolumePriceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly coupons: CouponService,
  ) {}

  // ─── Cart and checkout ───────────────────────────────────────────────────

  getLiveRules(
    pairs: readonly { sellerId: string; productId: string | undefined }[],
    now: Date = new Date(),
  ) {
    return loadLiveVolumeRules(this.prisma, pairs, now);
  }

  // ─── Public (PDP table, VP9) ─────────────────────────────────────────────

  async getPublic(sellerId: string, productId: string): Promise<PublicVolumePrice | null> {
    const [rule] = await loadLiveVolumeRules(this.prisma, [{ sellerId, productId }]);
    if (!rule) return null;
    const row = await this.prisma.volumePrice.findUnique({
      where: { id: rule.id },
      select: { endsAt: true },
    });
    return { sellerId, productId, steps: rule.steps, endsAt: row?.endsAt?.toISOString() ?? null };
  }

  // ─── Admin (CP-D39: see all, pause any) ──────────────────────────────────

  async listAdmin(actor: Actor, query: VolumePriceListQuery) {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.listInternal(query, query.sellerId);
  }

  async getAdmin(actor: Actor, id: string): Promise<VolumePriceView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.viewOf(await this.rowOrThrow(id));
  }

  async pauseAdmin(
    actor: Actor,
    id: string,
    input: PauseResumeVolumePriceInput = {},
    meta: RequestMeta = {},
  ): Promise<VolumePriceView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.setPaused(actor.accountId, null, id, true, input.note, meta);
  }

  async resumeAdmin(
    actor: Actor,
    id: string,
    input: PauseResumeVolumePriceInput = {},
    meta: RequestMeta = {},
  ): Promise<VolumePriceView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.setPaused(actor.accountId, null, id, false, input.note, meta);
  }

  // ─── Seller ──────────────────────────────────────────────────────────────

  async listSeller(actor: Actor, query: VolumePriceListQuery) {
    const seller = await this.coupons.sellerOf(actor, Permission.SELLER_CATALOG_MANAGE);
    return this.listInternal(query, seller.id);
  }

  async getSeller(actor: Actor, id: string): Promise<VolumePriceView> {
    const seller = await this.coupons.sellerOf(actor, Permission.SELLER_CATALOG_MANAGE);
    return this.viewOf(await this.ownRowOrThrow(seller.id, id));
  }

  async createSeller(
    actor: Actor,
    input: CreateVolumePriceInput,
    meta: RequestMeta = {},
  ): Promise<VolumePriceView> {
    const seller = await this.coupons.sellerOf(actor, Permission.SELLER_CATALOG_MANAGE);
    await this.assertSellerProduct(seller.id, input.productId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.volumePrice.create({
          data: {
            sellerId: seller.id,
            productId: input.productId,
            startsAt: input.startsAt ? new Date(input.startsAt) : null,
            endsAt: input.endsAt ? new Date(input.endsAt) : null,
            steps: { create: input.steps.map((s) => ({ ...s })) },
          },
          include: { steps: true },
        });
        await this.reindex(tx, row);
        const view = await this.viewOf(row, tx);
        await this.audit.record(
          {
            actorAccountId: actor.accountId,
            action: 'coupons.volume_price_created',
            targetType: 'volume_price',
            targetId: row.id,
            after: { ...auditFields(view), sellerName: seller.shopName },
            ...auditMeta(meta),
          },
          tx,
        );
        return view;
      });
    } catch (err) {
      throw this.mapUnique(err);
    }
  }

  async updateSeller(
    actor: Actor,
    id: string,
    input: UpdateVolumePriceInput,
    meta: RequestMeta = {},
  ): Promise<VolumePriceView> {
    const seller = await this.coupons.sellerOf(actor, Permission.SELLER_CATALOG_MANAGE);
    const row = await this.ownRowOrThrow(seller.id, id);
    if (row.deletedAt) throw new AppError('NOT_FOUND', 404, { detail: 'Volume price not found' });
    if (row.updatedAt.toISOString() !== input.expectedUpdatedAt) {
      throw AppError.conflict('CONFLICT', 'Volume price was modified by another request');
    }
    const nextStarts =
      input.startsAt === undefined
        ? row.startsAt
        : input.startsAt
          ? new Date(input.startsAt)
          : null;
    const nextEnds =
      input.endsAt === undefined ? row.endsAt : input.endsAt ? new Date(input.endsAt) : null;
    if (nextStarts && nextEnds && nextEnds <= nextStarts) {
      throw new AppError('VALIDATION_ERROR', 422, {
        detail: 'endsAt must be after startsAt',
        extra: { field: 'endsAt' },
      });
    }
    const before = await this.viewOf(row);
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.volumePrice.updateMany({
        where: { id, updatedAt: row.updatedAt, deletedAt: null },
        data: { startsAt: nextStarts, endsAt: nextEnds, updatedAt: new Date() },
      });
      if (res.count === 0) {
        throw AppError.conflict('CONFLICT', 'Volume price was modified by another request');
      }
      if (input.steps) {
        await tx.volumePriceStep.deleteMany({ where: { volumePriceId: id } });
        await tx.volumePriceStep.createMany({
          data: input.steps.map((s) => ({ volumePriceId: id, ...s })),
        });
      }
      const fresh = await tx.volumePrice.findUniqueOrThrow({
        where: { id },
        include: { steps: true },
      });
      await this.reindex(tx, fresh);
      const view = await this.viewOf(fresh, tx);
      const diff = auditDiff(auditFields(before), auditFields(view));
      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'coupons.volume_price_updated',
          targetType: 'volume_price',
          targetId: id,
          before: { product: before.productTitle, ...diff.before },
          after: { product: view.productTitle, ...diff.after },
          ...auditMeta(meta),
        },
        tx,
      );
      return view;
    });
  }

  async pauseSeller(
    actor: Actor,
    id: string,
    input: PauseResumeVolumePriceInput = {},
    meta: RequestMeta = {},
  ): Promise<VolumePriceView> {
    const seller = await this.coupons.sellerOf(actor, Permission.SELLER_CATALOG_MANAGE);
    return this.setPaused(actor.accountId, seller.id, id, true, input.note, meta);
  }

  async resumeSeller(
    actor: Actor,
    id: string,
    input: PauseResumeVolumePriceInput = {},
    meta: RequestMeta = {},
  ): Promise<VolumePriceView> {
    const seller = await this.coupons.sellerOf(actor, Permission.SELLER_CATALOG_MANAGE);
    return this.setPaused(actor.accountId, seller.id, id, false, input.note, meta);
  }

  /** Soft delete (N1); the seller app offers undo through `restoreSeller` (G8). */
  async deleteSeller(actor: Actor, id: string, meta: RequestMeta = {}): Promise<VolumePriceView> {
    const seller = await this.coupons.sellerOf(actor, Permission.SELLER_CATALOG_MANAGE);
    const row = await this.ownRowOrThrow(seller.id, id);
    if (row.deletedAt) return this.viewOf(row);
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const fresh = await tx.volumePrice.update({
        where: { id },
        data: { deletedAt: now, updatedAt: now },
        include: { steps: true },
      });
      await this.reindex(tx, fresh);
      const view = await this.viewOf(fresh, tx);
      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'coupons.volume_price_deleted',
          targetType: 'volume_price',
          targetId: id,
          before: auditFields(view),
          ...auditMeta(meta),
        },
        tx,
      );
      return view;
    });
  }

  async restoreSeller(actor: Actor, id: string, meta: RequestMeta = {}): Promise<VolumePriceView> {
    const seller = await this.coupons.sellerOf(actor, Permission.SELLER_CATALOG_MANAGE);
    const row = await this.ownRowOrThrow(seller.id, id);
    if (!row.deletedAt) return this.viewOf(row);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const fresh = await tx.volumePrice.update({
          where: { id },
          data: { deletedAt: null, updatedAt: new Date() },
          include: { steps: true },
        });
        await this.reindex(tx, fresh);
        const view = await this.viewOf(fresh, tx);
        await this.audit.record(
          {
            actorAccountId: actor.accountId,
            action: 'coupons.volume_price_restored',
            targetType: 'volume_price',
            targetId: id,
            after: auditFields(view),
            ...auditMeta(meta),
          },
          tx,
        );
        return view;
      });
    } catch (err) {
      throw this.mapUnique(err);
    }
  }

  async listSellerProductOptions(
    actor: Actor,
    query: VolumeProductOptionQuery,
  ): Promise<VolumeProductOption[]> {
    const seller = await this.coupons.sellerOf(actor, Permission.SELLER_CATALOG_MANAGE);
    const pattern =
      query.q && query.q.length > 0 ? `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    // The seller's live products without a live rule yet (one rule per product, VP1).
    const rows = await this.prisma.$queryRaw<{ id: string; slug: string; title: string }[]>`
      SELECT DISTINCT p."id", p."slug", COALESCE(p."title_i18n"->>'en', p."slug") AS "title"
      FROM "inventory"."offer" o
      JOIN "catalog"."variant" v ON v."id" = o."variant_id" AND v."deleted_at" IS NULL
      JOIN "catalog"."product" p ON p."id" = v."product_id" AND p."deleted_at" IS NULL
      WHERE o."seller_id" = ${seller.id}::uuid
        AND o."status" = 'active'
        AND o."deleted_at" IS NULL
        AND p."status" = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM "promotion"."volume_price" vp
          WHERE vp."seller_id" = ${seller.id}::uuid AND vp."product_id" = p."id" AND vp."deleted_at" IS NULL
        )
        AND (${pattern}::text IS NULL OR COALESCE(p."title_i18n"->>'en', p."slug") ILIKE ${pattern})
      ORDER BY "title" ASC, p."id" ASC
      LIMIT ${query.limit}
    `;
    return rows.map((r) => ({ productId: r.id, slug: r.slug, title: r.title }));
  }

  // ─── Internals ───────────────────────────────────────────────────────────

  private async rowOrThrow(id: string): Promise<Row> {
    const row = await this.prisma.volumePrice.findUnique({
      where: { id },
      include: { steps: true },
    });
    if (!row) throw new AppError('NOT_FOUND', 404, { detail: 'Volume price not found' });
    return row;
  }

  private async ownRowOrThrow(sellerId: string, id: string): Promise<Row> {
    const row = await this.rowOrThrow(id);
    // Another seller's rule looks like a missing one (no id probing).
    if (row.sellerId !== sellerId) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Volume price not found' });
    }
    return row;
  }

  private async viewOf(
    row: Row,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<VolumePriceView> {
    const [info, sellerName] = await Promise.all([
      loadDealProductInfo(db, [row.productId]),
      this.coupons.sellerNameOf(row.sellerId, db),
    ]);
    return toView(row, info.get(row.productId), sellerName, new Date());
  }

  /** VP2: the product must be live with an active offer of this seller. */
  private async assertSellerProduct(sellerId: string, productId: string): Promise<void> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT p."id"
      FROM "inventory"."offer" o
      JOIN "catalog"."variant" v ON v."id" = o."variant_id" AND v."deleted_at" IS NULL
      JOIN "catalog"."product" p ON p."id" = v."product_id" AND p."deleted_at" IS NULL
      WHERE o."seller_id" = ${sellerId}::uuid
        AND o."status" = 'active'
        AND o."deleted_at" IS NULL
        AND p."id" = ${productId}::uuid
      LIMIT 1
    `;
    if (rows.length === 0) {
      throw new AppError('VALIDATION_ERROR', 422, {
        detail: 'Choose one of your products with an active offer',
        extra: { field: 'productId' },
      });
    }
  }

  private mapUnique(err: unknown): unknown {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return new AppError('VOLUME_PRICE_EXISTS', 409, {
        detail: 'This product already has a volume price',
        extra: { field: 'productId' },
      });
    }
    return err;
  }

  /** VP10: the product's search documents carry the seller's volume %. */
  private async reindex(tx: Prisma.TransactionClient, row: Row): Promise<void> {
    await writeInventoryOutbox(tx, 'product', 'offer.volume_price_changed', row.productId, {
      productId: row.productId,
      sellerId: row.sellerId,
      volumePriceId: row.id,
    });
  }

  private async setPaused(
    actorAccountId: string,
    requiredSellerId: string | null,
    id: string,
    pause: boolean,
    note: string | undefined,
    meta: RequestMeta,
  ): Promise<VolumePriceView> {
    const row =
      requiredSellerId === null
        ? await this.rowOrThrow(id)
        : await this.ownRowOrThrow(requiredSellerId, id);
    if (row.deletedAt) throw new AppError('NOT_FOUND', 404, { detail: 'Volume price not found' });
    const now = new Date();
    if (!pause) {
      if (row.endsAt && row.endsAt <= now) {
        throw new AppError('COUPON_ENDED', 422, {
          detail: 'An ended volume price cannot be resumed',
        });
      }
      if (requiredSellerId !== null && row.pausedBy === 'admin') {
        throw new AppError('COUPON_PAUSED_BY_ADMIN', 403, {
          detail: 'An admin paused this volume price; only an admin can resume it',
        });
      }
    }
    const expectedFrom = pause ? 'active' : 'paused';
    if (row.status !== expectedFrom) {
      throw new AppError('VALIDATION_ERROR', 422, {
        detail: `Volume price must be ${expectedFrom} to ${pause ? 'pause' : 'resume'}`,
      });
    }
    return this.prisma.$transaction(async (tx) => {
      // Conditional on the status read above (no blind overwrite).
      const res = await tx.volumePrice.updateMany({
        where: { id, status: expectedFrom, deletedAt: null },
        data: {
          status: pause ? 'paused' : 'active',
          pausedBy: pause ? (requiredSellerId === null ? 'admin' : 'seller') : null,
          updatedAt: now,
        },
      });
      if (res.count === 0) {
        throw AppError.conflict('CONFLICT', 'Volume price was modified by another request');
      }
      const fresh = await tx.volumePrice.findUniqueOrThrow({
        where: { id },
        include: { steps: true },
      });
      await this.reindex(tx, fresh);
      const view = await this.viewOf(fresh, tx);
      await this.audit.record(
        {
          actorAccountId,
          action: pause ? 'coupons.volume_price_paused' : 'coupons.volume_price_resumed',
          targetType: 'volume_price',
          targetId: id,
          before: { product: view.productTitle, status: row.status },
          after: { product: view.productTitle, status: fresh.status, ...(note ? { note } : {}) },
          ...auditMeta(meta),
        },
        tx,
      );
      return view;
    });
  }

  private async listInternal(query: VolumePriceListQuery, sellerId?: string) {
    const now = new Date();
    const statusFilter: Prisma.VolumePriceWhereInput =
      query.status === 'active'
        ? { status: 'active', OR: [{ endsAt: null }, { endsAt: { gt: now } }] }
        : query.status === 'paused'
          ? { status: 'paused', OR: [{ endsAt: null }, { endsAt: { gt: now } }] }
          : query.status === 'ended'
            ? { endsAt: { lte: now } }
            : {};
    let productFilter: Prisma.VolumePriceWhereInput = {};
    if (query.q && query.q.length > 0) {
      const pattern = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const matches = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT p."id" FROM "catalog"."product" p
        WHERE COALESCE(p."title_i18n"->>'en', p."slug") ILIKE ${pattern} OR p."slug" ILIKE ${pattern}
        LIMIT 500
      `;
      productFilter = { productId: { in: matches.map((m) => m.id) } };
    }
    let cursorFilter: Prisma.VolumePriceWhereInput = {};
    if (query.cursor) {
      const anchor = await this.prisma.volumePrice.findUnique({
        where: { id: query.cursor },
        select: { createdAt: true, id: true },
      });
      if (anchor) {
        cursorFilter = {
          OR: [
            { createdAt: { lt: anchor.createdAt } },
            { createdAt: anchor.createdAt, id: { lt: anchor.id } },
          ],
        };
      }
    }
    const baseWhere: Prisma.VolumePriceWhereInput = {
      deletedAt: null,
      ...(sellerId ? { sellerId } : {}),
      AND: [statusFilter, productFilter],
    };
    const [rows, count] = await Promise.all([
      this.prisma.volumePrice.findMany({
        where: { ...baseWhere, AND: [statusFilter, productFilter, cursorFilter] },
        include: { steps: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      }),
      this.prisma.volumePrice.count({ where: baseWhere }),
    ]);
    const hasMore = rows.length > query.limit;
    const data = hasMore ? rows.slice(0, query.limit) : rows;
    const nextCursor = hasMore ? (data[data.length - 1]?.id ?? null) : null;
    const [info, names] = await Promise.all([
      loadDealProductInfo(
        this.prisma,
        data.map((d) => d.productId),
      ),
      this.coupons.sellerNamesOf(data.map((d) => d.sellerId)),
    ]);
    return {
      data: data.map((d) => toView(d, info.get(d.productId), names.get(d.sellerId) ?? null, now)),
      meta: { nextCursor, count },
    };
  }
}
