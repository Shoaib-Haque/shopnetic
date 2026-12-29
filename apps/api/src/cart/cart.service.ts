import { Injectable, Logger, Optional, Inject } from '@nestjs/common';
import type { Prisma } from '@shopnetic/db';
import {
  cartItemSnapshotSchema,
  effectivePriceMinor,
  PLATFORM_LINE_QTY_CAP,
  MAX_CART_LINES,
  MAX_SAVED_ITEMS,
  type AddToCartDto,
  type CartItemSnapshot,
  type CartResponse,
  type CartSummaryResponse,
  type MergeCartResponse,
  type SavedItem,
  type UpdateCartItemQtyDto,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { OfferService } from '../inventory/offer.service.js';
import { VariantService } from '../catalog/variant.service.js';
import { SellerService } from '../seller/seller.service.js';
import { AppError } from '../common/app-error.js';
import { IdempotencyService } from '../common/idempotency.service.js';
import { writeCartOutbox } from './cart-outbox.js';
import { CartRevalidationService } from './cart-revalidation.service.js';
import { getOwnerKey, type CartOwner } from './cart.types.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { loadCartOffers } from './cart-offers.js';
import { fileCap } from './digital-cap.js';

export { PLATFORM_LINE_QTY_CAP, MAX_CART_LINES, MAX_SAVED_ITEMS };

@Injectable()
export class CartService {
  private readonly logger = new Logger(CartService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly offerService: OfferService,
    private readonly sellerService: SellerService,
    private readonly variantService: VariantService,
    private readonly revalidationService: CartRevalidationService,
    private readonly idempotency: IdempotencyService,
    @Optional() @Inject(API_ENV) private readonly env?: ApiEnv,
  ) {}

  private getLineCap(): number {
    return Math.min(
      PLATFORM_LINE_QTY_CAP,
      Math.max(1, this.env?.CART_LINE_QTY_CAP ?? PLATFORM_LINE_QTY_CAP),
    );
  }

  private emptyCartResponse(): CartResponse {
    return {
      id: null,
      currency: 'USD',
      itemCount: 0,
      sellerCount: 0,
      subtotalMinor: 0,
      updatedAt: null,
      groups: [],
      unavailableItems: [],
      unacknowledgedAlerts: [],
      canCheckout: false,
      appliedSpendTiers: [],
      spendTierNudges: [],
      appliedDeals: [],
      dealNudges: [],
      volumeNudges: [],
    };
  }

  async getCart(owner: CartOwner): Promise<CartResponse> {
    if (!owner.accountId && !owner.anonTokenHash) {
      return this.emptyCartResponse();
    }

    const cart = await this.prisma.cart.findFirst({
      where: owner.accountId
        ? { accountId: owner.accountId, status: 'active' }
        : { anonTokenHash: owner.anonTokenHash!, status: 'active' },
      include: {
        // In the order they were added; without this a line jumps to the end when its quantity changes.
        items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        alerts: { where: { acknowledgedAt: null, resolvedAt: null } },
      },
    });

    if (!cart) {
      return this.emptyCartResponse();
    }

    return this.revalidationService.revalidate(cart);
  }

  async getSummary(owner: CartOwner): Promise<CartSummaryResponse> {
    if (!owner.accountId && !owner.anonTokenHash) {
      return { itemCount: 0 };
    }

    const cart = await this.getCart(owner);
    return { itemCount: cart.itemCount };
  }

  async addItem(
    owner: CartOwner,
    dto: AddToCartDto,
    idempotencyKey?: string,
    options?: { deleteSavedItemId?: string },
  ): Promise<CartResponse> {
    if (!owner.accountId && !owner.anonTokenHash) {
      throw AppError.unauthenticated('UNAUTHENTICATED', 'missing cart owner credentials');
    }

    const ownerKey = getOwnerKey(owner);

    const { result } = await this.idempotency.run(
      'cart:add',
      idempotencyKey,
      ownerKey,
      dto,
      async () => {
        return this.executeAddItem(owner, dto, options);
      },
    );

    return result;
  }

  private async executeAddItem(
    owner: CartOwner,
    dto: AddToCartDto,
    options?: { deleteSavedItemId?: string },
  ): Promise<CartResponse> {
    const found = (await loadCartOffers(this.prisma, [dto.offerId])).get(dto.offerId);
    if (!found) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: `offer ${dto.offerId} not found` });
    }
    const offer = { ...found.row, productKind: found.productKind };

    if (offer.currency !== 'USD') {
      throw new AppError('CURRENCY_MISMATCH', 422, {
        detail: 'Only USD offers are supported at launch',
      });
    }

    if (offer.status !== 'active' || !found.isProductLive) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: 'Offer is not available' });
    }

    if (!found.sellerApproved) {
      throw new AppError('SELLER_NOT_APPROVED', 403, { detail: 'Seller is not active' });
    }

    const availableStock = Math.max(0, found.totalAvailable);
    if (availableStock <= 0) {
      throw new AppError('STOCK_INSUFFICIENT', 422, { detail: 'Item is out of stock' });
    }

    const lineCap = this.getLineCap();
    const minQty = offer.minQty ?? 1;
    if (minQty > lineCap || minQty > availableStock) {
      throw new AppError('QTY_UNAVAILABLE', 422, {
        detail: `Minimum order quantity (${minQty}) exceeds available stock or platform cap`,
      });
    }

    const maxCap = Math.min(offer.maxQty ?? lineCap, availableStock, lineCap, fileCap(offer));
    let requestedQty = Math.max(dto.qty, minQty);
    let wasClamped = false;
    if (requestedQty > maxCap) {
      requestedQty = maxCap;
      wasClamped = true;
    }

    const variant = await this.variantService.get(offer.variantId);
    const mediaAsset = await this.prisma.mediaAsset.findFirst({
      where: { ownerType: 'product', ownerId: variant.productId, kind: 'image', status: 'active' },
      orderBy: { position: 'asc' },
    });
    const mediaKey = mediaAsset?.fileKey ?? null;

    const variantTitle =
      variant.selections
        .map((s) => s.optionValueLabel?.en ?? s.optionValueCode ?? '')
        .filter(Boolean)
        .join(' / ') || 'Standard';

    const snapshot: CartItemSnapshot = {
      productTitle: found.productTitle ?? { en: 'Product' },
      variantTitle,
      sku: variant.skuCode || 'SKU',
      mediaStorageKey: mediaKey,
      sellerName: found.sellerName,
      condition: offer.condition,
    };

    const effectivePrice = effectivePriceMinor(offer);

    const add = async (tx: Prisma.TransactionClient): Promise<void> => {
      let cart = await tx.cart.findFirst({
        where: owner.accountId
          ? { accountId: owner.accountId, status: 'active' }
          : { anonTokenHash: owner.anonTokenHash!, status: 'active' },
      });

      if (!cart) {
        cart = await tx.cart.create({
          data: {
            accountId: owner.accountId,
            anonTokenHash: owner.accountId ? null : owner.anonTokenHash,
            currency: 'USD',
            status: 'active',
          },
        });
      }

      const existingItem = await tx.cartItem.findUnique({
        where: {
          cartId_offerId: {
            cartId: cart.id,
            offerId: offer.id,
          },
        },
      });

      if (!existingItem) {
        const lineCount = await tx.cartItem.count({ where: { cartId: cart.id } });
        if (lineCount >= MAX_CART_LINES) {
          throw new AppError('CART_LIMIT_EXCEEDED', 422, {
            detail: `Cart cannot exceed ${MAX_CART_LINES} lines`,
          });
        }

        const created = await tx.cartItem.create({
          data: {
            cartId: cart.id,
            offerId: offer.id,
            variantId: offer.variantId,
            sellerId: offer.sellerId,
            qty: requestedQty,
            addedPriceMinor: effectivePrice,
            currency: 'USD',
            snapshot: snapshot as Prisma.InputJsonValue,
          },
        });

        if (wasClamped) {
          await tx.cartItemAlert.create({
            data: {
              cartId: cart.id,
              cartItemId: created.id,
              changeType: 'qty_reduced',
              severity: 'info',
              oldValue: { requestedQty: dto.qty },
              newValue: { clampedQty: requestedQty },
            },
          });
        }
      } else {
        const sumQty = existingItem.qty + requestedQty;
        const newQty = Math.min(sumQty, maxCap);
        await tx.cartItem.update({
          where: { id: existingItem.id },
          data: { qty: newQty, updatedAt: new Date() },
        });

        if (newQty < sumQty) {
          await tx.cartItemAlert.create({
            data: {
              cartId: cart.id,
              cartItemId: existingItem.id,
              changeType: 'qty_reduced',
              severity: 'info',
              oldValue: { requestedQty: sumQty },
              newValue: { clampedQty: newQty },
            },
          });
        }
      }

      if (options?.deleteSavedItemId) {
        await tx.savedItem.delete({ where: { id: options.deleteSavedItemId } });
      }

      // Bump cart updatedAt in same transaction (M4)
      await tx.cart.update({
        where: { id: cart.id },
        data: { updatedAt: new Date() },
      });

      await writeCartOutbox(tx, 'cart', 'cart.item_added', cart.id, {
        cartId: cart.id,
        offerId: offer.id,
        variantId: offer.variantId,
        sellerId: offer.sellerId,
        qty: requestedQty,
        accountId: owner.accountId,
      });
    };
    // Another request can make the same cart or line first (P2002). Nothing of ours is saved then,
    // so add again: the second try meets the cart, a third the line.
    for (let tries = 1; ; tries += 1) {
      try {
        await this.prisma.$transaction(add);
        break;
      } catch (err) {
        if ((err as { code?: string })?.code !== 'P2002' || tries >= 3) throw err;
      }
    }

    return this.getCart(owner);
  }

  async updateItemQty(
    owner: CartOwner,
    itemId: string,
    dto: UpdateCartItemQtyDto,
  ): Promise<CartResponse> {
    if (!owner.accountId && !owner.anonTokenHash) {
      throw AppError.unauthenticated('UNAUTHENTICATED', 'missing cart owner credentials');
    }

    const item = await this.prisma.cartItem.findFirst({
      where: {
        id: itemId,
        cart: owner.accountId
          ? { accountId: owner.accountId, status: 'active' }
          : { anonTokenHash: owner.anonTokenHash!, status: 'active' },
      },
    });

    if (!item) {
      throw new AppError('CART_ITEM_NOT_FOUND', 404, { detail: 'Cart item not found' });
    }

    const offer = await this.offerService.get(item.offerId);
    const availableStock = Math.max(0, offer.totalAvailable);
    const minQty = offer.minQty ?? 1;
    const lineCap = this.getLineCap();
    const maxCap = Math.min(offer.maxQty ?? lineCap, availableStock, lineCap, fileCap(offer));

    let finalQty = Math.max(dto.qty, minQty);
    let wasClamped = false;
    if (finalQty > maxCap) {
      finalQty = maxCap;
      wasClamped = true;
    }

    await this.prisma.$transaction(async (tx) => {
      // Atomic optimistic concurrency guard (M6)
      const updateRes = await tx.cartItem.updateMany({
        where: {
          id: item.id,
          updatedAt: new Date(dto.expectedUpdatedAt),
        },
        data: { qty: finalQty, updatedAt: new Date() },
      });

      if (updateRes.count === 0) {
        throw new AppError('CONFLICT', 409, {
          detail: 'Cart item was modified concurrently; please refresh your cart',
        });
      }

      // Bump cart updatedAt in same transaction (M4)
      await tx.cart.update({
        where: { id: item.cartId },
        data: { updatedAt: new Date() },
      });

      if (wasClamped) {
        await tx.cartItemAlert.create({
          data: {
            cartId: item.cartId,
            cartItemId: item.id,
            changeType: 'qty_reduced',
            severity: 'action_required',
            oldValue: { requestedQty: dto.qty },
            newValue: { clampedQty: finalQty },
          },
        });
      }
    });

    return this.getCart(owner);
  }

  async removeItem(owner: CartOwner, itemId: string): Promise<void> {
    if (!owner.accountId && !owner.anonTokenHash) {
      throw AppError.unauthenticated('UNAUTHENTICATED', 'missing cart owner credentials');
    }

    const item = await this.prisma.cartItem.findFirst({
      where: {
        id: itemId,
        cart: owner.accountId
          ? { accountId: owner.accountId, status: 'active' }
          : { anonTokenHash: owner.anonTokenHash!, status: 'active' },
      },
    });

    if (!item) return;

    await this.prisma.$transaction(async (tx) => {
      await tx.cartItem.delete({ where: { id: item.id } });
      // Bump cart updatedAt in same transaction (M4)
      await tx.cart.update({
        where: { id: item.cartId },
        data: { updatedAt: new Date() },
      });
    });
  }

  async saveForLater(owner: CartOwner, itemId: string): Promise<SavedItem> {
    if (!owner.accountId && !owner.anonTokenHash) {
      throw AppError.unauthenticated('UNAUTHENTICATED', 'missing cart owner credentials');
    }

    const item = await this.prisma.cartItem.findFirst({
      where: {
        id: itemId,
        cart: owner.accountId
          ? { accountId: owner.accountId, status: 'active' }
          : { anonTokenHash: owner.anonTokenHash!, status: 'active' },
      },
      include: { alerts: { where: { acknowledgedAt: null, resolvedAt: null } } },
    });

    if (!item) {
      throw new AppError('CART_ITEM_NOT_FOUND', 404, { detail: 'Cart item not found' });
    }

    const savedCount = await this.prisma.savedItem.count({
      where: owner.accountId
        ? { accountId: owner.accountId }
        : { anonTokenHash: owner.anonTokenHash! },
    });

    if (savedCount >= MAX_SAVED_ITEMS) {
      throw new AppError('SAVED_ITEMS_LIMIT_EXCEEDED', 422, {
        detail: `Saved items list cannot exceed ${MAX_SAVED_ITEMS} items`,
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.savedItem.findFirst({
        where: owner.accountId
          ? { accountId: owner.accountId, offerId: item.offerId }
          : { anonTokenHash: owner.anonTokenHash!, offerId: item.offerId },
      });

      let saved: import('@shopnetic/db').SavedItem;
      if (existing) {
        saved = await tx.savedItem.update({
          where: { id: existing.id },
          data: {
            savedPriceMinor: item.addedPriceMinor,
            snapshot: item.snapshot as Prisma.InputJsonValue,
            updatedAt: new Date(),
          },
        });
      } else {
        saved = await tx.savedItem.create({
          data: {
            accountId: owner.accountId,
            anonTokenHash: owner.accountId ? null : owner.anonTokenHash,
            offerId: item.offerId,
            variantId: item.variantId,
            sellerId: item.sellerId,
            savedPriceMinor: item.addedPriceMinor,
            currency: 'USD',
            snapshot: item.snapshot as Prisma.InputJsonValue,
          },
        });
      }

      // Re-point open alerts to saved item before deleting cart item
      for (const alert of item.alerts) {
        await tx.cartItemAlert.update({
          where: { id: alert.id },
          data: {
            cartItemId: null,
            savedItemId: saved.id,
            cartId: null,
          },
        });
      }

      await tx.cartItem.delete({ where: { id: item.id } });

      // Bump cart updatedAt in same transaction (M4)
      await tx.cart.update({
        where: { id: item.cartId },
        data: { updatedAt: new Date() },
      });

      return {
        id: saved.id,
        offerId: saved.offerId,
        variantId: saved.variantId,
        sellerId: saved.sellerId,
        savedPriceMinor: Number(saved.savedPriceMinor),
        currency: 'USD',
        snapshot: cartItemSnapshotSchema.parse(saved.snapshot),
        createdAt: saved.createdAt.toISOString(),
        alerts: item.alerts.map((a) => ({
          id: a.id,
          cartItemId: null,
          savedItemId: saved.id,
          changeType: a.changeType,
          severity: a.severity,
          oldValue: a.oldValue,
          newValue: a.newValue,
          acknowledgedAt: a.acknowledgedAt?.toISOString() ?? null,
          createdAt: a.createdAt.toISOString(),
        })),
      };
    });
  }

  async listSavedItems(owner: CartOwner): Promise<SavedItem[]> {
    if (!owner.accountId && !owner.anonTokenHash) {
      return [];
    }

    const savedItems = await this.prisma.savedItem.findMany({
      where: owner.accountId
        ? { accountId: owner.accountId }
        : { anonTokenHash: owner.anonTokenHash! },
      include: { alerts: { where: { acknowledgedAt: null, resolvedAt: null } } },
      orderBy: { createdAt: 'desc' },
    });

    return savedItems.map((s) => ({
      id: s.id,
      offerId: s.offerId,
      variantId: s.variantId,
      sellerId: s.sellerId,
      savedPriceMinor: Number(s.savedPriceMinor),
      currency: 'USD',
      snapshot: cartItemSnapshotSchema.parse(s.snapshot),
      createdAt: s.createdAt.toISOString(),
      alerts: s.alerts.map((a) => ({
        id: a.id,
        cartItemId: null,
        savedItemId: s.id,
        changeType: a.changeType,
        severity: a.severity,
        oldValue: a.oldValue,
        newValue: a.newValue,
        acknowledgedAt: a.acknowledgedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
      })),
    }));
  }

  async moveSavedToCart(owner: CartOwner, savedItemId: string): Promise<CartResponse> {
    if (!owner.accountId && !owner.anonTokenHash) {
      throw AppError.unauthenticated('UNAUTHENTICATED', 'missing cart owner credentials');
    }

    const saved = await this.prisma.savedItem.findFirst({
      where: {
        id: savedItemId,
        ...(owner.accountId
          ? { accountId: owner.accountId }
          : { anonTokenHash: owner.anonTokenHash! }),
      },
    });

    if (!saved) {
      throw new AppError('SAVED_ITEM_NOT_FOUND', 404, { detail: 'Saved item not found' });
    }

    // Atomic addItem + savedItem delete in a single transaction (M13)
    return this.executeAddItem(
      owner,
      { offerId: saved.offerId, qty: 1 },
      {
        deleteSavedItemId: saved.id,
      },
    );
  }

  async removeSavedItem(owner: CartOwner, savedItemId: string): Promise<void> {
    if (!owner.accountId && !owner.anonTokenHash) {
      throw AppError.unauthenticated('UNAUTHENTICATED', 'missing cart owner credentials');
    }

    const saved = await this.prisma.savedItem.findFirst({
      where: {
        id: savedItemId,
        ...(owner.accountId
          ? { accountId: owner.accountId }
          : { anonTokenHash: owner.anonTokenHash! }),
      },
    });

    if (!saved) return;
    await this.prisma.savedItem.delete({ where: { id: saved.id } });
  }

  async acknowledgeAlert(owner: CartOwner, alertId: string): Promise<CartResponse> {
    if (!owner.accountId && !owner.anonTokenHash) {
      throw AppError.unauthenticated('UNAUTHENTICATED', 'missing cart owner credentials');
    }

    // Alert can belong to an active cart OR a saved item of the owner (M9)
    const alert = await this.prisma.cartItemAlert.findFirst({
      where: {
        id: alertId,
        OR: [
          {
            cart: owner.accountId
              ? { accountId: owner.accountId, status: 'active' }
              : { anonTokenHash: owner.anonTokenHash!, status: 'active' },
          },
          {
            savedItem: owner.accountId
              ? { accountId: owner.accountId }
              : { anonTokenHash: owner.anonTokenHash! },
          },
        ],
      },
    });

    if (!alert) return this.getCart(owner);

    await this.prisma.$transaction(async (tx) => {
      await tx.cartItemAlert.update({
        where: { id: alert.id },
        data: { acknowledgedAt: new Date() },
      });

      if (alert.changeType === 'price_increased') {
        const newValueObj = alert.newValue as Record<string, unknown> | null;
        const newPrice = newValueObj?.['newPriceMinor'];
        if (typeof newPrice === 'number') {
          if (alert.cartItemId) {
            await tx.cartItem.update({
              where: { id: alert.cartItemId },
              data: { addedPriceMinor: BigInt(newPrice) },
            });
          } else if (alert.savedItemId) {
            await tx.savedItem.update({
              where: { id: alert.savedItemId },
              data: { savedPriceMinor: BigInt(newPrice) },
            });
          }
        }
      }
    });

    return this.getCart(owner);
  }

  async acknowledgeAllAlerts(owner: CartOwner): Promise<CartResponse> {
    if (!owner.accountId && !owner.anonTokenHash) {
      return this.emptyCartResponse();
    }

    const cart = await this.prisma.cart.findFirst({
      where: owner.accountId
        ? { accountId: owner.accountId, status: 'active' }
        : { anonTokenHash: owner.anonTokenHash!, status: 'active' },
      include: { alerts: { where: { acknowledgedAt: null, resolvedAt: null } } },
    });

    if (!cart) return this.emptyCartResponse();

    await this.prisma.$transaction(async (tx) => {
      for (const alert of cart.alerts) {
        await tx.cartItemAlert.update({
          where: { id: alert.id },
          data: { acknowledgedAt: new Date() },
        });

        if (alert.changeType === 'price_increased' && alert.cartItemId) {
          const newValueObj = alert.newValue as Record<string, unknown> | null;
          const newPrice = newValueObj?.['newPriceMinor'];
          if (typeof newPrice === 'number') {
            await tx.cartItem.update({
              where: { id: alert.cartItemId },
              data: { addedPriceMinor: BigInt(newPrice) },
            });
          }
        }
      }
    });

    return this.getCart(owner);
  }

  async mergeCart(accountId: string, anonTokenHash: string): Promise<MergeCartResponse> {
    const guestCart = await this.prisma.cart.findFirst({
      where: { anonTokenHash, status: 'active' },
      include: {
        items: true,
        alerts: { where: { acknowledgedAt: null, resolvedAt: null } },
      },
    });

    if (!guestCart || guestCart.items.length === 0) {
      if (guestCart) {
        await this.prisma.cart.update({
          where: { id: guestCart.id },
          data: { status: 'merged' },
        });
      }
      return { merged: false, itemCount: 0 };
    }

    const lineCap = this.getLineCap();
    // A listing that is gone counts as no stock. Any other failure stops the merge: the guest cart
    // stays as it is and the next login tries again.
    const capOf = new Map<string, number>();
    for (const { offerId } of guestCart.items) {
      try {
        const offer = await this.offerService.get(offerId);
        const maxQty = Math.min(offer.maxQty ?? lineCap, fileCap(offer));
        capOf.set(offerId, Math.min(maxQty, Math.max(0, offer.totalAvailable), lineCap));
      } catch (err: unknown) {
        if (!(err instanceof AppError) || err.code !== 'OFFER_NOT_FOUND') throw err;
      }
    }

    try {
      const mergedCount = await this.prisma.$transaction(async (tx) => {
        let buyerCart = await tx.cart.findFirst({
          where: { accountId, status: 'active' },
          include: { items: true },
        });

        if (!buyerCart) {
          buyerCart = await tx.cart.create({
            data: {
              accountId,
              currency: 'USD',
              status: 'active',
            },
            include: { items: true },
          });
        }

        // Bump buyer cart updatedAt (M4)
        await tx.cart.update({
          where: { id: buyerCart.id },
          data: { updatedAt: new Date() },
        });

        for (const guestItem of guestCart.items) {
          const cap = capOf.get(guestItem.offerId) ?? 0;
          const existingBuyerItem = buyerCart.items.find((i) => i.offerId === guestItem.offerId);

          if (existingBuyerItem) {
            // Out of stock: the buyer's line keeps its quantity, the cart shows it as unavailable.
            if (cap <= 0) continue;
            const sumQty = existingBuyerItem.qty + guestItem.qty;
            const clampedQty = Math.min(sumQty, cap);

            await tx.cartItem.update({
              where: { id: existingBuyerItem.id },
              data: { qty: clampedQty, updatedAt: new Date() },
            });

            if (clampedQty < sumQty) {
              await tx.cartItemAlert.create({
                data: {
                  cartId: buyerCart.id,
                  cartItemId: existingBuyerItem.id,
                  changeType: 'qty_reduced',
                  severity: 'info',
                  oldValue: { combinedQty: sumQty },
                  newValue: { clampedQty },
                },
              });
            }
          } else {
            // M13: Only create new line if stock is available and cart lines < 50
            if (cap > 0 && buyerCart.items.length < MAX_CART_LINES) {
              const clampedQty = Math.min(guestItem.qty, cap);
              const newLine = await tx.cartItem.create({
                data: {
                  cartId: buyerCart.id,
                  offerId: guestItem.offerId,
                  variantId: guestItem.variantId,
                  sellerId: guestItem.sellerId,
                  qty: clampedQty,
                  addedPriceMinor: guestItem.addedPriceMinor,
                  currency: 'USD',
                  snapshot: guestItem.snapshot as Prisma.InputJsonValue,
                },
              });

              if (clampedQty < guestItem.qty) {
                await tx.cartItemAlert.create({
                  data: {
                    cartId: buyerCart.id,
                    cartItemId: newLine.id,
                    changeType: 'qty_reduced',
                    severity: 'info',
                    oldValue: { guestQty: guestItem.qty },
                    newValue: { clampedQty },
                  },
                });
              }

              buyerCart.items.push(newLine);
            }
          }
        }

        // Drop guest alerts to prevent orphan references to inactive guest cart items (M3)
        await tx.cartItemAlert.deleteMany({
          where: { cartId: guestCart.id },
        });

        // M2: Re-parent guest saved items safely without unique constraint collision (saved_item_account_offer_uq)
        const guestSavedItems = await tx.savedItem.findMany({
          where: { anonTokenHash },
        });
        const buyerSavedItems = await tx.savedItem.findMany({
          where: { accountId },
          select: { id: true, offerId: true },
        });
        const buyerOfferIds = new Set(buyerSavedItems.map((s) => s.offerId));
        let buyerSavedCount = buyerSavedItems.length;

        for (const guestSaved of guestSavedItems) {
          if (buyerOfferIds.has(guestSaved.offerId)) {
            // Buyer already saved this offer -> delete duplicate guest saved item
            await tx.savedItem.delete({ where: { id: guestSaved.id } });
          } else if (buyerSavedCount < MAX_SAVED_ITEMS) {
            // Re-parent to buyer account
            await tx.savedItem.update({
              where: { id: guestSaved.id },
              data: { accountId, anonTokenHash: null },
            });
            buyerOfferIds.add(guestSaved.offerId);
            buyerSavedCount++;
          } else {
            // Exceeds 100 limit -> delete excess guest saved item
            await tx.savedItem.delete({ where: { id: guestSaved.id } });
          }
        }

        // Mark guest cart as merged
        await tx.cart.update({
          where: { id: guestCart.id },
          data: { status: 'merged' },
        });

        await writeCartOutbox(tx, 'cart', 'cart.merged', buyerCart.id, {
          cartId: buyerCart.id,
          accountId,
          sourceAnonTokenHash: anonTokenHash,
          guestItemCount: guestCart.items.length,
        });

        const totalItems = await tx.cartItem.findMany({
          where: { cartId: buyerCart.id },
          select: { qty: true },
        });
        return totalItems.reduce((sum, i) => sum + i.qty, 0);
      });

      return { merged: true, itemCount: mergedCount };
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') {
        this.logger.warn(`Concurrent merge collision for account ${accountId}: ${err}`);
        return { merged: false, itemCount: 0 };
      }
      throw err;
    }
  }

  /** Background maintenance: Purge abandoned guest carts older than specified days (default 30). */
  async purgeAbandonedGuestCarts(
    days = 30,
  ): Promise<{ deletedCarts: number; deletedSavedItems: number }> {
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const cartsResult = await this.prisma.cart.deleteMany({
      where: {
        accountId: null,
        anonTokenHash: { not: null },
        status: 'active',
        updatedAt: { lt: cutoff },
      },
    });

    const savedResult = await this.prisma.savedItem.deleteMany({
      where: {
        accountId: null,
        anonTokenHash: { not: null },
        updatedAt: { lt: cutoff },
      },
    });

    return {
      deletedCarts: cartsResult.count,
      deletedSavedItems: savedResult.count,
    };
  }

  /** Account deletion / GDPR: Hard-delete active cart and saved items for account. */
  async deleteAccountCartData(accountId: string): Promise<void> {
    await this.prisma.cart.deleteMany({
      where: { accountId },
    });
    await this.prisma.savedItem.deleteMany({
      where: { accountId },
    });
  }
}
