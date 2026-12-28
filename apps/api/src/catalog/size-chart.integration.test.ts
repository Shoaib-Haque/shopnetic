import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from '@shopnetic/auth';
import {
  createSizeChartRequestSchema,
  type CreateSizeChartRequest,
  type SizeChart,
} from '@shopnetic/contracts';
import { PrismaClient } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { loadApiEnv } from '../config/env.js';
import { BrandService } from './brand.service.js';
import { loadFitSummary, loadSizeCharts } from './size-chart-lookup.js';
import { SizeChartService } from './size-chart.service.js';
import { StorefrontService } from './storefront.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const tag = randomUUID().slice(0, 8);

describe.skipIf(!hasDb)('size tables (plan/54 SR-T22)', () => {
  const prisma = new PrismaClient();
  const audit = new AuditService(prisma as never);
  const charts = new SizeChartService(prisma as never, audit);
  let actor: Actor;
  /** top → mid → leaf, and `other`. */
  const cat = { top: '', mid: '', leaf: '', other: '' };
  const brand = { a: '', b: '' };

  const body = (patch: object = {}): CreateSizeChartRequest =>
    createSizeChartRequestSchema.parse({
      categoryId: cat.top,
      title: { en: 'Tops' },
      unit: 'in',
      table: {
        columns: [
          { label: { en: 'Size' }, isMeasure: false },
          { label: { en: 'Chest' }, isMeasure: true },
        ],
        rows: [['S', '35-38']],
      },
      ...patch,
    });
  const create = (patch: object = {}): Promise<SizeChart> => charts.create(body(patch), actor, {});
  const shown = async (categoryId: string, brandId: string | null = null): Promise<string[]> =>
    (await loadSizeCharts(prisma, { categoryId, brandId })).map((c) => c.title.en ?? '');
  const code = (run: Promise<unknown>): Promise<string> =>
    run.then(
      () => 'accepted',
      (err: unknown) => (err instanceof AppError ? err.code : String(err)),
    );

  beforeAll(async () => {
    const account = await prisma.account.create({
      data: { email: `sizes-${tag}@test.local`, plane: 'staff', status: 'active' },
    });
    actor = { accountId: account.id, plane: 'staff', grants: [] };
    let path = '';
    let parentId: string | null = null;
    for (const name of ['top', 'mid', 'leaf', 'other'] as const) {
      if (name === 'other') [path, parentId] = ['', null];
      const row: { id: string } = await prisma.category.create({
        data: { slug: `z${tag}-${name}`, nameI18n: { en: `${tag} ${name}` }, parentId },
      });
      path = `${path ? `${path}.` : ''}z${tag}_${name}`;
      await prisma.$executeRaw`UPDATE "catalog"."category" SET "path" = ${path}::ltree WHERE "id" = ${row.id}::uuid`;
      cat[name] = parentId = row.id;
    }
    for (const name of ['a', 'b'] as const) {
      const row = await prisma.brand.create({
        data: { name: `Brand ${name} ${tag}`, slug: `z${tag}-${name}` },
      });
      brand[name] = row.id;
    }
  });

  const clear = () =>
    prisma.sizeChart.deleteMany({ where: { categoryId: { in: Object.values(cat) } } });
  beforeEach(clear);
  afterAll(async () => {
    await clear();
    await prisma.productReview.deleteMany({ where: { title: tag } });
    for (const id of [cat.leaf, cat.mid, cat.top, cat.other]) {
      await prisma.category.delete({ where: { id } });
    }
    await prisma.brandAlias.deleteMany({ where: { brandId: { in: Object.values(brand) } } });
    await prisma.brand.deleteMany({ where: { id: { in: Object.values(brand) } } });
    await prisma.$disconnect();
  });

  it('shows the nearest table, the brand’s own on top', async () => {
    expect(await shown(cat.leaf, brand.a)).toEqual([]);
    await create();
    expect(await shown(cat.leaf)).toEqual(['Tops']);
    await create({ categoryId: cat.mid, title: { en: 'Shirts' } });
    await create({ brandId: brand.a, title: { en: 'Brand tops' } });
    expect(await shown(cat.leaf, brand.a)).toEqual(['Brand tops', 'Shirts']);
    expect(await shown(cat.leaf, brand.b)).toEqual(['Shirts']);
    expect(await shown(cat.top)).toEqual(['Tops']);
    expect(await shown(cat.other, brand.a)).toEqual([]);
  });

  it('keeps one live table per category and brand, also for two saves at once', async () => {
    const results = await Promise.all([code(create()), code(create())]);
    expect(results.sort()).toEqual(['SIZE_CHART_EXISTS', 'accepted']);
    expect(await code(create({ brandId: brand.a }))).toBe('accepted');
    expect(await code(create({ brandId: brand.a }))).toBe('SIZE_CHART_EXISTS');
  });

  it('refuses a category or brand that is gone', async () => {
    expect(await code(create({ categoryId: randomUUID() }))).toBe('VALIDATION_ERROR');
    expect(await code(create({ brandId: randomUUID() }))).toBe('VALIDATION_ERROR');
  });

  it('guards edits, archives, restores, and writes each to the audit log', async () => {
    const chart = await create();
    const edit = (expectedUpdatedAt: string) =>
      charts.update(
        chart.id,
        { title: { en: 'New' }, unit: 'cm', table: chart.table, expectedUpdatedAt },
        actor,
        {},
      );
    const edited = await edit(chart.updatedAt);
    expect(edited).toMatchObject({ title: { en: 'New' }, unit: 'cm' });
    expect(await code(edit(chart.updatedAt))).toBe('CONFLICT');

    await charts.remove(chart.id, actor, {});
    expect(await shown(cat.top)).toEqual([]);
    expect(await code(edit(edited.updatedAt))).toBe('SIZE_CHART_ARCHIVED');
    expect((await charts.list('archived')).map((c) => c.id)).toContain(chart.id);

    const second = await create();
    expect(await code(charts.restore(chart.id, actor, {}))).toBe('SIZE_CHART_EXISTS');
    await charts.remove(second.id, actor, {});
    expect((await charts.restore(chart.id, actor, {})).deletedAt).toBeNull();
    expect((await charts.list('active')).map((c) => c.id)).toContain(chart.id);

    const events = await prisma.auditEvent.findMany({
      where: { targetType: 'size_chart', targetId: chart.id },
    });
    expect(events.map((e) => e.action).sort()).toEqual([
      'catalog.size_chart_archived',
      'catalog.size_chart_created',
      'catalog.size_chart_restored',
      'catalog.size_chart_updated',
    ]);
  });

  it('counts fit votes of published reviews, from five on', async () => {
    const product = await prisma.product.create({
      data: {
        slug: `z${tag}-p`,
        titleI18n: { en: 'Shirt' },
        categoryId: cat.leaf,
        status: 'active',
        currency: 'USD',
      },
    });
    const vote = (fitVote: string | null, status: 'published' | 'hidden' = 'published') =>
      prisma.productReview.create({
        data: {
          productId: product.id,
          accountId: randomUUID(),
          rating: 5,
          title: tag,
          body: 'Nice shirt',
          fitVote,
          status,
        },
      });
    for (const v of ['runs_small', 'runs_small', 'runs_small', 'true_to_size', null]) await vote(v);
    await vote('runs_large', 'hidden');
    expect(await loadFitSummary(prisma, product.id)).toBeNull();
    await vote('true_to_size');
    expect(await loadFitSummary(prisma, product.id)).toEqual({
      runsSmall: 3,
      trueToSize: 2,
      runsLarge: 0,
    });
    await expect(vote('huge')).rejects.toThrow('product_review_fit_vote_chk');
    await prisma.productReview.deleteMany({ where: { productId: product.id } });
    await prisma.product.delete({ where: { id: product.id } });
  });

  it('puts the tables and the department colour on the product page (SR-T3)', async () => {
    const page = new StorefrontService(prisma as never, loadApiEnv(), {} as never);
    const product = await prisma.product.create({
      data: {
        slug: `z${tag}-page`,
        titleI18n: { en: 'Shirt' },
        categoryId: cat.leaf,
        status: 'active',
        currency: 'USD',
      },
    });
    const colors = async () =>
      new Map((await page.getCategories()).map((c) => [c.id, c.colorToken] as const));
    expect((await page.getProductBySlug(product.slug)).categoryColorToken).toBeNull();
    expect((await colors()).get(cat.top)).toBeNull();

    await prisma.category.update({ where: { id: cat.top }, data: { colorToken: 'sport' } });
    await create();
    expect(await page.getProductBySlug(product.slug)).toMatchObject({
      categoryColorToken: 'sport',
      sizeCharts: [{ title: { en: 'Tops' }, brandName: null, unit: 'in' }],
      fit: null,
    });
    expect((await colors()).get(cat.top)).toBe('sport');
    await prisma.product.delete({ where: { id: product.id } });
  });

  // Last: it ends brand `a`.
  it('moves a brand’s tables on a merge, except where the target has its own', async () => {
    const moved = await create({ brandId: brand.a, title: { en: 'A tops' } });
    const kept = await create({ categoryId: cat.mid, brandId: brand.a, title: { en: 'A shirts' } });
    await create({ categoryId: cat.mid, brandId: brand.b, title: { en: 'B shirts' } });
    await new BrandService(prisma as never, audit).merge(
      brand.a,
      { intoBrandId: brand.b },
      actor,
      {},
    );
    expect((await charts.get(moved.id)).brandId).toBe(brand.b);
    expect((await charts.get(kept.id)).brandId).toBe(brand.a);
    expect(await shown(cat.mid, brand.b)).toEqual(['B shirts']);
  });
});
