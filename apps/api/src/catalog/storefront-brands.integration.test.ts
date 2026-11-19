import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { NotFoundException } from '@nestjs/common';
import { StorefrontService } from './storefront.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SearchService } from '../search/search.service.js';
import { loadApiEnv } from '../config/env.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('StorefrontService brands endpoints (integration)', () => {
  let prisma: PrismaClient;
  let service: StorefrontService;
  const stamp = Date.now();
  const s = (x: string): string => `itest-brand-${stamp}-${x}`;

  let activeBrandId: string;
  let activeBrandSlug: string;
  let zeroProductBrandId: string;
  let zeroProductBrandSlug: string;
  let deletedBrandId: string;
  let deletedBrandSlug: string;
  let mergedSourceId: string;
  let mergedSourceSlug: string;
  let chainedMergeId: string;
  let chainedMergeSlug: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const env = loadApiEnv();

    activeBrandSlug = s('apple');
    zeroProductBrandSlug = s('sony');
    deletedBrandSlug = s('panasonic');
    mergedSourceSlug = s('beats-old');
    chainedMergeSlug = s('beats-v1');

    // Mock searchService returning brandSlug facet distribution and single brand count
    const mockSearchService = {
      getBrandProductCounts: async () => ({
        [activeBrandSlug]: 12,
        [zeroProductBrandSlug]: 0,
      }),
      getBrandProductCount: async (slug: string) => (slug === activeBrandSlug ? 12 : 0),
    } as SearchService;

    service = new StorefrontService(prisma as PrismaService, env, mockSearchService);

    // 1. Create target active brand
    const active = await prisma.brand.create({
      data: {
        name: 'Apple Inc',
        slug: activeBrandSlug,
        status: 'active',
      },
    });
    activeBrandId = active.id;

    // 2. Create brand with 0 products
    const zero = await prisma.brand.create({
      data: {
        name: 'Sony Corp',
        slug: zeroProductBrandSlug,
        status: 'active',
      },
    });
    zeroProductBrandId = zero.id;

    // 3. Create deleted brand
    const del = await prisma.brand.create({
      data: {
        name: 'Panasonic',
        slug: deletedBrandSlug,
        status: 'active',
        deletedAt: new Date(),
      },
    });
    deletedBrandId = del.id;

    // 4. Create merged brand (points to activeBrand)
    const merged = await prisma.brand.create({
      data: {
        name: 'Beats Electronics',
        slug: mergedSourceSlug,
        status: 'active',
        deletedAt: new Date(),
        mergedIntoBrandId: activeBrandId,
      },
    });
    mergedSourceId = merged.id;

    // 5. Create chained merge (chained -> merged -> active)
    const chained = await prisma.brand.create({
      data: {
        name: 'Beats V1',
        slug: chainedMergeSlug,
        status: 'active',
        deletedAt: new Date(),
        mergedIntoBrandId: merged.id,
      },
    });
    chainedMergeId = chained.id;
  });

  afterAll(async () => {
    const ids = [
      activeBrandId,
      zeroProductBrandId,
      deletedBrandId,
      mergedSourceId,
      chainedMergeId,
    ].filter(Boolean);
    if (ids.length > 0) {
      await prisma.brand.deleteMany({
        where: { id: { in: ids } },
      });
    }
  });

  it('getBrandDirectory returns active brands with productCount > 0 and hides 0-product brands', async () => {
    const dir = await service.getBrandDirectory();
    const slugs = dir.brands.map((b) => b.slug);

    expect(slugs).toContain(activeBrandSlug);
    expect(slugs).not.toContain(zeroProductBrandSlug);
    expect(slugs).not.toContain(deletedBrandSlug);
    expect(slugs).not.toContain(mergedSourceSlug);

    const activeItem = dir.brands.find((b) => b.slug === activeBrandSlug);
    expect(activeItem?.productCount).toBe(12);
  });

  it('getBrandBySlug returns canonical brand for active live brand', async () => {
    const res = await service.getBrandBySlug(activeBrandSlug);
    expect(res.kind).toBe('canonical');
    if (res.kind === 'canonical') {
      expect(res.brand.name).toBe('Apple Inc');
      expect(res.brand.productCount).toBe(12);
    }
  });

  it('getBrandBySlug returns redirect for merged brand target', async () => {
    const res = await service.getBrandBySlug(mergedSourceSlug);
    expect(res.kind).toBe('redirect');
    if (res.kind === 'redirect') {
      expect(res.canonicalSlug).toBe(activeBrandSlug);
    }
  });

  it('getBrandBySlug resolves chained merge target to final active brand', async () => {
    const res = await service.getBrandBySlug(chainedMergeSlug);
    expect(res.kind).toBe('redirect');
    if (res.kind === 'redirect') {
      expect(res.canonicalSlug).toBe(activeBrandSlug);
    }
  });

  it('getBrandBySlug throws NotFoundException for soft-deleted brand with no merge', async () => {
    await expect(service.getBrandBySlug(deletedBrandSlug)).rejects.toThrow(NotFoundException);
  });

  it('getBrandBySlug throws NotFoundException for non-existent brand', async () => {
    await expect(service.getBrandBySlug('completely-non-existent-brand')).rejects.toThrow(
      NotFoundException,
    );
  });
});
