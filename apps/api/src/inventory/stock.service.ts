import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  refreshDigitalOfferStatus,
  restockBox,
  returnCommittedStock,
  returnSoldKeys,
} from '@shopnetic/payments';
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
    if (variant.product.kind !== 'physical') {
      throw new AppError('DIGITAL_NO_STOCK', 422, { detail: 'a digital offer has no stock' });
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

    const existingStock = await this.prisma.stock.findUnique({
      where: { offerId_warehouseId: { offerId, warehouseId } },
    });

    if (data.restockEta) {
      if (!isValidDateYearRange(data.restockEta)) {
        throw new AppError('VALIDATION_ERROR', 422, { detail: 'invalid restock ETA date format' });
      }
      // A date already saved may since have passed; sending it back unchanged (the forms always
      // send it) must not block a stock update. Only a new past date is refused.
      const unchanged =
        existingStock?.restockEta?.toISOString().slice(0, 10) === data.restockEta.slice(0, 10);
      if (!unchanged && isDateInPastUtc(data.restockEta)) {
        throw new AppError('RESTOCK_ETA_PAST', 422, {
          detail: 'restock ETA date cannot be in the past',
        });
      }
    }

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

      const buybox = await this.buybox.recalculate(offer.variantId, tx);

      await writeInventoryOutbox(tx, 'stock', 'stock.updated', stock.id, {
        stockId: stock.id,
        offerId,
        warehouseId,
        onHand: stock.onHand,
      });

      return {
        stock,
        existingStock: txStock,
        finalOfferStatus,
        isBuyboxWinner: buybox.winningOfferId === offerId,
      };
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
      isBuyboxWinner: updated.isBuyboxWinner,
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
    await this.recalculate(tx, await returnCommittedStock(tx, checkoutSessionId, offerIds));
  }

  /**
   * plan/51 DG-T12: keys sold to a part that is cancelled before its release go back to free; the
   * offer's status and buy box follow. Nothing for a physical part.
   */
  async returnSoldKeys(tx: Prisma.TransactionClient, subOrderId: string): Promise<void> {
    if ((await returnSoldKeys(tx, subOrderId)) === 0) return;
    const lines = await tx.orderLine.findMany({
      where: { subOrderId },
      select: { offerId: true, variantId: true },
    });
    for (const offerId of new Set(lines.map((l) => l.offerId))) {
      await refreshDigitalOfferStatus(tx, offerId);
    }
    await this.recalculate(tx, [...new Set(lines.map((l) => l.variantId))]);
  }

  /** The units of one box (plan/50 SH3). */
  async returnBoxToStock(tx: Prisma.TransactionClient, boxId: string): Promise<void> {
    await this.recalculate(tx, await restockBox(tx, boxId));
  }

  /** Their stock changed outside this service. */
  async recalculate(tx: Prisma.TransactionClient, variantIds: readonly string[]): Promise<void> {
    for (const variantId of variantIds) {
      await this.buybox.recalculate(variantId, tx);
    }
  }
}
