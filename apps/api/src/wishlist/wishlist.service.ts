import { Inject, Injectable } from '@nestjs/common';
import {
  WISHLIST_MAX_ITEMS,
  resolveMediaUrl,
  type WishlistItemDto,
  type WishlistMergeResponse,
  type WishlistResponse,
} from '@shopnetic/contracts';
import { digitalAvailable } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadProductDepartments } from '../catalog/product-department.js';

interface LivePrice {
  priceMinor: number;
  priceFrom: boolean;
  currency: string;
  inStock: boolean;
}

/**
 * Server-backed buyer wishlist service (plan/54 SR-T12 / SR4, REPORT N3 & N4).
 * - Prices and stock are the buy box's, as on the product page.
 * - Resolves image URLs with the public storage origin.
 * - Preserves removed/archived products with `removed: true, inStock: false` (test D2).
 * - Rejects inactive/deleted products on add, enforces WISHLIST_MAX_ITEMS cap.
 */
@Injectable()
export class WishlistService {
  private readonly storageBase: string;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(API_ENV) env: ApiEnv,
  ) {
    this.storageBase = env.STORAGE_PUBLIC_BASE_URL ?? 'http://localhost:4000/uploads';
  }

  async list(accountId: string): Promise<WishlistResponse> {
    const rows = await this.prisma.wishlistItem.findMany({
      where: { accountId },
      orderBy: { createdAt: 'desc' },
      take: WISHLIST_MAX_ITEMS,
    });
    if (rows.length === 0) return { items: [], count: 0 };

    const productIds = rows.map((r) => r.productId);
    const [products, media, variants] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: productIds } },
        select: {
          id: true,
          slug: true,
          titleI18n: true,
          currency: true,
          status: true,
          deletedAt: true,
          category: { select: { slug: true } },
        },
      }),
      this.prisma.mediaAsset.findMany({
        where: {
          ownerType: 'product',
          ownerId: { in: productIds },
          kind: 'image',
          status: 'active',
        },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        select: { ownerId: true, fileKey: true, isCutout: true },
      }),
      this.prisma.variant.findMany({
        where: { productId: { in: productIds }, deletedAt: null, status: 'active' },
        select: { id: true, productId: true },
      }),
    ]);
    const [live, departments] = await Promise.all([
      this.livePrices(variants),
      loadProductDepartments(this.prisma, productIds),
    ]);
    // Department first: the storefront takes the colour from it (plan/54 SR-P3).
    const pathOf = (p: { id: string; category: { slug: string } }): string[] => {
      const root = departments.get(p.id)?.slug;
      return root && root !== p.category.slug ? [root, p.category.slug] : [p.category.slug];
    };

    const productMap = new Map(products.map((p) => [p.id, p]));
    const imageMap = new Map<string, { url: string; isCutout: boolean | null }>();
    for (const m of media) {
      if (!imageMap.has(m.ownerId)) {
        imageMap.set(m.ownerId, {
          url: resolveMediaUrl(m.fileKey, this.storageBase),
          isCutout: m.isCutout,
        });
      }
    }

    const items: WishlistItemDto[] = rows.map((row) => {
      const p = productMap.get(row.productId);
      if (!p || p.status !== 'active' || p.deletedAt !== null) {
        const titleObj = (p?.titleI18n as Record<string, string> | undefined) ?? {};
        return {
          id: row.id,
          productId: row.productId,
          slug: p && !p.deletedAt ? p.slug : null,
          title: titleObj['en'] ?? Object.values(titleObj)[0] ?? 'Unavailable product',
          imageUrl: p ? (imageMap.get(p.id)?.url ?? null) : null,
          priceMinor: null,
          priceFrom: false,
          currency: p?.currency ?? 'USD',
          inStock: false,
          removed: true,
          categoryPath: p ? pathOf(p) : [],
          departmentName: departments.get(row.productId)?.name ?? null,
          departmentColorToken: departments.get(row.productId)?.colorToken ?? null,
          imageIsCutout: imageMap.get(row.productId)?.isCutout ?? null,
          createdAt: row.createdAt.toISOString(),
        };
      }

      const titleObj = p.titleI18n as Record<string, string>;
      const price = live.get(p.id);
      return {
        id: row.id,
        productId: p.id,
        slug: p.slug,
        title: titleObj['en'] ?? Object.values(titleObj)[0] ?? p.slug,
        imageUrl: imageMap.get(p.id)?.url ?? null,
        priceMinor: price?.priceMinor ?? null,
        priceFrom: price?.priceFrom ?? false,
        currency: price?.currency ?? p.currency ?? 'USD',
        inStock: price?.inStock ?? false,
        removed: false,
        categoryPath: pathOf(p),
        departmentName: departments.get(p.id)?.name ?? null,
        departmentColorToken: departments.get(p.id)?.colorToken ?? null,
        imageIsCutout: imageMap.get(p.id)?.isCutout ?? null,
        createdAt: row.createdAt.toISOString(),
      };
    });

    return { items, count: items.length };
  }

  /**
   * What each product costs now: the buy-box winner of every option (sale and campaign prices
   * included), the lowest one shown. Sold-out options only count when nothing is in stock.
   */
  private async livePrices(
    variants: readonly { id: string; productId: string }[],
  ): Promise<Map<string, LivePrice>> {
    if (variants.length === 0) return new Map();
    const buyboxes = await this.prisma.buybox.findMany({
      where: { variantId: { in: variants.map((v) => v.id) }, winningOfferId: { not: null } },
      select: {
        variantId: true,
        winningOfferId: true,
        winningPriceMinor: true,
        winningCurrency: true,
      },
    });
    const offerIds = buyboxes.flatMap((b) => (b.winningOfferId ? [b.winningOfferId] : []));
    const [offers, digital] = await Promise.all([
      this.prisma.offer.findMany({
        where: { id: { in: offerIds }, status: 'active', deletedAt: null },
        select: {
          id: true,
          stocks: { select: { onHand: true, reserved: true, backorder: true } },
        },
      }),
      digitalAvailable(this.prisma, offerIds),
    ]);
    const inStock = new Map(
      offers.map((o) => {
        const units = digital.get(o.id);
        return [
          o.id,
          units === undefined
            ? o.stocks.some((s) => s.onHand - s.reserved > 0 || s.backorder)
            : units > 0,
        ];
      }),
    );
    const productOf = new Map(variants.map((v) => [v.id, v.productId]));
    const options = new Map<string, { priceMinor: number; currency: string; inStock: boolean }[]>();
    for (const b of buyboxes) {
      const productId = productOf.get(b.variantId);
      const stock = b.winningOfferId ? inStock.get(b.winningOfferId) : undefined;
      // `undefined`: the offer was closed after the buy box was worked out.
      if (!productId || stock === undefined || b.winningPriceMinor === null) continue;
      const list = options.get(productId) ?? [];
      list.push({
        priceMinor: Number(b.winningPriceMinor),
        currency: b.winningCurrency ?? 'USD',
        inStock: stock,
      });
      options.set(productId, list);
    }
    const out = new Map<string, LivePrice>();
    for (const [productId, all] of options) {
      const buyable = all.filter((o) => o.inStock);
      const shown = buyable.length > 0 ? buyable : all;
      const lowest = shown.reduce((a, b) => (b.priceMinor < a.priceMinor ? b : a));
      out.set(productId, {
        ...lowest,
        priceFrom: shown.some((o) => o.priceMinor !== lowest.priceMinor),
      });
    }
    return out;
  }

  async add(accountId: string, productId: string): Promise<{ saved: true; productId: string }> {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, status: 'active', deletedAt: null },
      select: { id: true },
    });
    if (!product) {
      throw new AppError('NOT_FOUND', 404, { detail: 'active product not found' });
    }

    const existing = await this.prisma.wishlistItem.findUnique({
      where: { accountId_productId: { accountId, productId } },
      select: { id: true },
    });
    if (existing) return { saved: true, productId };

    const count = await this.prisma.wishlistItem.count({ where: { accountId } });
    if (count >= WISHLIST_MAX_ITEMS) {
      throw new AppError('VALIDATION_ERROR', 422, {
        detail: `wishlist cannot hold more than ${WISHLIST_MAX_ITEMS} items`,
      });
    }

    // Two quick taps or two tabs may both get here.
    await this.prisma.wishlistItem.createMany({
      data: [{ accountId, productId }],
      skipDuplicates: true,
    });
    return { saved: true, productId };
  }

  /** Adds what the buyer saved as a guest; products no longer sold are left out. */
  async merge(accountId: string, productIds: readonly string[]): Promise<WishlistMergeResponse> {
    const wanted = [...new Set(productIds)];
    const [active, saved] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: wanted }, status: 'active', deletedAt: null },
        select: { id: true },
      }),
      this.prisma.wishlistItem.findMany({ where: { accountId }, select: { productId: true } }),
    ]);
    const activeIds = new Set(active.map((p) => p.id));
    const savedIds = new Set(saved.map((w) => w.productId));
    const fresh = wanted.filter((id) => activeIds.has(id) && !savedIds.has(id));
    const added = fresh.slice(0, Math.max(0, WISHLIST_MAX_ITEMS - savedIds.size));
    if (added.length > 0) {
      const now = Date.now();
      await this.prisma.wishlistItem.createMany({
        // One millisecond apart keeps the guest's order (newest first).
        data: added.map((productId, i) => ({
          accountId,
          productId,
          createdAt: new Date(now - i),
        })),
        skipDuplicates: true,
      });
    }
    return { added: added.length, overLimit: fresh.length - added.length };
  }

  async clear(accountId: string): Promise<{ cleared: number }> {
    const { count } = await this.prisma.wishlistItem.deleteMany({ where: { accountId } });
    return { cleared: count };
  }

  async remove(
    accountId: string,
    productId: string,
  ): Promise<{ removed: true; productId: string }> {
    await this.prisma.wishlistItem.deleteMany({
      where: { accountId, productId },
    });
    return { removed: true, productId };
  }
}
