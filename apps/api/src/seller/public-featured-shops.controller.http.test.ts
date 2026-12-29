import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { publicFeaturedShopSchema } from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { PublicFeaturedShopsController } from './public-featured-shops.controller.js';

const sellerId = randomUUID();
const prodId = randomUUID();
const queryRaw = vi.fn();

describe('PublicFeaturedShopsController (HTTP)', () => {
  let app: HttpApp;

  beforeAll(async () => {
    app = await startHttpApp([
      {
        controller: PublicFeaturedShopsController,
        deps: [
          { token: PrismaService, value: { $queryRaw: queryRaw } },
          {
            token: StorageService,
            value: { getEnv: () => ({ STORAGE_PUBLIC_BASE_URL: 'https://cdn.example.test' }) },
          },
        ],
      },
    ]);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    queryRaw.mockReset();
  });

  it('returns open rated shops with resolved media URLs and envelope metadata', async () => {
    queryRaw.mockResolvedValueOnce([
      {
        seller_id: sellerId,
        slug: 'apex-goods',
        display_name: 'Apex Goods',
        rating_avg: 4.85,
        rating_count: 14,
        in_stock_product_count: 5,
        department_slug: 'kitchen',
        products: [
          {
            product_id: prodId,
            slug: 'kettle-one',
            title: 'Kettle One',
            file_key: 'products/kettle.webp',
            is_cutout: true,
            dept_slug: 'kitchen',
            color_token: 'kitchen',
          },
        ],
      },
    ]);

    const res = await app.request('GET', '/catalog/featured-shops');
    expect(res.status).toBe(200);
    const body = res.body as { data: unknown[]; meta: { count: number } };
    expect(body.meta.count).toBe(1);
    const parsed = publicFeaturedShopSchema.array().parse(body.data);
    expect(parsed[0]).toEqual({
      sellerId,
      slug: 'apex-goods',
      displayName: 'Apex Goods',
      ratingAvg: 4.85,
      ratingCount: 14,
      inStockProductCount: 5,
      departmentSlug: 'kitchen',
      products: [
        {
          productId: prodId,
          slug: 'kettle-one',
          title: 'Kettle One',
          primaryImageUrl: 'https://cdn.example.test/products/kettle.webp',
          primaryImageIsCutout: true,
          categoryPath: ['kitchen'],
          categoryColorToken: 'kitchen',
        },
      ],
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('returns empty array when no eligible shops exist', async () => {
    queryRaw.mockResolvedValueOnce([]);
    const res = await app.request('GET', '/catalog/featured-shops');
    expect(res.status).toBe(200);
    const body = res.body as { data: unknown[]; meta: { count: number } };
    expect(body.data).toEqual([]);
    expect(body.meta.count).toBe(0);
  });
});
