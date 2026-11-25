import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  isDateInPastUtc,
  isValidDateYearRange,
  updateStockRequestSchema,
  type OfferStatus,
  type ProductShadowDraftDto,
  type StockLevel,
  type UpdateStockRequest,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppError } from '../common/app-error.js';
import { AuditService } from '../audit/audit.service.js';
import { auditRecordFor } from '../audit/audit-record-for.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { BuyboxService } from './buybox.service.js';
import { writeInventoryOutbox } from './inventory-outbox.js';
import { SensitivityClassificationService } from '../catalog/services/sensitivity-classification.service.js';
import { ShadowDraftService } from '../catalog/services/shadow-draft.service.js';

@Injectable()
export class StockService {
  private readonly record: ReturnType<typeof auditRecordFor>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly buybox: BuyboxService,
    @Optional() private readonly classificationService?: SensitivityClassificationService,
    @Optional() private readonly shadowDraftService?: ShadowDraftService,
  ) {
    this.record = auditRecordFor(this.audit, 'stock');
  }

  async update(
    offerId: string,
    warehouseId: string,
    raw: UpdateStockRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<StockLevel> {
    const data = updateStockRequestSchema.parse(raw);
    const offer = await this.prisma.offer.findUnique({
      where: { id: offerId },
    });
    if (!offer || offer.deletedAt) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: `offer ${offerId} not found` });
    }

    const variant = await this.prisma.variant.findUnique({
      where: { id: offer.variantId },
      include: { product: true },
    });
    if (
      !variant ||
      variant.deletedAt ||
      variant.product.deletedAt ||
      variant.product.status === 'archived'
    ) {
      throw new AppError('PRODUCT_PARENT_ARCHIVED', 409, {
        detail: 'cannot adjust stock on an archived product',
      });
    }
    if (variant.product.status === 'pending') {
      throw new AppError('PRODUCT_IN_REVIEW', 409, {
        detail: 'cannot adjust stock on a pending product',
      });
    }

    assertCan(actor, Permission.INVENTORY_MANAGE, { sellerId: offer.sellerId });

    const warehouse = await this.prisma.warehouse.findUnique({
      where: { id: warehouseId },
    });
    if (!warehouse || warehouse.deletedAt || warehouse.sellerId !== offer.sellerId) {
      throw new AppError('WAREHOUSE_NOT_FOUND', 404, {
        detail: `warehouse ${warehouseId} not found for seller ${offer.sellerId}`,
      });
    }

    if (data.restockEta) {
      if (!isValidDateYearRange(data.restockEta)) {
        throw new AppError('VALIDATION_ERROR', 422, { detail: 'invalid restock ETA date format' });
      }
      if (isDateInPastUtc(data.restockEta)) {
        throw new AppError('RESTOCK_ETA_PAST', 422, {
          detail: 'restock ETA date cannot be in the past',
        });
      }
    }

    const existingStock = await this.prisma.stock.findUnique({
      where: { offerId_warehouseId: { offerId, warehouseId } },
    });

    // Check classification against sensitivity tiers (future-proofed for stock)
    const currentStock = {
      onHand: existingStock?.onHand ?? 0,
      safetyStock: existingStock?.safetyStock ?? null,
      backorder: existingStock?.backorder ?? false,
      restockEta: existingStock?.restockEta?.toISOString().slice(0, 10) ?? null,
    };

    const proposedOnHand =
      data.delta !== undefined
        ? (existingStock?.onHand ?? 0) + data.delta
        : (data.onHand ?? existingStock?.onHand ?? 0);

    const proposedStock = {
      onHand: proposedOnHand,
      safetyStock:
        data.safetyStock !== undefined ? data.safetyStock : (existingStock?.safetyStock ?? null),
      backorder:
        data.backorder !== undefined ? data.backorder : (existingStock?.backorder ?? false),
      restockEta:
        data.restockEta !== undefined
          ? data.restockEta
          : (existingStock?.restockEta?.toISOString().slice(0, 10) ?? null),
    };

    const classification = this.classificationService?.classifyStockUpdate(
      currentStock,
      proposedStock,
    );

    let shadowDraft: ProductShadowDraftDto | null = null;
    const tier3Changes: Record<string, unknown> = {};

    if (classification?.requiresReview && this.shadowDraftService) {
      const tier3BaseValues: Record<string, unknown> = {};
      for (const change of (classification.changes ?? []).filter((c) => c.tier === 3)) {
        tier3Changes[change.field] = change.proposedValue;
        tier3BaseValues[change.field] = change.currentValue;
      }

      shadowDraft = await this.shadowDraftService.upsertShadowDraft(
        {
          ownerType: 'stock',
          ownerId: existingStock?.id ?? offerId,
          productId: variant.productId,
          proposedChanges: tier3Changes,
          changedFields: Object.keys(tier3Changes),
          actor,
          baseValues: tier3BaseValues,
        },
        meta,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const txStock = await tx.stock.findUnique({
        where: { offerId_warehouseId: { offerId, warehouseId } },
      });

      if (
        data.expectedUpdatedAt !== undefined &&
        txStock &&
        data.expectedUpdatedAt !== txStock.updatedAt.toISOString()
      ) {
        throw new AppError('CONFLICT', 409, {
          detail: 'the stock record has been modified by another request; reload and retry',
        });
      }

      if (data.delta !== undefined && txStock && txStock.onHand + data.delta < 0) {
        throw new AppError('STOCK_INSUFFICIENT', 422, {
          detail: 'stock onHand cannot be negative',
        });
      }

      const onHandUpdate =
        data.delta !== undefined
          ? { increment: data.delta }
          : (data.onHand ?? txStock?.onHand ?? 0);

      const onHandCreate = data.delta !== undefined ? Math.max(0, data.delta) : (data.onHand ?? 0);

      const finalSafetyStock =
        'safetyStock' in tier3Changes
          ? (txStock?.safetyStock ?? 0)
          : (data.safetyStock ?? txStock?.safetyStock ?? 0);

      const finalBackorder =
        'backorder' in tier3Changes
          ? (txStock?.backorder ?? false)
          : (data.backorder ?? txStock?.backorder ?? false);

      const finalRestockEta: Date | null =
        'restockEta' in tier3Changes
          ? (txStock?.restockEta ?? null)
          : data.restockEta !== undefined
            ? data.restockEta
              ? new Date(data.restockEta)
              : null
            : (txStock?.restockEta ?? null);

      const finalOnHandUpdate = 'onHand' in tier3Changes ? (txStock?.onHand ?? 0) : onHandUpdate;
      const finalOnHandCreate = 'onHand' in tier3Changes ? 0 : onHandCreate;

      const stock = await tx.stock.upsert({
        where: { offerId_warehouseId: { offerId, warehouseId } },
        update: {
          onHand: finalOnHandUpdate,
          safetyStock: finalSafetyStock,
          backorder: finalBackorder,
          restockEta: finalRestockEta,
        },
        create: {
          offerId,
          warehouseId,
          onHand: finalOnHandCreate,
          safetyStock: finalSafetyStock,
          backorder: finalBackorder,
          restockEta: finalRestockEta,
        },
      });

      // Recompute and auto-sync offer status (decision 4b)
      const finalOfferStatus = await this.syncOfferStatus(tx, offerId);

      await this.buybox.recalculate(offer.variantId, tx);

      await writeInventoryOutbox(tx, 'stock', 'stock.updated', stock.id, {
        stockId: stock.id,
        offerId,
        warehouseId,
        onHand: stock.onHand,
      });

      return { stock, existingStock: txStock, finalOfferStatus };
    });

    const beforeSerialized = updated.existingStock
      ? {
          id: updated.existingStock.id,
          warehouseId: updated.existingStock.warehouseId,
          onHand: updated.existingStock.onHand,
          reserved: updated.existingStock.reserved,
          safetyStock: updated.existingStock.safetyStock,
          backorder: updated.existingStock.backorder,
          restockEta: updated.existingStock.restockEta
            ? updated.existingStock.restockEta.toISOString()
            : null,
        }
      : null;
    const afterSerialized = {
      id: updated.stock.id,
      warehouseId: updated.stock.warehouseId,
      onHand: updated.stock.onHand,
      reserved: updated.stock.reserved,
      safetyStock: updated.stock.safetyStock,
      backorder: updated.stock.backorder,
      restockEta: updated.stock.restockEta ? updated.stock.restockEta.toISOString() : null,
    };

    await this.record(actor, 'stock.update', updated.stock.id, meta, {
      before: beforeSerialized,
      after: afterSerialized,
    });

    const available = Math.max(0, updated.stock.onHand - updated.stock.reserved);

    return {
      id: updated.stock.id,
      warehouseId: warehouse.id,
      warehouseName: warehouse.name,
      onHand: updated.stock.onHand,
      reserved: updated.stock.reserved,
      available,
      safetyStock: updated.stock.safetyStock,
      backorder: updated.stock.backorder,
      restockEta: updated.stock.restockEta ? updated.stock.restockEta.toISOString() : null,
      shadowDraft,
      offerStatus: updated.finalOfferStatus,
      updatedAt: updated.stock.updatedAt.toISOString(),
    };
  }

  /** Offer follows its stock: `active` with units or backorder, else `out_of_stock` (decision 4b). */
  private async syncOfferStatus(
    tx: Prisma.TransactionClient,
    offerId: string,
  ): Promise<OfferStatus> {
    const offer = await tx.offer.findUniqueOrThrow({
      where: { id: offerId },
      select: { status: true, variantId: true, sellerId: true, deletedAt: true },
    });
    // A deleted offer is never put back on sale.
    if (offer.deletedAt) return offer.status;
    if (offer.status !== 'active' && offer.status !== 'out_of_stock') return offer.status;

    const stocks = await tx.stock.findMany({ where: { offerId } });
    const hasStock = stocks.some((s) => s.backorder) || stocks.some((s) => s.onHand > 0);
    const status: OfferStatus = hasStock ? 'active' : 'out_of_stock';
    if (status !== offer.status) {
      await tx.offer.update({ where: { id: offerId }, data: { status } });
      await writeInventoryOutbox(tx, 'offer', 'offer.updated', offerId, {
        offerId,
        sellerId: offer.sellerId,
        variantId: offer.variantId,
        status,
      });
    }
    return status;
  }

  /**
   * Puts the units of a cancelled parcel back where they were taken from, once: the committed
   * reservations of the checkout become `released` in the same statement (plan/42 section 2).
   */
  async returnToStock(
    tx: Prisma.TransactionClient,
    checkoutSessionId: string,
    offerIds: string[],
  ): Promise<void> {
    if (offerIds.length === 0) return;
    const taken = await tx.$queryRaw<{ stock_id: string; qty: number }[]>(Prisma.sql`
      UPDATE "inventory"."stock_reservation"
      SET "status" = 'released', "updated_at" = now()
      WHERE "session_id" = ${checkoutSessionId}::uuid
        AND "offer_id" IN (${Prisma.join(offerIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND "status" = 'committed'
      RETURNING "stock_id", "qty"`);

    // Same order everywhere, so two cancellations cannot wait for each other.
    const byStock = new Map<string, number>();
    for (const t of taken) byStock.set(t.stock_id, (byStock.get(t.stock_id) ?? 0) + t.qty);
    const offers = new Set<string>();
    for (const [stockId, qty] of [...byStock].sort(([a], [b]) => a.localeCompare(b))) {
      const stock = await tx.stock.update({
        where: { id: stockId },
        data: { onHand: { increment: qty } },
      });
      offers.add(stock.offerId);
      await writeInventoryOutbox(tx, 'stock', 'stock.updated', stock.id, {
        stockId: stock.id,
        offerId: stock.offerId,
        warehouseId: stock.warehouseId,
        onHand: stock.onHand,
      });
    }
    for (const offerId of [...offers].sort()) {
      await this.syncOfferStatus(tx, offerId);
      const { variantId } = await tx.offer.findUniqueOrThrow({
        where: { id: offerId },
        select: { variantId: true },
      });
      await this.buybox.recalculate(variantId, tx);
    }
  }
}
