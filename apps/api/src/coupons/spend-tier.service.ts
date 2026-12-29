import { Injectable } from '@nestjs/common';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  type AdminCreateSpendTierInput,
  type CouponStatus,
  type OrderSpendTierUseView,
  type PauseResumeSpendTierInput,
  type PublicSpendTierView,
  type SellerCreateSpendTierInput,
  type SpendTierListQuery,
  type SpendTierView,
  type UpdateSpendTierInput,
} from '@shopnetic/contracts';
import type { Prisma, SpendTier, SpendTierStep } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AppliedSpendTierResult, SpendTierForEval } from './coupon-eval.js';
import { CouponService } from './coupon.service.js';
import { loadLiveSpendTiers, sortedSteps } from './spend-tier-loader.js';

/** `_count.uses` counts only active (non-reversed) uses: a fully cancelled order does not lock the tier (BG14b). */
type SpendTierWithSteps = SpendTier & {
  steps: SpendTierStep[];
  _count?: { uses: number };
};

function effectiveStatus(t: SpendTier, now: Date): CouponStatus {
  if (t.status === 'ended' || t.endsAt <= now) return 'ended';
  return t.status;
}

function toSpendTierView(
  t: SpendTierWithSteps,
  sellerName: string | null = null,
  now: Date = new Date(),
): SpendTierView {
  return {
    id: t.id,
    ownerType: t.ownerType === 'platform' ? 'platform' : 'seller',
    sellerId: t.sellerId,
    sellerName,
    name: t.name,
    appliesToSaleItems: t.appliesToSaleItems,
    status: effectiveStatus(t, now),
    pausedBy: t.pausedBy === 'admin' || t.pausedBy === 'seller' ? t.pausedBy : null,
    budgetMinor: t.budgetMinor !== null ? Number(t.budgetMinor) : null,
    spentMinor: Number(t.spentMinor),
    hasUses: (t._count?.uses ?? 0) > 0,
    startsAt: t.startsAt.toISOString(),
    endsAt: t.endsAt.toISOString(),
    steps: sortedSteps(t.steps).map((s) => ({
      id: s.id,
      thresholdMinor: Number(s.thresholdMinor),
      saveMinor: Number(s.saveMinor),
    })),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

@Injectable()
export class SpendTierService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly coupons: CouponService,
  ) {}

  // ─── Evaluation & Placement (ST4–ST8) ────────────────────────────────────

  async getLiveTiersForEval(
    sellerIds?: readonly string[],
    now: Date = new Date(),
  ): Promise<SpendTierForEval[]> {
    return loadLiveSpendTiers(this.prisma, sellerIds, now);
  }

  /**
   * ST8: Inside placeOrder tx (called after coupon rows are locked), lock each applied tier
   * in id-asc order, re-check status/dates/budget, insert spend_tier_use rows per touched parcel,
   * and add discountMinor to spent_minor (marking ended if no step fits any more).
   */
  async recordAtPlacement(
    tx: Prisma.TransactionClient,
    orderId: string,
    accountId: string,
    appliedTiers: readonly AppliedSpendTierResult[],
    subOrderIdBySeller: ReadonlyMap<string, string>,
    now: Date = new Date(),
  ): Promise<void> {
    if (appliedTiers.length === 0) return;

    const ordered = [...appliedTiers].sort((a, b) =>
      a.tierId < b.tierId ? -1 : a.tierId > b.tierId ? 1 : 0,
    );

    for (const applied of ordered) {
      if (applied.discountMinor <= 0n) continue;

      await tx.$queryRaw`
        SELECT "id" FROM "promotion"."spend_tier" WHERE "id" = ${applied.tierId}::uuid FOR UPDATE
      `;
      const tier = await tx.spendTier.findUnique({
        where: { id: applied.tierId },
        include: { steps: true },
      });

      if (
        !tier ||
        tier.status !== 'active' ||
        now < tier.startsAt ||
        now >= tier.endsAt ||
        (tier.budgetMinor !== null && tier.spentMinor + applied.discountMinor > tier.budgetMinor)
      ) {
        throw new AppError('PROMOTION_CHANGED', 409, {
          detail: 'Spend tier promotion changed or budget exhausted',
        });
      }

      for (const [sellerId, parcelDiscount] of applied.perSellerMinor.entries()) {
        if (parcelDiscount <= 0n) continue;
        const subOrderId = subOrderIdBySeller.get(sellerId);
        if (!subOrderId) continue;
        await tx.spendTierUse.create({
          data: {
            tierId: tier.id,
            orderId,
            subOrderId,
            accountId,
            discountMinor: parcelDiscount,
          },
        });
      }

      const nextSpent = tier.spentMinor + applied.discountMinor;
      const budgetRemaining =
        tier.budgetMinor !== null
          ? tier.budgetMinor > nextSpent
            ? tier.budgetMinor - nextSpent
            : 0n
          : null;
      const noStepFits =
        budgetRemaining !== null && !tier.steps.some((s) => s.saveMinor <= budgetRemaining);

      await tx.$executeRaw`
        UPDATE "promotion"."spend_tier"
        SET "spent_minor" = ${nextSpent},
            "status"      = ${noStepFits ? 'ended' : 'active'}::"promotion"."CouponStatus"
        WHERE "id" = ${tier.id}::uuid
      `;
    }
  }

  async getOrderSpendTiers(orderId: string): Promise<OrderSpendTierUseView[]> {
    const uses = await this.prisma.spendTierUse.findMany({
      where: { orderId },
      include: { tier: { select: { id: true, name: true, ownerType: true, sellerId: true } } },
      orderBy: { createdAt: 'asc' },
    });
    if (uses.length === 0) return [];
    const grouped = new Map<
      string,
      {
        tierId: string;
        name: string;
        ownerType: 'platform' | 'seller';
        sellerId: string | null;
        discountMinor: bigint;
      }
    >();
    for (const u of uses) {
      const cur = grouped.get(u.tierId);
      if (cur) {
        cur.discountMinor += u.discountMinor;
      } else {
        grouped.set(u.tierId, {
          tierId: u.tierId,
          name: u.tier.name,
          ownerType: u.tier.ownerType === 'platform' ? 'platform' : 'seller',
          sellerId: u.tier.sellerId,
          discountMinor: u.discountMinor,
        });
      }
    }
    const items = Array.from(grouped.values());
    const sellerNames = await this.coupons.sellerNamesOf(items.map((i) => i.sellerId));
    return items.map((i) => ({
      tierId: i.tierId,
      name: i.name,
      ownerType: i.ownerType,
      sellerId: i.sellerId,
      sellerName: i.sellerId ? (sellerNames.get(i.sellerId) ?? null) : null,
      discountMinor: Number(i.discountMinor),
    }));
  }

  async getSubOrderSpendTiers(subOrderId: string): Promise<OrderSpendTierUseView[]> {
    const uses = await this.prisma.spendTierUse.findMany({
      where: { subOrderId },
      include: { tier: { select: { id: true, name: true, ownerType: true, sellerId: true } } },
      orderBy: { createdAt: 'asc' },
    });
    if (uses.length === 0) return [];
    const sellerNames = await this.coupons.sellerNamesOf(uses.map((u) => u.tier.sellerId));
    return uses.map((u) => ({
      tierId: u.tierId,
      name: u.tier.name,
      ownerType: u.tier.ownerType === 'platform' ? 'platform' : 'seller',
      sellerId: u.tier.sellerId,
      sellerName: u.tier.sellerId ? (sellerNames.get(u.tier.sellerId) ?? null) : null,
      discountMinor: Number(u.discountMinor),
    }));
  }

  // ─── Admin CRUD ──────────────────────────────────────────────────────────

  async listAdminTiers(
    actor: Actor,
    query: SpendTierListQuery,
  ): Promise<{ data: SpendTierView[]; meta: { nextCursor: string | null; count: number } }> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.listTiersInternal(query);
  }

  async getAdminTier(actor: Actor, id: string): Promise<SpendTierView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    const tier = await this.prisma.spendTier.findUnique({
      where: { id },
      include: { steps: true, _count: { select: { uses: { where: { reversedAt: null } } } } },
    });
    if (!tier) throw new AppError('NOT_FOUND', 404, { detail: 'Spend tier not found' });
    const sellerName = await this.coupons.sellerNameOf(tier.sellerId);
    return toSpendTierView(tier, sellerName);
  }

  async createAdminTier(
    actor: Actor,
    input: AdminCreateSpendTierInput,
    meta: RequestMeta = {},
  ): Promise<SpendTierView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.prisma.$transaction(async (tx) => {
      const tier = await tx.spendTier.create({
        data: {
          ownerType: 'platform',
          sellerId: null,
          name: input.name,
          appliesToSaleItems: input.appliesToSaleItems,
          budgetMinor: input.budgetMinor !== undefined ? BigInt(input.budgetMinor) : null,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
          steps: {
            create: input.steps.map((s) => ({
              thresholdMinor: BigInt(s.thresholdMinor),
              saveMinor: BigInt(s.saveMinor),
            })),
          },
        },
        include: { steps: true, _count: { select: { uses: { where: { reversedAt: null } } } } },
      });

      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'coupons.spend_tier_created',
          targetType: 'spend_tier',
          targetId: tier.id,
          after: { name: tier.name, ownerType: tier.ownerType, status: tier.status },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );

      return toSpendTierView(tier, null);
    });
  }

  async updateAdminTier(
    actor: Actor,
    id: string,
    input: UpdateSpendTierInput,
    meta: RequestMeta = {},
  ): Promise<SpendTierView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.updateTierInternal(actor.accountId, null, id, input, meta);
  }

  async pauseAdminTier(
    actor: Actor,
    id: string,
    input: PauseResumeSpendTierInput = {},
    meta: RequestMeta = {},
  ): Promise<SpendTierView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.setPausedInternal(actor.accountId, null, id, true, input.note, meta);
  }

  async resumeAdminTier(
    actor: Actor,
    id: string,
    input: PauseResumeSpendTierInput = {},
    meta: RequestMeta = {},
  ): Promise<SpendTierView> {
    assertCan(actor, Permission.COUPON_MANAGE);
    return this.setPausedInternal(actor.accountId, null, id, false, input.note, meta);
  }

  // ─── Seller CRUD ─────────────────────────────────────────────────────────

  async listSellerTiers(
    actor: Actor,
    query: SpendTierListQuery,
  ): Promise<{ data: SpendTierView[]; meta: { nextCursor: string | null; count: number } }> {
    const seller = await this.coupons.sellerOf(actor);
    return this.listTiersInternal({ ...query, ownerType: 'seller' }, seller.id);
  }

  async createSellerTier(
    actor: Actor,
    input: SellerCreateSpendTierInput,
    meta: RequestMeta = {},
  ): Promise<SpendTierView> {
    const seller = await this.coupons.sellerOf(actor);
    return this.prisma.$transaction(async (tx) => {
      const tier = await tx.spendTier.create({
        data: {
          ownerType: 'seller',
          sellerId: seller.id,
          name: input.name,
          appliesToSaleItems: input.appliesToSaleItems,
          budgetMinor: input.budgetMinor !== undefined ? BigInt(input.budgetMinor) : null,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
          steps: {
            create: input.steps.map((s) => ({
              thresholdMinor: BigInt(s.thresholdMinor),
              saveMinor: BigInt(s.saveMinor),
            })),
          },
        },
        include: { steps: true, _count: { select: { uses: { where: { reversedAt: null } } } } },
      });

      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'coupons.spend_tier_created',
          targetType: 'spend_tier',
          targetId: tier.id,
          after: {
            name: tier.name,
            ownerType: tier.ownerType,
            sellerName: seller.shopName,
            status: tier.status,
          },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );

      return toSpendTierView(tier, seller.shopName);
    });
  }

  async updateSellerTier(
    actor: Actor,
    id: string,
    input: UpdateSpendTierInput,
    meta: RequestMeta = {},
  ): Promise<SpendTierView> {
    const seller = await this.coupons.sellerOf(actor);
    return this.updateTierInternal(actor.accountId, seller.id, id, input, meta);
  }

  async pauseSellerTier(
    actor: Actor,
    id: string,
    input: PauseResumeSpendTierInput = {},
    meta: RequestMeta = {},
  ): Promise<SpendTierView> {
    const seller = await this.coupons.sellerOf(actor);
    return this.setPausedInternal(actor.accountId, seller.id, id, true, input.note, meta);
  }

  async resumeSellerTier(
    actor: Actor,
    id: string,
    input: PauseResumeSpendTierInput = {},
    meta: RequestMeta = {},
  ): Promise<SpendTierView> {
    const seller = await this.coupons.sellerOf(actor);
    return this.setPausedInternal(actor.accountId, seller.id, id, false, input.note, meta);
  }

  // ─── Public (ST12, ST13) ─────────────────────────────────────────────────

  async listPublicTiers(sellerId?: string): Promise<PublicSpendTierView[]> {
    const now = new Date();
    const rows = await this.prisma.spendTier.findMany({
      where: {
        status: 'active',
        startsAt: { lte: now },
        endsAt: { gt: now },
        OR: [{ ownerType: 'platform' }, ...(sellerId ? [{ sellerId }] : [])],
      },
      include: { steps: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });

    return rows
      .filter((t) => {
        if (t.budgetMinor === null) return true;
        const left = t.budgetMinor > t.spentMinor ? t.budgetMinor - t.spentMinor : 0n;
        return t.steps.some((s) => s.saveMinor <= left);
      })
      .map((t) => ({
        id: t.id,
        ownerType: t.ownerType === 'platform' ? 'platform' : 'seller',
        sellerId: t.sellerId,
        name: t.name,
        appliesToSaleItems: t.appliesToSaleItems,
        steps: sortedSteps(t.steps).map((s) => ({
          id: s.id,
          thresholdMinor: Number(s.thresholdMinor),
          saveMinor: Number(s.saveMinor),
        })),
        endsAt: t.endsAt.toISOString(),
      }));
  }

  // ─── Shared internals ────────────────────────────────────────────────────

  private async listTiersInternal(
    query: SpendTierListQuery,
    sellerId?: string,
  ): Promise<{ data: SpendTierView[]; meta: { nextCursor: string | null; count: number } }> {
    const now = new Date();
    const statusFilter: Prisma.SpendTierWhereInput =
      query.status === 'active'
        ? { status: 'active', endsAt: { gt: now } }
        : query.status === 'paused'
          ? { status: 'paused', endsAt: { gt: now } }
          : query.status === 'ended'
            ? { OR: [{ status: 'ended' }, { endsAt: { lte: now } }] }
            : {};

    const searchFilter: Prisma.SpendTierWhereInput =
      query.q && query.q.length > 0 ? { name: { contains: query.q, mode: 'insensitive' } } : {};

    let cursorFilter: Prisma.SpendTierWhereInput = {};
    if (query.cursor) {
      const anchor = await this.prisma.spendTier.findUnique({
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

    const baseWhere: Prisma.SpendTierWhereInput = {
      ...(query.ownerType ? { ownerType: query.ownerType } : {}),
      ...(sellerId ? { sellerId } : {}),
      AND: [statusFilter, searchFilter],
    };

    const pageWhere: Prisma.SpendTierWhereInput = {
      ...baseWhere,
      AND: [statusFilter, searchFilter, cursorFilter],
    };

    const [tiers, count] = await Promise.all([
      this.prisma.spendTier.findMany({
        where: pageWhere,
        include: { steps: true, _count: { select: { uses: { where: { reversedAt: null } } } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      }),
      this.prisma.spendTier.count({ where: baseWhere }),
    ]);

    const hasMore = tiers.length > query.limit;
    const data = hasMore ? tiers.slice(0, query.limit) : tiers;
    const nextCursor = hasMore ? (data[data.length - 1]?.id ?? null) : null;
    const sellerNames = await this.coupons.sellerNamesOf(data.map((t) => t.sellerId));

    return {
      data: data.map((t) =>
        toSpendTierView(t, t.sellerId ? (sellerNames.get(t.sellerId) ?? null) : null, now),
      ),
      meta: { nextCursor, count },
    };
  }

  private async updateTierInternal(
    actorAccountId: string,
    requiredSellerId: string | null,
    tierId: string,
    input: UpdateSpendTierInput,
    meta: RequestMeta,
  ): Promise<SpendTierView> {
    return this.prisma.$transaction(async (tx) => {
      // Orders count up on this row without changing its version: read it under the lock.
      await tx.$queryRaw`SELECT "id" FROM "promotion"."spend_tier" WHERE "id" = ${tierId}::uuid FOR UPDATE`;
      const tier = await tx.spendTier.findUnique({
        where: { id: tierId },
        include: { steps: true, _count: { select: { uses: { where: { reversedAt: null } } } } },
      });
      if (!tier) throw new AppError('NOT_FOUND', 404, { detail: 'Spend tier not found' });

      if (requiredSellerId !== null) {
        if (tier.sellerId !== requiredSellerId || tier.ownerType !== 'seller') {
          throw new AppError('FORBIDDEN', 403, {
            detail: 'You can only update your own seller spend tiers',
          });
        }
      }

      if (tier.updatedAt.toISOString() !== input.expectedUpdatedAt) {
        throw AppError.conflict('CONFLICT', 'Spend tier was modified by another request');
      }

      const hasUses = (tier._count?.uses ?? 0) > 0;
      if (hasUses) {
        const restrictedFields: (keyof UpdateSpendTierInput)[] = [
          'appliesToSaleItems',
          'startsAt',
          'steps',
        ];
        for (const field of restrictedFields) {
          if (input[field] !== undefined) {
            throw new AppError('VALIDATION_ERROR', 422, {
              detail: `Field '${field}' cannot be changed after spend tier has been used`,
              extra: { field },
            });
          }
        }
      }

      if (
        input.budgetMinor !== undefined &&
        input.budgetMinor !== null &&
        BigInt(input.budgetMinor) < tier.spentMinor
      ) {
        throw new AppError('VALIDATION_ERROR', 422, {
          detail: 'budgetMinor cannot be less than spentMinor',
          extra: { field: 'budgetMinor' },
        });
      }

      const nextStartsAt = input.startsAt ? new Date(input.startsAt) : tier.startsAt;
      const nextEndsAt = input.endsAt ? new Date(input.endsAt) : tier.endsAt;
      if (nextEndsAt <= nextStartsAt) {
        throw new AppError('VALIDATION_ERROR', 422, {
          detail: 'endsAt must be after startsAt',
          extra: { field: 'endsAt' },
        });
      }

      const unlocked = !hasUses;
      const now = new Date();
      // Only a used-up budget sets a tier to `ended` (ST8). Raising or removing the budget reopens it
      // inside its dates when the budget left pays at least one step, the cancel rule (ST9).
      const nextSteps =
        unlocked && input.steps !== undefined
          ? input.steps.map((x) => BigInt(x.saveMinor))
          : tier.steps.map((x) => x.saveMinor);
      const reopen =
        tier.status === 'ended' &&
        input.budgetMinor !== undefined &&
        nextEndsAt > now &&
        (input.budgetMinor === null ||
          nextSteps.some((save) => save <= BigInt(input.budgetMinor ?? 0) - tier.spentMinor));
      const res = await tx.spendTier.updateMany({
        where: { id: tierId, updatedAt: tier.updatedAt },
        data: {
          ...(reopen ? { status: 'active' as const } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.endsAt !== undefined ? { endsAt: nextEndsAt } : {}),
          ...(input.budgetMinor !== undefined
            ? { budgetMinor: input.budgetMinor === null ? null : BigInt(input.budgetMinor) }
            : {}),
          ...(unlocked
            ? {
                ...(input.appliesToSaleItems !== undefined
                  ? { appliesToSaleItems: input.appliesToSaleItems }
                  : {}),
                ...(input.startsAt !== undefined ? { startsAt: nextStartsAt } : {}),
              }
            : {}),
          updatedAt: now,
        },
      });
      if (res.count === 0) {
        throw AppError.conflict('CONFLICT', 'Spend tier was modified by another request');
      }
      if (unlocked && input.steps !== undefined) {
        await tx.spendTierStep.deleteMany({ where: { tierId } });
        await tx.spendTierStep.createMany({
          data: input.steps.map((s) => ({
            tierId,
            thresholdMinor: BigInt(s.thresholdMinor),
            saveMinor: BigInt(s.saveMinor),
          })),
        });
      }
      const updated = await tx.spendTier.findUniqueOrThrow({
        where: { id: tierId },
        include: { steps: true, _count: { select: { uses: { where: { reversedAt: null } } } } },
      });

      const sellerName = await this.coupons.sellerNameOf(tier.sellerId, tx);
      await this.audit.record(
        {
          actorAccountId,
          action: 'coupons.spend_tier_updated',
          targetType: 'spend_tier',
          targetId: tierId,
          before: { name: tier.name, endsAt: tier.endsAt.toISOString() },
          after: { name: updated.name, endsAt: updated.endsAt.toISOString() },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );

      return toSpendTierView(updated, sellerName);
    });
  }

  private async setPausedInternal(
    actorAccountId: string,
    requiredSellerId: string | null,
    tierId: string,
    pause: boolean,
    note: string | undefined,
    meta: RequestMeta,
  ): Promise<SpendTierView> {
    return this.prisma.$transaction(async (tx) => {
      // Orders count up on this row without changing its version: read it under the lock.
      await tx.$queryRaw`SELECT "id" FROM "promotion"."spend_tier" WHERE "id" = ${tierId}::uuid FOR UPDATE`;
      const tier = await tx.spendTier.findUnique({
        where: { id: tierId },
        include: { steps: true, _count: { select: { uses: { where: { reversedAt: null } } } } },
      });
      if (!tier) throw new AppError('NOT_FOUND', 404, { detail: 'Spend tier not found' });

      if (requiredSellerId !== null) {
        if (tier.sellerId !== requiredSellerId || tier.ownerType !== 'seller') {
          throw new AppError('FORBIDDEN', 403, {
            detail: 'You can only manage your own seller spend tiers',
          });
        }
      }

      const expectedFrom = pause ? 'active' : 'paused';
      const nextStatus = pause ? 'paused' : 'active';
      const now = new Date();
      if (!pause) {
        if (tier.endsAt <= now || tier.status === 'ended') {
          throw new AppError('COUPON_ENDED', 422, { detail: 'Ended spend tier cannot be resumed' });
        }
        if (requiredSellerId !== null && tier.pausedBy === 'admin') {
          throw new AppError('COUPON_PAUSED_BY_ADMIN', 403, {
            detail: 'Spend tier was paused by an admin and cannot be resumed by seller',
          });
        }
      }
      if (tier.status !== expectedFrom) {
        throw new AppError('VALIDATION_ERROR', 422, {
          detail: `Spend tier must be ${expectedFrom} to ${pause ? 'pause' : 'resume'}`,
        });
      }

      const nextPausedBy = pause ? (requiredSellerId === null ? 'admin' : 'seller') : null;
      // Conditional on the status read above, so a placement that ends the tier in between wins.
      const res = await tx.spendTier.updateMany({
        where: { id: tierId, status: expectedFrom },
        data: { status: nextStatus, pausedBy: nextPausedBy, updatedAt: now },
      });
      if (res.count === 0) {
        throw AppError.conflict('CONFLICT', 'Spend tier was modified by another request');
      }
      const updated = await tx.spendTier.findUniqueOrThrow({
        where: { id: tierId },
        include: { steps: true, _count: { select: { uses: { where: { reversedAt: null } } } } },
      });
      const sellerName = await this.coupons.sellerNameOf(tier.sellerId, tx);
      await this.audit.record(
        {
          actorAccountId,
          action: pause ? 'coupons.spend_tier_paused' : 'coupons.spend_tier_resumed',
          targetType: 'spend_tier',
          targetId: tierId,
          before: { name: tier.name, status: tier.status },
          after: { name: updated.name, status: updated.status, ...(note ? { note } : {}) },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return toSpendTierView(updated, sellerName);
    });
  }
}
