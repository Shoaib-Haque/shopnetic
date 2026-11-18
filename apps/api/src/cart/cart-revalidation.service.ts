import { Injectable, Logger, Optional, Inject } from '@nestjs/common';
import type { Cart, CartItem, CartItemAlert, CartItemAlertChangeType, Prisma } from '@shopnetic/db';
import {
  cartItemSnapshotSchema,
  PLATFORM_LINE_QTY_CAP,
  type CartLineItem,
  type CartResponse,
  type SellerCartGroup,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { OfferService } from '../inventory/offer.service.js';
import { SellerService } from '../seller/seller.service.js';
import { AppError } from '../common/app-error.js';
import { API_ENV, type ApiEnv } from '../config/env.js';

interface CartWithItemsAndAlerts extends Cart {
  items: CartItem[];
  alerts: CartItemAlert[];
}

@Injectable()
export class CartRevalidationService {
  private readonly logger = new Logger(CartRevalidationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly offerService: OfferService,
    private readonly sellerService: SellerService,
    @Optional() @Inject(API_ENV) private readonly env?: ApiEnv,
  ) {}

  async revalidate(cart: CartWithItemsAndAlerts): Promise<CartResponse> {
    const lineCap = Math.min(
      PLATFORM_LINE_QTY_CAP,
      Math.max(1, this.env?.CART_LINE_QTY_CAP ?? PLATFORM_LINE_QTY_CAP),
    );
    const availableLines: CartLineItem[] = [];
    const unavailableLines: CartLineItem[] = [];

    for (const item of cart.items) {
      let isAvailable = true;
      let availableStock = 0;
      let livePriceMinor = item.addedPriceMinor;
      let currentSellerName = '';
      let isSellerApproved = true;
      let offerMinQty = 1;
      let offerMaxQty: number | null = null;

      try {
        const offer = await this.offerService.get(item.offerId);
        currentSellerName = offer.sellerName;
        availableStock = Math.max(0, offer.totalAvailable);
        offerMinQty = offer.minQty ?? 1;
        offerMaxQty = offer.maxQty ?? null;

        try {
          const seller = await this.sellerService.get(offer.sellerId);
          if (seller.status !== 'approved') {
            isSellerApproved = false;
          }
        } catch {
          isSellerApproved = false;
        }

        if (offer.deletedAt) {
          isAvailable = false;
          await this.ensureAlert(cart.id, item.id, 'listing_removed', 'blocking', {}, {});
        } else if (!isSellerApproved) {
          isAvailable = false;
          await this.ensureAlert(cart.id, item.id, 'seller_suspended', 'blocking', {}, {});
        } else if (offer.status !== 'active' || !offer.isProductLive) {
          isAvailable = false;
          await this.ensureAlert(cart.id, item.id, 'listing_paused', 'blocking', {}, {});
        } else if (availableStock <= 0) {
          isAvailable = false;
          await this.ensureAlert(cart.id, item.id, 'out_of_stock', 'blocking', {}, {});
        } else {
          // Conditions cleared: resolve any stale blocking alerts
          await this.resolveAlerts(item.id, [
            'listing_removed',
            'seller_suspended',
            'listing_paused',
            'out_of_stock',
          ]);

          // Check stock clamping
          if (availableStock < item.qty) {
            const previousQty = item.qty;
            const clampedQty = availableStock;
            await this.prisma.cartItem.update({
              where: { id: item.id },
              data: { qty: clampedQty },
            });
            item.qty = clampedQty;
            await this.ensureAlert(
              cart.id,
              item.id,
              'qty_reduced',
              'action_required',
              { previousQty },
              { availableStock: clampedQty },
            );
          }

          // Check price drift
          livePriceMinor = BigInt(offer.salePriceMinor ?? offer.priceMinor);
          if (livePriceMinor < item.addedPriceMinor) {
            // Price drop -> update baseline automatically + info alert
            await this.resolveAlerts(item.id, ['price_increased']);
            await this.prisma.cartItem.update({
              where: { id: item.id },
              data: { addedPriceMinor: livePriceMinor },
            });
            await this.ensureAlert(
              cart.id,
              item.id,
              'price_decreased',
              'info',
              { oldPriceMinor: Number(item.addedPriceMinor) },
              { newPriceMinor: Number(livePriceMinor) },
            );
            item.addedPriceMinor = livePriceMinor;
          } else if (livePriceMinor > item.addedPriceMinor) {
            // Price rise -> keep baseline until acknowledged + action_required alert
            await this.resolveAlerts(item.id, ['price_decreased']);
            await this.ensureAlert(
              cart.id,
              item.id,
              'price_increased',
              'action_required',
              { oldPriceMinor: Number(item.addedPriceMinor) },
              { newPriceMinor: Number(livePriceMinor) },
            );
          } else {
            // Prices are equal -> resolve price alerts if any exist
            await this.resolveAlerts(item.id, ['price_increased', 'price_decreased']);
          }
        }
      } catch (err) {
        this.logger.debug(`Offer ${item.offerId} not accessible during revalidation: ${err}`);
        isAvailable = false;
        const isNotFound =
          (err instanceof AppError &&
            (err.code === 'NOT_FOUND' || err.code === 'OFFER_NOT_FOUND')) ||
          (err as { status?: number }).status === 404;
        if (isNotFound) {
          await this.ensureAlert(cart.id, item.id, 'listing_removed', 'blocking', {}, {});
        }
      }

      // Load item alerts
      const itemAlerts = await this.prisma.cartItemAlert.findMany({
        where: { cartItemId: item.id, acknowledgedAt: null, resolvedAt: null },
      });

      const snapshot = cartItemSnapshotSchema.parse(item.snapshot);
      if (currentSellerName && snapshot) {
        snapshot.sellerName = currentSellerName;
      }

      const unitPriceNumber = Number(isAvailable ? livePriceMinor : item.addedPriceMinor);
      const lineTotalNumber = unitPriceNumber * item.qty;

      const minQty = Math.max(1, offerMinQty);
      const maxAllowed = offerMaxQty !== null ? Math.min(offerMaxQty, lineCap) : lineCap;
      const maxQty = isAvailable ? Math.max(0, Math.min(maxAllowed, availableStock)) : 0;

      const lineItem: CartLineItem = {
        id: item.id,
        offerId: item.offerId,
        variantId: item.variantId,
        sellerId: item.sellerId,
        qty: item.qty,
        unitPriceMinor: unitPriceNumber,
        addedPriceMinor: Number(item.addedPriceMinor),
        currency: 'USD',
        lineTotalMinor: lineTotalNumber,
        snapshot,
        isAvailable,
        availableStock,
        minQty,
        maxQty,
        alerts: itemAlerts.map((a) => ({
          id: a.id,
          cartItemId: a.cartItemId,
          savedItemId: a.savedItemId,
          changeType: a.changeType,
          severity: a.severity,
          oldValue: a.oldValue,
          newValue: a.newValue,
          acknowledgedAt: a.acknowledgedAt?.toISOString() ?? null,
          createdAt: a.createdAt.toISOString(),
        })),
        updatedAt: item.updatedAt.toISOString(),
      };

      if (isAvailable) {
        availableLines.push(lineItem);
      } else {
        unavailableLines.push(lineItem);
      }
    }

    // Refresh unacknowledged and unresolved cart alerts
    const unacknowledgedAlerts = await this.prisma.cartItemAlert.findMany({
      where: { cartId: cart.id, acknowledgedAt: null, resolvedAt: null },
    });

    // Group available lines by seller
    const sellerGroupMap = new Map<string, CartLineItem[]>();
    for (const line of availableLines) {
      const existing = sellerGroupMap.get(line.sellerId) ?? [];
      existing.push(line);
      sellerGroupMap.set(line.sellerId, existing);
    }

    const groups: SellerCartGroup[] = [];
    let subtotalMinor = 0;
    let itemCount = 0;

    for (const [sellerId, items] of sellerGroupMap.entries()) {
      const sellerSubtotal = items.reduce((sum, i) => sum + i.lineTotalMinor, 0);
      const sellerItemCount = items.reduce((sum, i) => sum + i.qty, 0);
      const sellerName = items[0]?.snapshot.sellerName ?? 'Seller';

      groups.push({
        sellerId,
        sellerName,
        subtotalMinor: sellerSubtotal,
        itemCount: sellerItemCount,
        items,
      });

      subtotalMinor += sellerSubtotal;
      itemCount += sellerItemCount;
    }

    const hasBlockingOrActionAlerts = unacknowledgedAlerts.some(
      (a) => a.severity === 'blocking' || a.severity === 'action_required',
    );
    const canCheckout = availableLines.length > 0 && !hasBlockingOrActionAlerts;

    return {
      id: cart.id,
      currency: 'USD',
      itemCount,
      sellerCount: groups.length,
      subtotalMinor,
      updatedAt: cart.updatedAt.toISOString(),
      groups,
      unavailableItems: unavailableLines,
      unacknowledgedAlerts: unacknowledgedAlerts.map((a) => ({
        id: a.id,
        cartItemId: a.cartItemId,
        savedItemId: a.savedItemId,
        changeType: a.changeType,
        severity: a.severity,
        oldValue: a.oldValue,
        newValue: a.newValue,
        acknowledgedAt: a.acknowledgedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
      })),
      canCheckout,
    };
  }

  private async resolveAlerts(
    cartItemId: string,
    changeTypes: CartItemAlertChangeType[],
  ): Promise<void> {
    await this.prisma.cartItemAlert.updateMany({
      where: {
        cartItemId,
        changeType: { in: changeTypes },
        resolvedAt: null,
      },
      data: {
        resolvedAt: new Date(),
        acknowledgedAt: new Date(),
      },
    });
  }

  private async ensureAlert(
    cartId: string,
    cartItemId: string,
    changeType: CartItemAlert['changeType'],
    severity: CartItemAlert['severity'],
    oldValue: Record<string, unknown>,
    newValue: Record<string, unknown>,
  ): Promise<void> {
    const existing = await this.prisma.cartItemAlert.findFirst({
      where: { cartItemId, changeType, acknowledgedAt: null, resolvedAt: null },
    });
    if (!existing) {
      await this.prisma.cartItemAlert.create({
        data: {
          cartId,
          cartItemId,
          changeType,
          severity,
          oldValue: oldValue as Prisma.InputJsonValue,
          newValue: newValue as Prisma.InputJsonValue,
        },
      });
    }
  }
}
