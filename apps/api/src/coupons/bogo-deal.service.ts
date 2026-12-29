import { Injectable } from '@nestjs/common';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  BOGO_LOCKED_FIELDS,
  type AdminCreateBogoDealInput,
  type BogoDealListQuery,
  type BogoDealView,
  type BogoProductOption,
  type BogoProductOptionQuery,
  type CouponStatus,
  type OrderDealUseView,
  type PauseResumeBogoDealInput,
  type PublicDealView,
  type SellerCreateBogoDealInput,
  type UpdateBogoDealInput,
} from '@shopnetic/contracts';
import { Prisma, type BogoDeal, type BogoDealProduct } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadDealProductInfo, loadLiveDeals, splitDealLists } from './bogo-deal-loader.js';
import type { AppliedDealResult, BogoDealForEval, DealProductForEval } from './bogo-eval.js';
import { CouponService } from './coupon.service.js';

type DealRow = BogoDeal & { products: BogoDealProduct[] };

function effectiveStatus(d: BogoDeal, now: Date): CouponStatus {
  if (d.status === 'ended' || d.endsAt <= now) return 'ended';
  return d.status;
}

function rewardOf(d: BogoDeal): {
  buyQty: number;
  getQty: number;
  rewardKind: BogoDeal['rewardKind'];
  percentBps: number | null;
  amountMinor: number | null;
} {
  return {
    buyQty: d.buyQty,
    getQty: d.getQty,
    rewardKind: d.rewardKind,
    percentBps: d.percentBps,
    amountMinor: d.amountMinor !== null ? Number(d.amountMinor) : null,
  };
}

function toView(
  d: DealRow,
  info: ReadonlyMap<string, DealProductForEval>,
  sellerName: string | null,
  activeUses: number,
  now: Date = new Date(),
): BogoDealView {
  const lists = splitDealLists(d, info);
  return {
    id: d.id,
    ownerType: d.ownerType === 'platform' ? 'platform' : 'seller',
    sellerId: d.sellerId,
    sellerName,
    name: d.name,
    ...rewardOf(d),
    maxSetsPerOrder: d.maxSetsPerOrder,
    appliesToSaleItems: d.appliesToSaleItems,
    status: effectiveStatus(d, now),
    pausedBy: d.pausedBy === 'admin' || d.pausedBy === 'seller' ? d.pausedBy : null,
    budgetMinor: d.budgetMinor !== null ? Number(d.budgetMinor) : null,
    spentMinor: Number(d.spentMinor),
    hasUses: activeUses > 0,
    startsAt: d.startsAt.toISOString(),
    endsAt: d.endsAt.toISOString(),
    buyProducts: lists.buy,
    getProducts: lists.get,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  };
}

type AuditValue = string | number | boolean | null;

/**
 * The editable terms of a deal as an audit reader sees them: products by title (never raw ids),
 * money in minor units, dates as ISO strings.
 */
export function dealAuditFields(v: BogoDealView): Record<string, AuditValue> {
  const titles = (list: BogoDealView['buyProducts']): string =>
    list.map((p) => p.title || p.slug || '(deleted product)').join(', ');
  return {
    status: v.status,
    sellerName: v.sellerName,
    buyProducts: titles(v.buyProducts),
    getProducts: titles(v.getProducts),
    buyQty: v.buyQty,
    getQty: v.getQty,
    rewardKind: v.rewardKind,
    percentBps: v.percentBps,
    amountMinor: v.amountMinor,
    maxSetsPerOrder: v.maxSetsPerOrder,
    appliesToSaleItems: v.appliesToSaleItems,
    budgetMinor: v.budgetMinor,
    startsAt: v.startsAt,
    endsAt: v.endsAt,
  };
}

/** Only the fields that changed, on both sides. */
export function auditDiff(
  before: Record<string, AuditValue>,
  after: Record<string, AuditValue>,
): { before: Record<string, AuditValue>; after: Record<string, AuditValue> } {
  const changedBefore: Record<string, AuditValue> = {};
  const changedAfter: Record<string, AuditValue> = {};
  for (const key of Object.keys(after)) {
    if (before[key] === after[key]) continue;
    changedBefore[key] = before[key] ?? null;
    changedAfter[key] = after[key] ?? null;
  }
  return { before: changedBefore, after: changedAfter };
}

