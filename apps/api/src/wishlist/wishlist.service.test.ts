import { describe, expect, it, vi } from 'vitest';
import { WISHLIST_MAX_ITEMS } from '@shopnetic/contracts';
import type { ApiEnv } from '../config/env.js';
import { WishlistService } from './wishlist.service.js';

const env = { STORAGE_PUBLIC_BASE_URL: 'https://cdn.shopnetic.test/uploads' } as ApiEnv;

describe('WishlistService (plan/54 SR-T12, REPORT N3 & N4)', () => {
  it('uses buy-box/offer price & stock, full media URLs, and marks removed products', async () => {
    const prisma = {
      // `loadProductDepartments`: the department goes first in `categoryPath`.
      $queryRaw: vi.fn(async () => [
        { product_id: 'p-live', slug: 'dept', name_i18n: { en: 'Dept' }, color_token: null },
      ]),
      wishlistItem: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'w1',
            productId: 'p-live',
            createdAt: new Date('2026-12-25T10:00:00Z'),
          },
          {
            id: 'w2',
            productId: 'p-removed',
            createdAt: new Date('2026-12-24T10:00:00Z'),
          },
        ]),
      },
      product: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'p-live',
            slug: 'cotton-tee',
            titleI18n: { en: 'Cotton Tee' },
            currency: 'USD',
            status: 'active',
            deletedAt: null,
            category: { slug: 'fashion' },
          },
          {
            id: 'p-removed',
            slug: 'old-tee',
            titleI18n: { en: 'Old Tee' },
            currency: 'USD',
            status: 'archived',
            deletedAt: new Date('2026-12-25T00:00:00Z'),
            category: { slug: 'fashion' },
          },
        ]),
      },
      mediaAsset: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ ownerId: 'p-live', fileKey: 'product/p-live/main.webp' }]),
      },
      variant: {
        // The second reader is `digitalAvailable`, which asks for digital products only.
        findMany: vi.fn(async ({ where }: { where: { product?: unknown } }) =>
          where.product
            ? []
            : ['v-small', 'v-medium', 'v-large'].map((id) => ({ id, productId: 'p-live' })),
        ),
      },
      offer: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'o-small',
            variantId: 'v-small',
            stocks: [{ onHand: 5, reserved: 1, backorder: false }],
          },
          {
            id: 'o-medium',
            variantId: 'v-medium',
            stocks: [{ onHand: 9, reserved: 0, backorder: false }],
          },
          {
            id: 'o-large',
            variantId: 'v-large',
            stocks: [{ onHand: 2, reserved: 2, backorder: false }],
          },
        ]),
      },
      buybox: {
        findMany: vi.fn().mockResolvedValue(
          [
            { variantId: 'v-small', winningOfferId: 'o-small', winningPriceMinor: 1999n },
            { variantId: 'v-medium', winningOfferId: 'o-medium', winningPriceMinor: 1699n },
            // Cheapest, but sold out: must not be the shown price.
            { variantId: 'v-large', winningOfferId: 'o-large', winningPriceMinor: 999n },
          ].map((b) => ({ ...b, winningCurrency: 'USD' })),
        ),
      },
    } as never;

    const svc = new WishlistService(prisma, env);
    const res = await svc.list('acc-1');
    expect(res.count).toBe(2);
    expect(res.items[0]).toMatchObject({
      productId: 'p-live',
      priceMinor: 1699,
      priceFrom: true,
      inStock: true,
      removed: false,
      categoryPath: ['dept', 'fashion'],
      departmentName: { en: 'Dept' },
      imageUrl: 'https://cdn.shopnetic.test/uploads/product/p-live/main.webp',
    });
    expect(res.items[1]).toMatchObject({
      productId: 'p-removed',
      slug: null,
      inStock: false,
      removed: true,
      priceMinor: null,
    });
  });

  it('rejects inactive/deleted products on add', async () => {
    const prisma = {
      product: { findFirst: vi.fn().mockResolvedValue(null) },
    } as never;

    const svc = new WishlistService(prisma, env);
    await expect(svc.add('acc-1', 'p-archived')).rejects.toThrow(/active product/i);
  });

  it('enforces the WISHLIST_MAX_ITEMS cap', async () => {
    const prisma = {
      product: { findFirst: vi.fn().mockResolvedValue({ id: 'p-new' }) },
      wishlistItem: {
        findUnique: vi.fn().mockResolvedValue(null),
        count: vi.fn().mockResolvedValue(WISHLIST_MAX_ITEMS),
      },
    } as never;

    const svc = new WishlistService(prisma, env);
    await expect(svc.add('acc-1', 'p-new')).rejects.toThrow(/more than 200/i);
  });

  it('merges guest items: skips saved and unsold products, keeps the order, stops at the limit', async () => {
    const createMany = vi.fn(async (_args: { data: { productId: string; createdAt: Date }[] }) => ({
      count: 0,
    }));
    const prisma = {
      product: { findMany: vi.fn().mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }]) },
      wishlistItem: {
        findMany: vi.fn().mockResolvedValue([
          { productId: 'a' },
          ...Array.from({ length: WISHLIST_MAX_ITEMS - 2 }, (_, i) => ({
            productId: `old-${i}`,
          })),
        ]),
        createMany,
      },
    } as never;

    const svc = new WishlistService(prisma, env);
    expect(await svc.merge('acc-1', ['b', 'gone', 'a', 'b', 'c'])).toEqual({
      added: 1,
      overLimit: 1,
    });
    expect(createMany.mock.calls[0]?.[0].data.map((d) => d.productId)).toEqual(['b']);
  });
});
