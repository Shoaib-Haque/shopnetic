import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import type { Actor } from '@shopnetic/auth';
import {
  searchDocumentSchema,
  slotItemCreateBodySchema,
  type AdminSlotItem,
  type SearchDocument,
  type SlotItemCreateBody,
} from '@shopnetic/contracts';
import { PrismaClient, type Prisma } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { StorefrontCampaignsService } from '../catalog/storefront-campaigns.service.js';
import { StorefrontSlotsService } from '../catalog/storefront-slots.service.js';
import { AppError } from '../common/app-error.js';
import { loadApiEnv } from '../config/env.js';
import { SlotsService } from './slots.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const HOUR = 3_600_000;
/** Far in the future, so items of other tests or seeds are never in these dates. */
const NOW = new Date('2090-06-01T12:00:00.000Z');
const at = (hours: number): string => new Date(NOW.getTime() + hours * HOUR).toISOString();
const tag = randomUUID().slice(0, 8);

describe.skipIf(!hasDb)('Storefront slots (plan/49 CM-T42 – CM-T50)', () => {
  const prisma = new PrismaClient();
  const env = loadApiEnv({ NODE_ENV: 'test', DATABASE_URL: 'postgresql://localhost/unused' });
  const files = new Map<string, Buffer>();
  const storage = {
    readFileBuffer: async (key: string) => {
      const file = files.get(key);
      if (!file) throw new Error('missing');
      return file;
    },
  };
  const slots = new SlotsService(
    prisma as never,
    new AuditService(prisma as never),
    storage as never,
    env,
  );
  const search = {
    findInStockByProductIds: vi.fn(),
    search: vi.fn(),
  };
  const storefront = new StorefrontSlotsService(
    prisma as never,
    search as never,
    new StorefrontCampaignsService(prisma as never, env),
    env,
  );

  let actor: Actor;
  let sellerId: string;
  let warehouseId: string;
  const owner = randomUUID();
  const image = `slot/${owner}/1-ab-desktop-x.png`;
  const phone = `slot/${owner}/1-ab-mobile-x.png`;
  const small = `slot/${owner}/2-ab-desktop-x.png`;
  const panelPhoto = `slot/${owner}/1-ab-panel-x.png`;
  const panelCutout = `slot/${owner}/2-ab-panel-x.png`;
  /** grand → parent → child, and `other`. */
  const cat = { grand: '', parent: '', child: '', other: '' };
  const slugOf = (name: keyof typeof cat): string => `s${tag}-${name}`;
  const products: { id: string; offerId: string }[] = [];
  const pid = (n: number): string => products[n]?.id ?? '';
  const pids = (n: number): string[] => products.slice(0, n).map((p) => p.id);

  beforeAll(async () => {
    const png = (width: number, height: number): Promise<Buffer> =>
      sharp({ create: { width, height, channels: 3, background: '#123456' } })
        .png()
        .toBuffer();
    files.set(image, await png(1200, 375));
    files.set(phone, await png(750, 500));
    files.set(small, await png(400, 200));
    files.set(panelPhoto, await png(600, 800));
    files.set(
      panelCutout,
      await sharp({
        create: {
          width: 600,
          height: 600,
          channels: 4,
          background: { r: 9, g: 9, b: 9, alpha: 0 },
        },
      })
        .png()
        .toBuffer(),
    );

    const account = await prisma.account.create({
      data: { email: `slots-${tag}@test.local`, plane: 'staff', status: 'active' },
    });
    actor = { accountId: account.id, plane: 'staff', grants: [] };
    const seller = await prisma.seller.create({
      data: { accountId: account.id, legalName: 'Slots LLC', status: 'approved', country: 'US' },
    });
    sellerId = seller.id;
    await prisma.shop.create({ data: { sellerId, slug: `s${tag}-shop`, displayName: 'Slots' } });
    const address = {
      line1: '1 Main',
      city: 'LA',
      state: 'CA',
      postalCode: '90001',
      country: 'US',
    };
    warehouseId = (await prisma.warehouse.create({ data: { sellerId, name: 'WH', address } })).id;

    let path = '';
    let parentId: string | null = null;
    for (const name of ['grand', 'parent', 'child', 'other'] as const) {
      if (name === 'other') [path, parentId] = ['', null];
      const row: { id: string } = await prisma.category.create({
        data: { slug: slugOf(name), nameI18n: { en: `Cat ${name}` }, parentId },
      });
      path = `${path ? `${path}.` : ''}${slugOf(name).replace(/-/g, '_')}`;
      await prisma.$executeRaw`UPDATE "catalog"."category" SET "path" = ${path}::ltree WHERE "id" = ${row.id}::uuid`;
      cat[name] = row.id;
      parentId = row.id;
    }
    for (let i = 0; i < 5; i += 1) {
      const product = await prisma.product.create({
        data: {
          slug: `s${tag}-p${i}`,
          titleI18n: { en: `Product ${i}` },
          categoryId: cat.child,
          status: 'active',
          currency: 'USD',
        },
      });
      const variant = await prisma.variant.create({
        data: {
          productId: product.id,
          skuCode: `S${tag}-${i}`,
          comboSignature: randomUUID(),
          status: 'active',
        },
      });
      const offer = await prisma.offer.create({
        data: {
          sellerId,
          variantId: variant.id,
          priceMinor: 2000n,
          currency: 'USD',
          status: 'active',
        },
      });
      await prisma.stock.create({
        data: { offerId: offer.id, warehouseId, onHand: 5, reserved: 0 },
      });
      products.push({ id: product.id, offerId: offer.id });
    }
  });

  const clear = async (): Promise<void> => {
    await prisma.slotItem.deleteMany({ where: { createdBy: actor.accountId } });
    const campaigns = { createdBy: actor.accountId };
    await prisma.campaignEntry.deleteMany({ where: { campaign: campaigns } });
    await prisma.platformCampaign.deleteMany({ where: campaigns });
  };

  beforeEach(async () => {
    await clear();
    await prisma.category.updateMany({
      where: { id: { in: Object.values(cat) } },
      data: { isActive: true, deletedAt: null },
    });
    await prisma.stock.updateMany({
      where: { warehouseId },
      data: { onHand: 5, backorder: false },
    });
    search.findInStockByProductIds.mockReset();
    search.findInStockByProductIds.mockImplementation(async (ids: string[]) =>
      // The index answers in its own order.
      [...ids].reverse().map(doc),
    );
    search.search.mockReset();
    search.search.mockResolvedValue({ hits: pids(3).map(doc) });
  });

  afterAll(async () => {
    await clear();
    const ids = products.map((p) => p.id);
    await prisma.stock.deleteMany({ where: { warehouseId } });
    await prisma.offerPriceHistory.deleteMany({ where: { offer: { sellerId } } });
    await prisma.offer.deleteMany({ where: { sellerId } });
    await prisma.variant.deleteMany({ where: { productId: { in: ids } } });
    await prisma.product.deleteMany({ where: { id: { in: ids } } });
    for (const id of Object.values(cat).reverse())
      await prisma.category.deleteMany({ where: { id } });
    await prisma.warehouse.deleteMany({ where: { sellerId } });
    await prisma.shop.deleteMany({ where: { sellerId } });
    await prisma.seller.deleteMany({ where: { id: sellerId } });
    // The account stays: audit rows are append-only and point to it.
    await prisma.$disconnect();
  });

  function doc(productId: string): SearchDocument {
    return searchDocumentSchema.parse({
      id: `var_${productId}`,
      variantId: productId,
      productId,
      sku: 'x',
      slug: productId,
      titleI18n: { en: 'x' },
      title: 'x',
      categoryId: cat.child,
      priceRangeMinor: { min: 2000, max: 2000 },
      inStock: true,
      createdAt: 1,
      updatedAt: 1,
    });
  }

  const HERO = {
    slot: 'home_hero',
    targetKind: 'url',
    targetUrl: '/search',
    title: { en: 'Hero' },
    imageKey: image,
  };
  const RAIL = { slot: 'home_rail', targetKind: 'products', title: { en: 'Rail' } };
  const bodyOf = (patch: object): SlotItemCreateBody =>
    slotItemCreateBodySchema.parse({ startsAt: at(-1), ...patch });
  const create = (patch: object = {}): Promise<AdminSlotItem> =>
    slots.create(actor, bodyOf({ ...HERO, ...patch }), {}, NOW);
  const rail = (patch: object = {}): Promise<AdminSlotItem> =>
    create({ ...RAIL, targetUrl: null, imageKey: null, targetProductIds: pids(4), ...patch });
  /** plan/54 SR-T11: a home panel of the `grand` department, where all products are. */
  const aisle = (patch: object = {}): Promise<AdminSlotItem> =>
    rail({
      slot: 'home_aisle',
      categoryId: cat.grand,
      title: { en: 'Headline' },
      targetProductIds: pids(3),
      ...patch,
    });
  const bestSellers = (on: keyof typeof cat): object => ({
    targetKind: 'category',
    targetProductIds: [],
    categoryId: cat[on],
    targetCategoryId: cat[on],
  });
  const featured = (patch: object): Promise<AdminSlotItem> =>
    rail({ slot: 'search_featured', targetProductIds: pids(2), ...patch });
  const banner = (on: keyof typeof cat, patch: object = {}): Promise<AdminSlotItem> =>
    create({ slot: 'category_banner', categoryId: cat[on], title: { en: on }, ...patch });
  const campaign = (data: object = {}) =>
    prisma.platformCampaign.create({
      data: {
        slug: `s${randomUUID().slice(0, 12)}`,
        type: 'event',
        name: { en: 'Winter sale' },
        status: 'live',
        startsAt: new Date(at(-24)),
        endsAt: new Date(at(24)),
        applicationsCloseAt: new Date(at(-48)),
        minDiscountBps: 1000,
        platformShareBps: 0,
        bannerKey: 'campaign/x/1-ab-desktop-x.png',
        bannerMobileKey: 'campaign/x/1-ab-mobile-x.png',
        createdBy: actor.accountId,
        ...data,
      },
    });
  const listed = async (id: string): Promise<AdminSlotItem> => {
    const row = await prisma.slotItem.findUniqueOrThrow({ where: { id } });
    const page = await slots.list({ slot: row.slot, state: 'active' }, NOW);
    const item = page.items.find((i) => i.id === id);
    if (!item) throw new Error('not listed');
    return item;
  };
  const problem = async (run: Promise<unknown>): Promise<{ code: string; fields: string[] }> => {
    const err: unknown = await run.then(
      () => null,
      (e: unknown) => e,
    );
    if (!(err instanceof AppError)) throw err ?? new Error('was accepted');
    return { code: err.code, fields: (err.fields ?? []).map((f) => `${f.field}:${f.rule}`) };
  };

  describe('what is accepted (CM-T42, CM-T45)', () => {
    it('checks images, targets and the end date', async () => {
      const noBanner = await campaign({ bannerKey: null, bannerMobileKey: null });
      const toNoBanner = {
        targetKind: 'campaign',
        targetUrl: null,
        targetCampaignId: noBanner.id,
      };
      const cases: [object, string][] = [
        [{ imageKey: 'campaign/x/1-ab-desktop-x.png' }, 'imageKey:invalid_banner_key'],
        [{ imageKey: `slot/${owner}/missing.png` }, 'imageKey:banner_not_found'],
        [{ imageKey: small }, 'imageKey:banner_too_small'],
        [{ imageMobileKey: `slot/${owner}/missing.png` }, 'imageMobileKey:banner_not_found'],
        [{ ...toNoBanner, imageKey: null }, 'imageKey:image_required'],
        [{ ...toNoBanner, targetCampaignId: randomUUID() }, 'targetCampaignId:not_found'],
        [{ startsAt: at(-2), endsAt: at(-1) }, 'endsAt:past'],
      ];
      for (const [patch, field] of cases) {
        expect(await problem(create(patch))).toEqual({ code: 'VALIDATION_ERROR', fields: [field] });
      }
      expect(await problem(rail({ targetProductIds: [...pids(3), randomUUID()] }))).toEqual({
        code: 'VALIDATION_ERROR',
        fields: ['targetProductIds:not_found'],
      });
      expect((await create({ ...toNoBanner, imageMobileKey: phone })).imageKey).toBe(image);
    });

    it('saves a link without the language', async () => {
      expect((await create({ targetUrl: '/en/c/mugs' })).targetUrl).toBe('/c/mugs');
    });

    it('uses name and banner of the campaign, or the name of the category', async () => {
      const c = await campaign();
      const byCampaign = await create({
        targetKind: 'campaign',
        targetUrl: null,
        targetCampaignId: c.id,
        title: null,
        imageKey: null,
      });
      expect(byCampaign.resolvedTitle).toEqual({ en: 'Winter sale' });
      expect(byCampaign.imageUrl).toContain('campaign/x/1-ab-desktop-x.png');
      const byCategory = await create({
        targetKind: 'category',
        targetUrl: null,
        targetCategoryId: cat.other,
        title: null,
      });
      expect(byCategory.resolvedTitle).toEqual({ en: 'Cat other' });
      const home = await storefront.getHomeSlots(NOW);
      expect(home.hero.map((h) => [h.title.en, h.href, h.campaign?.slug ?? null])).toEqual([
        ['Winter sale', `/campaigns/${c.slug}`, c.slug],
        ['Cat other', `/c/${slugOf('other')}`, null],
      ]);
      expect(home.hero[0]?.imageMobileUrl).toContain('campaign/x/1-ab-mobile-x.png');
    });
  });

  describe('campaign panel (plan/54 SR-T10)', () => {
    const shown = async () => (await storefront.getHomeSlots(NOW)).hero.map((h) => h.panel);

    it('gives a hero banner its colour and picture, and knows a photo from a cutout', async () => {
      const cutout = await create({ colorToken: 'sport', panelImageKey: panelCutout });
      expect(cutout).toMatchObject({ colorToken: 'sport', panelImageKey: panelCutout });
      expect(cutout.panelImageUrl).toContain(panelCutout);
      await create({ colorToken: 'tech', panelImageKey: panelPhoto });
      await create();
      expect(await shown()).toEqual([
        { colorToken: 'sport', imageUrl: cutout.panelImageUrl, isPhoto: false },
        { colorToken: 'tech', imageUrl: expect.stringContaining(panelPhoto), isPhoto: true },
        null,
      ]);
    });

    it('keeps what it knows on an edit, follows a new picture, and can be removed', async () => {
      const item = await create({ colorToken: 'sport', panelImageKey: panelCutout });
      const edit = (from: AdminSlotItem, patch: object) =>
        slots.update(
          actor,
          item.id,
          { ...bodyOf({ ...HERO, ...patch }), expectedUpdatedAt: from.updatedAt },
          {},
          NOW,
        );
      const recoloured = await edit(item, { colorToken: 'home', panelImageKey: panelCutout });
      expect(await shown()).toMatchObject([{ colorToken: 'home', isPhoto: false }]);
      const photo = await edit(recoloured, { colorToken: 'home', panelImageKey: panelPhoto });
      expect(await shown()).toMatchObject([{ isPhoto: true }]);
      await edit(photo, {});
      expect(await shown()).toEqual([null]);
    });

    it('needs both, only on the home hero, and a large enough picture', async () => {
      const paths = (patch: object): string[] => {
        const parsed = slotItemCreateBodySchema.safeParse({ startsAt: at(-1), ...HERO, ...patch });
        return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'));
      };
      expect(paths({ colorToken: 'sport' })).toEqual(['panelImageKey']);
      expect(paths({ panelImageKey: panelPhoto })).toEqual(['colorToken']);
      expect(
        paths({
          slot: 'category_banner',
          categoryId: cat.child,
          colorToken: 'sport',
          panelImageKey: panelPhoto,
        }),
      ).toEqual(['colorToken', 'panelImageKey']);
      for (const [panelImageKey, rule] of [
        [small, 'banner_too_small'],
        [`slot/${owner}/missing.png`, 'banner_not_found'],
        ['product/x.png', 'invalid_banner_key'],
      ]) {
        expect(await problem(create({ colorToken: 'sport', panelImageKey }))).toEqual({
          code: 'VALIDATION_ERROR',
          fields: [`panelImageKey:${rule}`],
        });
      }
    });

    it('is checked by the database too', async () => {
      const item = await create();
      await expect(
        prisma.slotItem.update({ where: { id: item.id }, data: { colorToken: 'sport' } }),
      ).rejects.toThrow('slot_item_panel_chk');
    });
  });

  describe('home panels (plan/54 SR-T11)', () => {
    const shown = async () => (await storefront.getHomeSlots(NOW)).aisles;

    it('shows the chosen products in order, with the department and its colour', async () => {
      await prisma.category.update({ where: { id: cat.grand }, data: { colorToken: 'sport' } });
      const item = await aisle({ targetProductIds: [pid(2), pid(0), pid(1)] });
      expect(await shown()).toMatchObject([
        {
          id: item.id,
          title: { en: 'Headline' },
          department: {
            slug: slugOf('grand'),
            name: { en: 'Cat grand' },
            colorToken: 'sport',
          },
          href: `/c/${slugOf('grand')}`,
          products: [{ productId: pid(2) }, { productId: pid(0) }, { productId: pid(1) }],
        },
      ]);
      expect(search.search).not.toHaveBeenCalled();
    });

    it('fills free and sold-out places with best sellers, never one product twice', async () => {
      const item = await aisle({ targetProductIds: [pid(4), pid(1)] });
      await prisma.stock.updateMany({
        where: { offerId: products[4]?.offerId ?? '' },
        data: { onHand: 0 },
      });
      expect((await shown())[0]?.products.map((p) => p.productId)).toEqual([
        pid(1),
        pid(0),
        pid(2),
      ]);
      expect((await listed(item.id)).visibility).toEqual({
        visible: true,
        reason: null,
        showableCount: 1,
        totalCount: 2,
      });
      expect(search.search).toHaveBeenCalledWith(
        expect.objectContaining({ categoryPath: slugOf('grand'), sortBy: 'best_selling' }),
      );
    });

    it('works with best sellers only, and hides without any product', async () => {
      const item = await aisle(bestSellers('grand'));
      expect((await shown())[0]?.products).toHaveLength(3);
      await prisma.stock.updateMany({ where: { warehouseId }, data: { onHand: 0 } });
      expect((await listed(item.id)).visibility).toEqual({ visible: false, reason: 'no_products' });
      expect(await shown()).toEqual([]);
    });

    it('is left out when the search fails; the rest of home still answers', async () => {
      await aisle(bestSellers('grand'));
      const hero = await create();
      search.search.mockRejectedValue(new Error('search down'));
      const home = await storefront.getHomeSlots(NOW);
      expect(home.aisles).toEqual([]);
      expect(home.hero.map((h) => h.id)).toEqual([hero.id]);
    });

    it('takes top-level departments, their own products, and each department once', async () => {
      expect(await problem(aisle({ categoryId: cat.child }))).toEqual({
        code: 'VALIDATION_ERROR',
        fields: ['categoryId:not_department'],
      });
      expect(await problem(aisle({ categoryId: cat.other }))).toEqual({
        code: 'VALIDATION_ERROR',
        fields: ['targetProductIds:not_in_department'],
      });
      const first = await aisle({ endsAt: at(5) });
      expect((await problem(aisle())).code).toBe('SLOT_OVERLAP');
      const later = await aisle({ startsAt: at(5) });
      const other = await aisle(bestSellers('other'));
      expect(
        await slots.order(
          actor,
          { slot: 'home_aisle', itemIds: [other.id, first.id, later.id] },
          {},
          NOW,
        ),
      ).toEqual({ ordered: 3 });
    });

    it('is checked by the database too', async () => {
      const item = await aisle();
      for (const data of [
        { categoryId: null },
        { targetProductIds: pids(4) },
        { targetKind: 'url' as const, targetProductIds: [], targetUrl: '/x' },
      ]) {
        await expect(prisma.slotItem.update({ where: { id: item.id }, data })).rejects.toThrow(
          /slot_item_aisle_chk/,
        );
      }
    });
  });

  describe('places (CM-T43)', () => {
    it('refuses a sixth hero item and names the others', async () => {
      for (let i = 1; i <= 5; i += 1) await create({ title: { en: `Hero ${i}` } });
      const err = await create().catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'SLOT_FULL', status: 409 });
      expect(err instanceof AppError && err.fields?.map((f) => f.message)).toEqual(
        [1, 2, 3, 4, 5].map((i) => `Hero ${i}`),
      );
    });

    it('allows items one after another, and finds the moment in the middle that is full', async () => {
      for (let i = 0; i < 4; i += 1) await create({ startsAt: at(-1), endsAt: at(10) });
      await create({ startsAt: at(-1), endsAt: at(5) });
      await create({ startsAt: at(5), endsAt: at(8) });
      expect((await problem(create({ startsAt: at(4), endsAt: at(6) }))).code).toBe('SLOT_FULL');
      expect((await problem(create({ startsAt: at(6) }))).code).toBe('SLOT_FULL');
      await create({ startsAt: at(8) });
    });

    it('does not count the edited item itself', async () => {
      const items = [];
      for (let i = 0; i < 5; i += 1) items.push(await create());
      const last = items[4];
      if (!last) throw new Error('no item');
      const saved = await slots.update(
        actor,
        last.id,
        { ...bodyOf({ ...HERO, title: { en: 'New' } }), expectedUpdatedAt: last.updatedAt },
        {},
        NOW,
      );
      expect(saved.resolvedTitle).toEqual({ en: 'New' });
    });

    it('gives the last place to one of two requests at the same time', async () => {
      for (let round = 0; round < 5; round += 1) {
        await prisma.slotItem.deleteMany({ where: { createdBy: actor.accountId } });
        for (let i = 0; i < 4; i += 1) await create();
        const results = await Promise.allSettled([create(), create(), create()]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(await prisma.slotItem.count({ where: { createdBy: actor.accountId } })).toBe(5);
      }
    });

    it('allows one banner per category, also when the first one is hidden', async () => {
      const c = await campaign({ status: 'cancelled' });
      await banner('parent', { targetKind: 'campaign', targetUrl: null, targetCampaignId: c.id });
      expect((await problem(banner('parent'))).code).toBe('SLOT_OVERLAP');
      await banner('child');
      await banner('other', { endsAt: at(5) });
      await banner('other', { startsAt: at(5) });
    });

    it('compares Featured rows by category and shared keyword', async () => {
      await featured({ keywords: ['mug', 'cup'] });
      await featured({ keywords: ['mug'], categoryId: cat.child });
      await featured({ keywords: [], categoryId: cat.child });
      await featured({ keywords: ['tea'] });
      for (const clash of [
        { keywords: ['plate', 'cup'] },
        { keywords: ['mug', 'x1'], categoryId: cat.child },
        { keywords: [], categoryId: cat.child },
      ]) {
        expect((await problem(featured(clash))).code).toBe('SLOT_OVERLAP');
      }
    });
  });

  describe('on or hidden (CM-T44)', () => {
    const toCampaign = (id: string): object => ({
      targetKind: 'campaign',
      targetUrl: null,
      targetProductIds: [],
      targetCampaignId: id,
    });
    const onHome = async (id: string): Promise<boolean> => {
      const home = await storefront.getHomeSlots(NOW);
      return [...home.hero, ...home.rails].some((x) => x.id === id);
    };

    it.each<[string, Prisma.PlatformCampaignUncheckedUpdateInput]>([
      ['campaign_not_public', { status: 'open' }],
      ['campaign_not_public', { status: 'cancelled' }],
      ['campaign_ended', { status: 'ended' }],
      // The sweeper has not run yet.
      ['campaign_ended', { status: 'live', endsAt: new Date(at(-0.01)) }],
      ['no_image', { bannerKey: null }],
    ])('hides a hero item: %s %o', async (reason, change) => {
      const c = await campaign();
      const item = await create({ ...toCampaign(c.id), imageKey: null });
      expect(await onHome(item.id)).toBe(true);
      await prisma.platformCampaign.update({ where: { id: c.id }, data: change });
      expect((await listed(item.id)).visibility).toEqual({ visible: false, reason });
      expect(await onHome(item.id)).toBe(false);
    });

    it('shows a hero item for a scheduled campaign, but not a rail', async () => {
      const c = await campaign({ status: 'scheduled', startsAt: new Date(at(1)) });
      const hero = await create(toCampaign(c.id));
      const row = await rail(toCampaign(c.id));
      expect(await onHome(hero.id)).toBe(true);
      expect((await listed(row.id)).visibility.reason).toBe('campaign_not_live');
      expect(await onHome(row.id)).toBe(false);
    });

    it('hides a campaign rail without a product, shows it with one', async () => {
      const c = await campaign();
      const item = await rail(toCampaign(c.id));
      expect((await listed(item.id)).visibility.reason).toBe('no_products');
      await prisma.campaignEntry.create({
        data: {
          campaignId: c.id,
          offerId: products[0]?.offerId ?? '',
          sellerId,
          startsAt: c.startsAt,
          endsAt: c.endsAt,
          liveFrom: c.startsAt,
          campaignPriceMinor: 1500n,
          referencePriceMinor: 2000n,
          fundingBaseMinor: 2000n,
          origin: 'applied',
          status: 'approved',
        },
      });
      expect((await listed(item.id)).visibility.visible).toBe(true);
      const home = await storefront.getHomeSlots(NOW);
      expect(home.rails).toMatchObject([
        { id: item.id, href: `/campaigns/${c.slug}`, products: [{ productId: pid(0) }] },
      ]);
    });

    it.each([
      ['inactive category', 'child', { isActive: false }],
      ['archived category', 'child', { deletedAt: new Date() }],
      ['archived parent category', 'grand', { deletedAt: new Date() }],
    ] as const)('hides everything on or to an %s', async (_name, which, change) => {
      const target = {
        targetKind: 'category',
        targetUrl: null,
        targetProductIds: [],
        targetCategoryId: cat.child,
      };
      const items = [
        await create(target),
        await rail(target),
        await banner('child'),
        await featured({ categoryId: cat.child, keywords: [] }),
      ];
      for (const i of items) expect((await listed(i.id)).visibility.visible).toBe(true);
      await prisma.category.update({ where: { id: cat[which] }, data: change });
      for (const i of items) {
        expect((await listed(i.id)).visibility).toEqual({
          visible: false,
          reason: 'category_hidden',
        });
      }
      expect(await storefront.getHomeSlots(NOW)).toEqual({ hero: [], aisles: [], rails: [] });
      expect(await storefront.getCategoryBanner(slugOf('child'), NOW)).toBeNull();
      expect(await storefront.getFeatured({ category: slugOf('child') }, NOW)).toBeNull();
    });

    it('leaves products out one by one and keeps the order of the admin', async () => {
      const item = await rail({ targetProductIds: [pid(3), pid(0), pid(2), pid(1)] });
      await prisma.stock.updateMany({
        where: { offerId: products[0]?.offerId ?? '' },
        data: { onHand: 0 },
      });
      const admin = await listed(item.id);
      expect(admin.visibility).toEqual({
        visible: true,
        reason: null,
        showableCount: 3,
        totalCount: 4,
      });
      expect(admin.targetProducts.map((p) => [p.title.en, p.canShow])).toEqual([
        ['Product 3', true],
        ['Product 0', false],
        ['Product 2', true],
        ['Product 1', true],
      ]);
      const home = await storefront.getHomeSlots(NOW);
      expect(home.rails[0]?.products.map((p) => p.productId)).toEqual([pid(3), pid(2), pid(1)]);

      await prisma.stock.updateMany({ where: { warehouseId }, data: { onHand: 0 } });
      expect((await listed(item.id)).visibility.reason).toBe('no_products');
      await prisma.stock.updateMany({ where: { warehouseId }, data: { backorder: true } });
      expect((await listed(item.id)).visibility.showableCount).toBe(4);
    });

    it('takes the products of a department from its sub-categories', async () => {
      const item = await rail({
        targetKind: 'category',
        targetProductIds: [],
        targetCategoryId: cat.grand,
        title: null,
      });
      expect((await listed(item.id)).visibility.visible).toBe(true);
      const home = await storefront.getHomeSlots(NOW);
      expect(home.rails[0]).toMatchObject({
        href: `/c/${slugOf('grand')}`,
        title: { en: 'Cat grand' },
      });
      expect(search.search).toHaveBeenCalledWith(
        expect.objectContaining({
          categoryPath: slugOf('grand'),
          sortBy: 'best_selling',
          inStockOnly: true,
          limit: 12,
        }),
      );
    });

    it('shows nothing before the start and after the end', async () => {
      await create({ startsAt: at(1) });
      const item = await create({ startsAt: at(-2), endsAt: at(1) });
      expect((await storefront.getHomeSlots(NOW)).hero.map((h) => h.id)).toEqual([item.id]);
      expect((await storefront.getHomeSlots(new Date(at(1)))).hero.map((h) => h.id)).not.toContain(
        item.id,
      );
    });

    it('still answers hero and banner when search is down (CM-T49), without private fields', async () => {
      await create();
      await rail();
      await banner('child');
      await featured({ keywords: ['mug'] });
      search.findInStockByProductIds.mockRejectedValue(new Error('down'));
      const home = await storefront.getHomeSlots(NOW);
      expect(home.hero).toHaveLength(1);
      expect(home.rails).toEqual([]);
      expect(await storefront.getCategoryBanner(slugOf('child'), NOW)).not.toBeNull();
      expect(await storefront.getFeatured({ q: 'mug' }, NOW)).toBeNull();
      expect(JSON.stringify(home)).not.toContain(actor.accountId);
    });
  });

  describe('category banner (CM-T47)', () => {
    const titleOn = async (name: keyof typeof cat): Promise<string | undefined> =>
      (await storefront.getCategoryBanner(slugOf(name), NOW))?.title.en;

    it('takes the own banner, else the nearest parent’s', async () => {
      expect(await titleOn('child')).toBeUndefined();
      await banner('grand');
      expect(await titleOn('child')).toBe('grand');
      const parent = await banner('parent');
      expect(await titleOn('child')).toBe('parent');
      await banner('child');
      expect([await titleOn('child'), await titleOn('parent'), await titleOn('grand')]).toEqual([
        'child',
        'parent',
        'grand',
      ]);
      expect(await titleOn('other')).toBeUndefined();
      // A hidden banner of the nearest parent gives way to the next one.
      await prisma.slotItem.deleteMany({ where: { categoryId: cat.child } });
      await slots.endNow(actor, parent.id, { expectedUpdatedAt: parent.updatedAt }, {}, NOW);
      expect(await titleOn('child')).toBe('grand');
    });

    it('knows when it points to the page it stands on', async () => {
      const to = { targetKind: 'category', targetUrl: null, targetCategoryId: cat.child };
      await banner('grand', to);
      const onChild = await storefront.getCategoryBanner(slugOf('child'), NOW);
      expect(onChild).toMatchObject({
        isSelfTarget: true,
        href: `/c/${slugOf('grand')}/${slugOf('parent')}/${slugOf('child')}`,
      });
      expect((await storefront.getCategoryBanner(slugOf('parent'), NOW))?.isSelfTarget).toBe(false);
      await banner('other', { targetUrl: `/en/c/${slugOf('other')}?sortBy=newest` });
      expect((await storefront.getCategoryBanner(slugOf('other'), NOW))?.isSelfTarget).toBe(true);
    });
  });

  describe('Featured row (CM-T48)', () => {
    it('follows the matching table', async () => {
      await featured({ title: { en: 'keyword' }, keywords: ['café mug', 'mug'] });
      await featured({ title: { en: 'both' }, keywords: ['mug'], categoryId: cat.parent });
      await featured({ title: { en: 'category' }, keywords: [], categoryId: cat.grand });
      await featured({ title: { en: 'near' }, keywords: [], categoryId: cat.parent });
      const row = async (q?: string, on?: keyof typeof cat): Promise<string | undefined> =>
        (
          await storefront.getFeatured(
            { ...(q ? { q } : {}), ...(on ? { category: slugOf(on) } : {}) },
            NOW,
          )
        )?.title?.en;

      expect(await row(' MUG ')).toBe('keyword');
      expect(await row('Cafe   Mug')).toBe('keyword');
      expect(await row('mugs')).toBeUndefined();
      expect(await row('blue mug')).toBeUndefined();
      expect(await row('mu')).toBeUndefined();
      expect(await row('mug', 'child')).toBe('both');
      expect(await row('mug', 'grand')).toBe('keyword');
      expect(await row('mug', 'other')).toBe('keyword');
      expect(await row(undefined, 'grand')).toBe('category');
      expect(await row(undefined, 'child')).toBe('near');
      expect(await row('shoe', 'child')).toBeUndefined();
      expect(await row(undefined, 'other')).toBeUndefined();
      expect(await row()).toBeUndefined();
    });
  });

  describe('order, edit, end, delete (CM-T50)', () => {
    const ids = async (): Promise<string[]> =>
      (await slots.list({ slot: 'home_hero', state: 'active' }, NOW)).items.map((i) => i.id);

    it('saves the order, keeps it for new items and does not touch updated_at', async () => {
      const a = await create();
      const b = await create();
      const later = await create({ startsAt: at(5) });
      await slots.order(actor, { slot: 'home_hero', itemIds: [b.id, later.id, a.id] }, {}, NOW);
      const c = await create();
      expect(await ids()).toEqual([b.id, a.id, c.id]);
      expect((await storefront.getHomeSlots(NOW)).hero.map((h) => h.id)).toEqual([
        b.id,
        a.id,
        c.id,
      ]);
      expect((await listed(a.id)).updatedAt).toBe(a.updatedAt);

      for (const old of [
        [b.id, a.id, later.id],
        [b.id, a.id, later.id, c.id, c.id],
        [b.id, a.id, later.id, randomUUID()],
      ]) {
        expect(
          (await problem(slots.order(actor, { slot: 'home_hero', itemIds: old }, {}, NOW))).code,
        ).toBe('CONFLICT');
      }
    });

    it('guards edits by updated_at, and ended items are read-only', async () => {
      const item = await create({ endsAt: at(5) });
      const body = { ...bodyOf(HERO), expectedUpdatedAt: item.updatedAt };
      const saved = await slots.update(actor, item.id, body, {}, NOW);
      expect((await problem(slots.update(actor, item.id, body, {}, NOW))).code).toBe('CONFLICT');
      await slots.endNow(actor, item.id, { expectedUpdatedAt: saved.updatedAt }, {}, NOW);
      const ended = (await slots.list({ slot: 'home_hero', state: 'ended' }, NOW)).items[0];
      expect(ended).toMatchObject({ id: item.id, state: 'ended' });
      const again = { ...body, expectedUpdatedAt: ended?.updatedAt ?? '' };
      expect((await problem(slots.update(actor, item.id, again, {}, NOW))).code).toBe(
        'CAMPAIGN_CLOSED',
      );
    });

    it('deletes only before the start, ends only after it, and audits every change', async () => {
      const started = await create();
      const planned = await create({ startsAt: at(5) });
      expect((await problem(slots.remove(actor, started.id, {}, NOW))).code).toBe(
        'CAMPAIGN_CLOSED',
      );
      const version = { expectedUpdatedAt: planned.updatedAt };
      expect((await problem(slots.endNow(actor, planned.id, version, {}, NOW))).code).toBe(
        'CAMPAIGN_CLOSED',
      );
      await slots.order(actor, { slot: 'home_hero', itemIds: [planned.id, started.id] }, {}, NOW);
      await slots.remove(actor, planned.id, {}, NOW);
      const edited = await slots.update(
        actor,
        started.id,
        { ...bodyOf({ ...HERO, title: { en: 'Renamed' } }), expectedUpdatedAt: started.updatedAt },
        {},
        NOW,
      );
      await slots.endNow(actor, started.id, { expectedUpdatedAt: edited.updatedAt }, {}, NOW);
      expect((await problem(slots.remove(actor, planned.id, {}, NOW))).code).toBe('NOT_FOUND');

      const audit = await prisma.auditEvent.findMany({
        where: {
          actorAccountId: actor.accountId,
          targetId: { in: [started.id, planned.id, 'home_hero'] },
        },
        orderBy: { createdAt: 'asc' },
      });
      expect(audit.map((a) => a.action).slice(-6)).toEqual([
        'slot_item.created',
        'slot_item.created',
        'slot_item.reordered',
        'slot_item.deleted',
        'slot_item.updated',
        'slot_item.ended',
      ]);
      const update = audit.find((a) => a.action === 'slot_item.updated');
      expect(update?.before).toMatchObject({ title: { en: 'Hero' } });
      expect(update?.after).toMatchObject({ title: { en: 'Renamed' } });
    });
  });
});