function auditMeta(meta: RequestMeta): { ip?: string; correlationId?: string } {
  return {
    ...(meta.ip ? { ip: meta.ip } : {}),
    ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
  };
}

@Injectable()
export class BogoDealService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly coupons: CouponService,
  ) {}

  // ─── Evaluation & placement (BG6) ────────────────────────────────────────

  async getLiveDealsForEval(
    sellerIds: readonly string[],
    now: Date = new Date(),
  ): Promise<BogoDealForEval[]> {
    return loadLiveDeals(this.prisma, sellerIds, now);
  }

  /**
   * BG6: inside the placeOrder tx, after coupons and spend tiers are locked, lock each applied
   * deal FOR UPDATE in id order, re-check status, dates and budget, insert one bogo_deal_use
   * for the deal's parcel and add to spent_minor. The deal ends when the budget left is below
   * one set's saving (the order's saving divided by its sets). Any mismatch: 409 PROMOTION_CHANGED.
   */
  async recordAtPlacement(
    tx: Prisma.TransactionClient,
    orderId: string,
    accountId: string,
    appliedDeals: readonly AppliedDealResult[],
    subOrderIdBySeller: ReadonlyMap<string, string>,
    now: Date = new Date(),
  ): Promise<void> {
    const ordered = [...appliedDeals]
      .filter((a) => a.discountMinor > 0n)
      .sort((a, b) => (a.deal.id < b.deal.id ? -1 : a.deal.id > b.deal.id ? 1 : 0));

    for (const applied of ordered) {
      await tx.$queryRaw`
        SELECT "id" FROM "promotion"."bogo_deal" WHERE "id" = ${applied.deal.id}::uuid FOR UPDATE
      `;
      const deal = await tx.bogoDeal.findUnique({ where: { id: applied.deal.id } });
      if (
        !deal ||
        deal.status !== 'active' ||
        now < deal.startsAt ||
        now >= deal.endsAt ||
        (deal.budgetMinor !== null && deal.spentMinor + applied.discountMinor > deal.budgetMinor)
      ) {
        throw new AppError('PROMOTION_CHANGED', 409, {
          detail: 'A buy X get Y deal changed or its budget is used up',
        });
      }

      const subOrderId = subOrderIdBySeller.get(deal.sellerId);
      if (!subOrderId) {
        throw new AppError('PROMOTION_CHANGED', 409, {
          detail: 'A buy X get Y deal no longer matches the order',
        });
      }
      await tx.bogoDealUse.create({
        data: {
          dealId: deal.id,
          orderId,
          subOrderId,
          accountId,
          sets: applied.sets,
          discountMinor: applied.discountMinor,
        },
      });

      const nextSpent = deal.spentMinor + applied.discountMinor;
      const perSet = applied.discountMinor / BigInt(applied.sets);
      const ended =
        deal.budgetMinor !== null &&
        (deal.budgetMinor > nextSpent ? deal.budgetMinor - nextSpent : 0n) < perSet;
      await tx.$executeRaw`
        UPDATE "promotion"."bogo_deal"
        SET "spent_minor" = ${nextSpent},
            "status"      = ${ended ? 'ended' : 'active'}::"promotion"."CouponStatus"
        WHERE "id" = ${deal.id}::uuid
      `;
    }
  }

  async getOrderDeals(orderId: string): Promise<OrderDealUseView[]> {
    return this.dealUsesWhere({ orderId });
  }

  async getSubOrderDeals(subOrderId: string): Promise<OrderDealUseView[]> {
    return this.dealUsesWhere({ subOrderId });
  }

  private async dealUsesWhere(where: Prisma.BogoDealUseWhereInput): Promise<OrderDealUseView[]> {
    const uses = await this.prisma.bogoDealUse.findMany({
      where,
      include: { deal: true },
      orderBy: { createdAt: 'asc' },
    });
    if (uses.length === 0) return [];
    const names = await this.coupons.sellerNamesOf(uses.map((u) => u.deal.sellerId));
    const grouped = new Map<string, OrderDealUseView>();
    for (const u of uses) {
      const cur = grouped.get(u.dealId);
      if (cur) {
        cur.sets += u.sets;
        cur.discountMinor += Number(u.discountMinor);
        continue;
      }
      grouped.set(u.dealId, {
        dealId: u.dealId,
        name: u.deal.name,
        ownerType: u.deal.ownerType === 'platform' ? 'platform' : 'seller',
        sellerId: u.deal.sellerId,
        sellerName: names.get(u.deal.sellerId) ?? null,
        ...rewardOf(u.deal),
        sets: u.sets,
        discountMinor: Number(u.discountMinor),
      });
    }
    return [...grouped.values()];
  }

  // ─── Admin (BG10, BG12) ──────────────────────────────────────────────────

  async listAdminDeals(
    actor: Actor,
    query: BogoDealListQuery,
  ): Promise<{ data: BogoDealView[]; meta: { nextCursor: string | null; count: number } }> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.listInternal(query);
  }

  async getAdminDeal(actor: Actor, id: string): Promise<BogoDealView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.viewOf(await this.rowOrThrow(id));
  }

  async createAdminDeal(
    actor: Actor,
    input: AdminCreateBogoDealInput,
    meta: RequestMeta = {},
  ): Promise<BogoDealView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    await this.assertApprovedSeller(input.sellerId);
    return this.createInternal(actor.accountId, 'platform', input.sellerId, input, meta);
  }

  async updateAdminDeal(
    actor: Actor,
    id: string,
    input: UpdateBogoDealInput,
    meta: RequestMeta = {},
  ): Promise<BogoDealView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    if (input.sellerId !== undefined) await this.assertApprovedSeller(input.sellerId);
    return this.updateInternal(actor.accountId, null, id, input, meta);
  }

  async pauseAdminDeal(
    actor: Actor,
    id: string,
    input: PauseResumeBogoDealInput = {},
    meta: RequestMeta = {},
  ): Promise<BogoDealView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.setPausedInternal(actor.accountId, null, id, true, input.note, meta);
  }

  async resumeAdminDeal(
    actor: Actor,
    id: string,
    input: PauseResumeBogoDealInput = {},
    meta: RequestMeta = {},
  ): Promise<BogoDealView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.setPausedInternal(actor.accountId, null, id, false, input.note, meta);
  }

  async listAdminProductOptions(
    actor: Actor,
    query: BogoProductOptionQuery,
  ): Promise<BogoProductOption[]> {
    assertCan(actor, Permission.COUPON_MANAGE);
    if (!query.sellerId) return [];
    return this.productOptions(query.sellerId, query.q, query.limit);
  }

  // ─── Seller (BG10, BG12) ─────────────────────────────────────────────────

  async listSellerDeals(
    actor: Actor,
    query: BogoDealListQuery,
  ): Promise<{ data: BogoDealView[]; meta: { nextCursor: string | null; count: number } }> {
    const seller = await this.coupons.sellerOf(actor);
    return this.listInternal(query, seller.id);
  }

  async getSellerDeal(actor: Actor, id: string): Promise<BogoDealView> {
    const seller = await this.coupons.sellerOf(actor);
    const row = await this.rowOrThrow(id);
    if (row.sellerId !== seller.id) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Deal not found' });
    }
    return this.viewOf(row);
  }

  async createSellerDeal(
    actor: Actor,
    input: SellerCreateBogoDealInput,
    meta: RequestMeta = {},
  ): Promise<BogoDealView> {
    const seller = await this.coupons.sellerOf(actor);
    return this.createInternal(actor.accountId, 'seller', seller.id, input, meta);
  }

  async updateSellerDeal(
    actor: Actor,
    id: string,
    input: UpdateBogoDealInput,
    meta: RequestMeta = {},
  ): Promise<BogoDealView> {
    const seller = await this.coupons.sellerOf(actor);
    if (input.sellerId !== undefined && input.sellerId !== seller.id) {
      throw new AppError('FORBIDDEN', 403, { detail: 'A seller deal stays on your own shop' });
    }
    return this.updateInternal(actor.accountId, seller.id, id, input, meta);
  }

  async pauseSellerDeal(
    actor: Actor,
    id: string,
    input: PauseResumeBogoDealInput = {},
    meta: RequestMeta = {},
  ): Promise<BogoDealView> {
    const seller = await this.coupons.sellerOf(actor);
    return this.setPausedInternal(actor.accountId, seller.id, id, true, input.note, meta);
  }

  async resumeSellerDeal(
    actor: Actor,
    id: string,
    input: PauseResumeBogoDealInput = {},
    meta: RequestMeta = {},
  ): Promise<BogoDealView> {
    const seller = await this.coupons.sellerOf(actor);
    return this.setPausedInternal(actor.accountId, seller.id, id, false, input.note, meta);
  }

  async listSellerProductOptions(
    actor: Actor,
    query: BogoProductOptionQuery,
  ): Promise<BogoProductOption[]> {
    const seller = await this.coupons.sellerOf(actor);
    return this.productOptions(seller.id, query.q, query.limit);
  }

  // ─── Public badges (BG12, BG13) ──────────────────────────────────────────

  /**
   * Live deals with budget left. With `productId`, only deals whose buy list holds the
   * product (the PDP badge); with `sellerId`, that seller's deals (the shop page badge).
   */
  async listPublicDeals(filter: {
    sellerId?: string;
    productId?: string;
  }): Promise<PublicDealView[]> {
    const now = new Date();
    const rows = await this.prisma.bogoDeal.findMany({
      where: {
        status: 'active',
        startsAt: { lte: now },
        endsAt: { gt: now },
        ...(filter.sellerId ? { sellerId: filter.sellerId } : {}),
        ...(filter.productId
          ? { products: { some: { productId: filter.productId, role: 'buy' } } }
          : {}),
      },
      include: { products: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });
    const live = rows.filter((d) => d.budgetMinor === null || d.budgetMinor > d.spentMinor);
    const info = await loadDealProductInfo(
      this.prisma,
      live.flatMap((d) => d.products.map((p) => p.productId)),
    );
    return live.map((d) => {
      const lists = splitDealLists(d, info);
      const buyIds = lists.buy.map((p) => p.productId);
      const getIds = lists.get.map((p) => p.productId);
      const sameLists =
        getIds.length === buyIds.length && getIds.every((id) => buyIds.includes(id));
      return {
        id: d.id,
        ownerType: d.ownerType === 'platform' ? 'platform' : 'seller',
        sellerId: d.sellerId,
        name: d.name,
        ...rewardOf(d),
        appliesToSaleItems: d.appliesToSaleItems,
        buyProductIds: buyIds,
        getProductIds: getIds,
        getProductTitle: sameLists ? null : (lists.get[0]?.title ?? null),
        endsAt: d.endsAt.toISOString(),
      };
    });
  }

  // ─── Internals ───────────────────────────────────────────────────────────

  private async rowOrThrow(
    id: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<DealRow> {
    const row = await db.bogoDeal.findUnique({
      where: { id },
      include: { products: true },
    });
    if (!row) throw new AppError('NOT_FOUND', 404, { detail: 'Deal not found' });
    return row;
  }

  private async activeUseCount(
    dealId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<number> {
    return db.bogoDealUse.count({ where: { dealId, reversedAt: null } });
  }

  private async viewOf(
    row: DealRow,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<BogoDealView> {
    const [info, sellerName, uses] = await Promise.all([
      loadDealProductInfo(
        db,
        row.products.map((p) => p.productId),
      ),
      this.coupons.sellerNameOf(row.sellerId, db),
      this.activeUseCount(row.id, db),
    ]);
    return toView(row, info, sellerName, uses);
  }

  private async assertApprovedSeller(sellerId: string): Promise<void> {
    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
      select: { status: true, deletedAt: true },
    });
    if (!seller || seller.deletedAt || seller.status !== 'approved') {
      throw new AppError('VALIDATION_ERROR', 422, {
        detail: 'Choose an approved seller',
        extra: { field: 'sellerId' },
      });
    }
  }

  /** The seller's live products: active product with an active offer from that seller. */
  private async productOptions(
    sellerId: string,
    q: string | undefined,
    limit: number,
  ): Promise<BogoProductOption[]> {
    const pattern = q && q.length > 0 ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const rows = await this.prisma.$queryRaw<{ id: string; slug: string; title: string }[]>`
      SELECT DISTINCT p."id", p."slug", COALESCE(p."title_i18n"->>'en', p."slug") AS "title"
      FROM "inventory"."offer" o
      JOIN "catalog"."variant" v ON v."id" = o."variant_id" AND v."deleted_at" IS NULL
      JOIN "catalog"."product" p ON p."id" = v."product_id" AND p."deleted_at" IS NULL
      WHERE o."seller_id" = ${sellerId}::uuid
        AND o."status" = 'active'
        AND o."deleted_at" IS NULL
        AND p."status" = 'active'
        AND (${pattern}::text IS NULL OR COALESCE(p."title_i18n"->>'en', p."slug") ILIKE ${pattern})
      ORDER BY "title" ASC, p."id" ASC
      LIMIT ${limit}
    `;
    return rows.map((r) => ({ productId: r.id, slug: r.slug, title: r.title }));
  }

  /** BG10: every product in both lists must be live and sold (active offer) by the deal's seller. */
  private async assertSellerProducts(
    sellerId: string,
    productIds: readonly string[],
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const ids = [...new Set(productIds)];
    const rows = await db.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT p."id"
      FROM "inventory"."offer" o
      JOIN "catalog"."variant" v ON v."id" = o."variant_id" AND v."deleted_at" IS NULL
      JOIN "catalog"."product" p ON p."id" = v."product_id" AND p."deleted_at" IS NULL
      WHERE o."seller_id" = ${sellerId}::uuid
        AND o."status" = 'active'
        AND o."deleted_at" IS NULL
        AND p."id" = ANY(${ids}::uuid[])
    `;
    const found = new Set(rows.map((r) => r.id));
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new AppError('VALIDATION_ERROR', 422, {
        detail: 'Every product must have an active offer from this seller',
        extra: { field: 'products', productIds: missing },
      });
    }
  }

  private async createInternal(
    actorAccountId: string,
    ownerType: 'platform' | 'seller',
    sellerId: string,
    input: AdminCreateBogoDealInput | SellerCreateBogoDealInput,
    meta: RequestMeta,
  ): Promise<BogoDealView> {
    await this.assertSellerProducts(sellerId, [...input.buyProductIds, ...input.getProductIds]);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.bogoDeal.create({
        data: {
          ownerType,
          sellerId,
          name: input.name,
          buyQty: input.buyQty,
          getQty: input.getQty,
          rewardKind: input.rewardKind,
          percentBps: input.rewardKind === 'percent' ? (input.percentBps ?? null) : null,
          amountMinor:
            input.rewardKind === 'fixed' && input.amountMinor != null
              ? BigInt(input.amountMinor)
              : null,
          maxSetsPerOrder: input.maxSetsPerOrder ?? null,
          appliesToSaleItems: input.appliesToSaleItems,
          budgetMinor: input.budgetMinor !== undefined ? BigInt(input.budgetMinor) : null,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
          products: {
            create: [
              ...input.buyProductIds.map((productId) => ({ productId, role: 'buy' as const })),
              ...input.getProductIds.map((productId) => ({ productId, role: 'get' as const })),
            ],
          },
        },
        include: { products: true },
      });
      const view = await this.viewOf(row, tx);
      await this.audit.record(
        {
          actorAccountId,
          action: 'coupons.bogo_deal_created',
          targetType: 'bogo_deal',
          targetId: row.id,
          after: {
            name: row.name,
            ownerType: row.ownerType,
            sellerName: view.sellerName,
            status: row.status,
          },
          ...auditMeta(meta),
        },
        tx,
      );
      return view;
    });
  }

  private async updateInternal(
    actorAccountId: string,
    requiredSellerId: string | null,
    dealId: string,
    input: UpdateBogoDealInput,
    meta: RequestMeta,
  ): Promise<BogoDealView> {
    return this.prisma.$transaction(async (tx) => {
      // Orders count up on this row without changing its version: read it under the lock.
      await tx.$queryRaw`SELECT "id" FROM "promotion"."bogo_deal" WHERE "id" = ${dealId}::uuid FOR UPDATE`;
      const deal = await this.rowOrThrow(dealId, tx);
      if (
        requiredSellerId !== null &&
        (deal.sellerId !== requiredSellerId || deal.ownerType !== 'seller')
      ) {
        throw new AppError('FORBIDDEN', 403, { detail: 'You can only update your own deals' });
      }
      const beforeView = await this.viewOf(deal, tx);
      if (deal.updatedAt.toISOString() !== input.expectedUpdatedAt) {
        throw AppError.conflict('CONFLICT', 'Deal was modified by another request');
      }

      // BG10 / BG14b: only an active (non-reversed) use locks the deal's terms.
      const locked = (await this.activeUseCount(dealId, tx)) > 0;
      if (locked) {
        for (const field of BOGO_LOCKED_FIELDS) {
          if (input[field] !== undefined) {
            throw new AppError('VALIDATION_ERROR', 422, {
              detail: `Field '${field}' cannot be changed after the deal has been used`,
              extra: { field },
            });
          }
        }
      }

      if (input.budgetMinor != null && BigInt(input.budgetMinor) < deal.spentMinor) {
        throw new AppError('VALIDATION_ERROR', 422, {
          detail: 'budgetMinor cannot be less than spentMinor',
          extra: { field: 'budgetMinor' },
        });
      }
      const nextStartsAt = input.startsAt ? new Date(input.startsAt) : deal.startsAt;
      const nextEndsAt = input.endsAt ? new Date(input.endsAt) : deal.endsAt;
      if (nextEndsAt <= nextStartsAt) {
        throw new AppError('VALIDATION_ERROR', 422, {
          detail: 'endsAt must be after startsAt',
          extra: { field: 'endsAt' },
        });
      }

      // The reward fields are checked together, as the DB CHECK does.
      const nextKind = input.rewardKind ?? deal.rewardKind;
      const nextPercent =
        nextKind === 'percent'
          ? input.percentBps !== undefined
            ? input.percentBps
            : deal.percentBps
          : null;
      const nextAmount =
        nextKind === 'fixed'
          ? input.amountMinor !== undefined
            ? input.amountMinor === null
              ? null
              : BigInt(input.amountMinor)
            : deal.amountMinor
          : null;
      if (
        (nextKind === 'percent' && nextPercent === null) ||
        (nextKind === 'fixed' && nextAmount === null)
      ) {
        throw new AppError('VALIDATION_ERROR', 422, {
          detail: 'The reward needs its % or $ amount',
          extra: { field: nextKind === 'percent' ? 'percentBps' : 'amountMinor' },
        });
      }

      const nextSellerId = input.sellerId ?? deal.sellerId;
      const lists = {
        buy:
          input.buyProductIds ??
          deal.products.filter((p) => p.role === 'buy').map((p) => p.productId),
        get:
          input.getProductIds ??
          deal.products.filter((p) => p.role === 'get').map((p) => p.productId),
      };
      if (
        input.sellerId !== undefined ||
        input.buyProductIds !== undefined ||
        input.getProductIds !== undefined
      ) {
        await this.assertSellerProducts(nextSellerId, [...lists.buy, ...lists.get], tx);
      }

      const now = new Date();
      const reopen = await this.reopensOnBudget(tx, deal, input, nextEndsAt, now);
      const res = await tx.bogoDeal.updateMany({
        where: { id: dealId, updatedAt: deal.updatedAt },
        data: {
          ...(reopen ? { status: 'active' as const } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.endsAt !== undefined ? { endsAt: nextEndsAt } : {}),
          ...(input.budgetMinor !== undefined
            ? { budgetMinor: input.budgetMinor === null ? null : BigInt(input.budgetMinor) }
            : {}),
          ...(input.maxSetsPerOrder !== undefined
            ? { maxSetsPerOrder: input.maxSetsPerOrder }
            : {}),
          ...(locked
            ? {}
            : {
                sellerId: nextSellerId,
                ...(input.buyQty !== undefined ? { buyQty: input.buyQty } : {}),
                ...(input.getQty !== undefined ? { getQty: input.getQty } : {}),
                rewardKind: nextKind,
                percentBps: nextPercent,
                amountMinor: nextAmount,
                ...(input.appliesToSaleItems !== undefined
                  ? { appliesToSaleItems: input.appliesToSaleItems }
                  : {}),
                ...(input.startsAt !== undefined ? { startsAt: nextStartsAt } : {}),
              }),
          updatedAt: now,
        },
      });
      if (res.count === 0) {
        throw AppError.conflict('CONFLICT', 'Deal was modified by another request');
      }
      if (!locked && (input.buyProductIds !== undefined || input.getProductIds !== undefined)) {
        await tx.bogoDealProduct.deleteMany({ where: { dealId } });
        await tx.bogoDealProduct.createMany({
          data: [
            ...lists.buy.map((productId) => ({ dealId, productId, role: 'buy' as const })),
            ...lists.get.map((productId) => ({ dealId, productId, role: 'get' as const })),
          ],
        });
      }
      const updated = await this.rowOrThrow(dealId, tx);

      const view = await this.viewOf(updated, tx);
      const diff = auditDiff(dealAuditFields(beforeView), dealAuditFields(view));
      await this.audit.record(
        {
          actorAccountId,
          action: 'coupons.bogo_deal_updated',
          targetType: 'bogo_deal',
          targetId: dealId,
          before: { name: deal.name, ...diff.before },
          after: { name: updated.name, ...diff.after },
          ...auditMeta(meta),
        },
        tx,
      );
      return view;
    });
  }

  /**
   * Only a used-up budget sets a deal to `ended` (BG10). Raising or removing the budget reopens it
   * while it is inside its dates and the budget left pays one more set: the saving per set of its
   * latest use, the same measure placement and cancel use (BG9).
   */
  private async reopensOnBudget(
    tx: Prisma.TransactionClient,
    deal: DealRow,
    input: UpdateBogoDealInput,
    nextEndsAt: Date,
    now: Date,
  ): Promise<boolean> {
    if (deal.status !== 'ended' || input.budgetMinor === undefined || nextEndsAt <= now) {
      return false;
    }
    if (input.budgetMinor === null) return true;
    const last = await tx.bogoDealUse.findFirst({
      where: { dealId: deal.id },
      orderBy: { createdAt: 'desc' },
    });
    const perSet = last ? last.discountMinor / BigInt(Math.max(1, last.sets)) : 1n;
    return BigInt(input.budgetMinor) - deal.spentMinor >= perSet;
  }

  private async setPausedInternal(
    actorAccountId: string,
    requiredSellerId: string | null,
    dealId: string,
    pause: boolean,
    note: string | undefined,
    meta: RequestMeta,
  ): Promise<BogoDealView> {
    return this.prisma.$transaction(async (tx) => {
      // Orders count up on this row without changing its version: read it under the lock.
      await tx.$queryRaw`SELECT "id" FROM "promotion"."bogo_deal" WHERE "id" = ${dealId}::uuid FOR UPDATE`;
      const deal = await this.rowOrThrow(dealId, tx);
      if (
        requiredSellerId !== null &&
        (deal.sellerId !== requiredSellerId || deal.ownerType !== 'seller')
      ) {
        throw new AppError('FORBIDDEN', 403, { detail: 'You can only manage your own deals' });
      }
      const now = new Date();
      if (!pause) {
        if (deal.endsAt <= now || deal.status === 'ended') {
          throw new AppError('COUPON_ENDED', 422, { detail: 'An ended deal cannot be resumed' });
        }
        if (requiredSellerId !== null && deal.pausedBy === 'admin') {
          throw new AppError('COUPON_PAUSED_BY_ADMIN', 403, {
            detail: 'An admin paused this deal; only an admin can resume it',
          });
        }
      }
      const expectedFrom = pause ? 'active' : 'paused';
      if (deal.status !== expectedFrom) {
        throw new AppError('VALIDATION_ERROR', 422, {
          detail: `Deal must be ${expectedFrom} to ${pause ? 'pause' : 'resume'}`,
        });
      }
      // Conditional on the status read above: a placement that ends the deal in between wins, and
      // this request gets a 409 instead of writing "paused" over "ended".
      const res = await tx.bogoDeal.updateMany({
        where: { id: dealId, status: expectedFrom },
        data: {
          status: pause ? 'paused' : 'active',
          pausedBy: pause ? (requiredSellerId === null ? 'admin' : 'seller') : null,
          updatedAt: now,
        },
      });
      if (res.count === 0) {
        throw AppError.conflict('CONFLICT', 'Deal was modified by another request');
      }
      const updated = await this.rowOrThrow(dealId, tx);
      const view = await this.viewOf(updated, tx);
      await this.audit.record(
        {
          actorAccountId,
          action: pause ? 'coupons.bogo_deal_paused' : 'coupons.bogo_deal_resumed',
          targetType: 'bogo_deal',
          targetId: dealId,
          before: { name: deal.name, status: deal.status },
          after: { name: updated.name, status: updated.status, ...(note ? { note } : {}) },
          ...auditMeta(meta),
        },
        tx,
      );
      return view;
    });
  }

  private async listInternal(
    query: BogoDealListQuery,
    sellerId?: string,
  ): Promise<{ data: BogoDealView[]; meta: { nextCursor: string | null; count: number } }> {
    const now = new Date();
    const statusFilter: Prisma.BogoDealWhereInput =
      query.status === 'active'
        ? { status: 'active', endsAt: { gt: now } }
        : query.status === 'paused'
          ? { status: 'paused', endsAt: { gt: now } }
          : query.status === 'ended'
            ? { OR: [{ status: 'ended' }, { endsAt: { lte: now } }] }
            : {};
    const searchFilter: Prisma.BogoDealWhereInput =
      query.q && query.q.length > 0 ? { name: { contains: query.q, mode: 'insensitive' } } : {};

    let cursorFilter: Prisma.BogoDealWhereInput = {};
    if (query.cursor) {
      const anchor = await this.prisma.bogoDeal.findUnique({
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

    const baseWhere: Prisma.BogoDealWhereInput = {
      ...(query.ownerType ? { ownerType: query.ownerType } : {}),
      ...(sellerId ? { sellerId } : {}),
      AND: [statusFilter, searchFilter],
    };
    const [rows, count] = await Promise.all([
      this.prisma.bogoDeal.findMany({
        where: { ...baseWhere, AND: [statusFilter, searchFilter, cursorFilter] },
        include: { products: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      }),
      this.prisma.bogoDeal.count({ where: baseWhere }),
    ]);
    const hasMore = rows.length > query.limit;
    const data = hasMore ? rows.slice(0, query.limit) : rows;
    const nextCursor = hasMore ? (data[data.length - 1]?.id ?? null) : null;

    const [info, names, useCounts] = await Promise.all([
      loadDealProductInfo(
        this.prisma,
        data.flatMap((d) => d.products.map((p) => p.productId)),
      ),
      this.coupons.sellerNamesOf(data.map((d) => d.sellerId)),
      this.prisma.bogoDealUse.groupBy({
        by: ['dealId'],
        where: { dealId: { in: data.map((d) => d.id) }, reversedAt: null },
        _count: { _all: true },
      }),
    ]);
    const usesByDeal = new Map(useCounts.map((u) => [u.dealId, u._count._all]));
    return {
      data: data.map((d) =>
        toView(d, info, names.get(d.sellerId) ?? null, usesByDeal.get(d.id) ?? 0, now),
      ),
      meta: { nextCursor, count },
    };
  }
}
