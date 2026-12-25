import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { PrismaClient } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { StorefrontCampaignsService } from '../catalog/storefront-campaigns.service.js';
import { StorefrontService } from '../catalog/storefront.service.js';
import { loadApiEnv, type ApiEnv } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SearchService } from '../search/search.service.js';
import { CampaignEntriesService } from './campaign-entries.service.js';
import { CampaignsService } from './campaigns.service.js';

const SKIP_MSG = 'Requires scratch DATABASE_URL (name containing "scratch")';
const RUN_INTEGRATION =
  Boolean(process.env['DATABASE_URL']) && process.env['DATABASE_URL']!.includes('scratch');

const testEnv: ApiEnv = loadApiEnv({
  NODE_ENV: 'test',
  DATABASE_URL: process.env['DATABASE_URL'] ?? 'postgresql://localhost:5433/scratch',
  STORAGE_PUBLIC_BASE_URL: 'http://localhost:4000/uploads',
  MEILISEARCH_HOST: 'http://localhost:7700',
  MEILISEARCH_API_KEY: 'test',
  MEILISEARCH_INDEX_PRODUCTS: 'products',
});

describe.runIf(RUN_INTEGRATION)('CM3a Landing API & Price State (integration)', () => {
  let prisma: PrismaClient;
  let storefrontCampaigns: StorefrontCampaignsService;
  let storefront: StorefrontService;
  let campaignsService: CampaignsService;
  let entriesService: CampaignEntriesService;

  const createdAccounts: string[] = [];
  const createdSellers: string[] = [];
  const createdProducts: string[] = [];
  const createdCategories: string[] = [];
  const createdCampaigns: string[] = [];

  let sellerActor: Actor;
  let sellerId: string;
  let warehouseId: string;
  let childCatId: string;
  let otherCatId: string;
  const parentCatSlug = `cm3a-parent-${randomUUID().slice(0, 8)}`;
  const childCatSlug = `cm3a-child-${randomUUID().slice(0, 8)}`;
  const otherCatSlug = `cm3a-other-${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const prismaSvc = prisma as object as PrismaService;
    const audit = new AuditService(prismaSvc);
    storefrontCampaigns = new StorefrontCampaignsService(prismaSvc, testEnv);
    storefront = new StorefrontService(prismaSvc, testEnv, {} as SearchService);
    campaignsService = new CampaignsService(prismaSvc, audit);
    entriesService = new CampaignEntriesService(prismaSvc, audit, campaignsService);

    const sellerAcc = await prisma.account.create({
      data: {
        email: `cm3a-seller-${randomUUID().slice(0, 8)}@test.local`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    createdAccounts.push(sellerAcc.id);
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAcc.id,
        legalName: 'CM3a Seller LLC',
        status: 'approved',
        country: 'US',
      },
    });
    sellerId = seller.id;
    createdSellers.push(seller.id);
    await prisma.shop.create({
      data: {
        sellerId: seller.id,
        slug: `cm3a-shop-${randomUUID().slice(0, 8)}`,
        displayName: 'CM3a Shop',
      },
    });
    const warehouse = await prisma.warehouse.create({
      data: {
        sellerId: seller.id,
        name: 'CM3a WH',
        address: { line1: '1 Main', city: 'LA', state: 'CA', postalCode: '90001', country: 'US' },
      },
    });
    warehouseId = warehouse.id;

    sellerActor = {
      accountId: sellerAcc.id,
      plane: 'marketplace',
      grants: [
        {
          role: Role.SELLER,
          scopeType: 'seller',
          scopeId: seller.id,
          permissions: [Permission.SELLER_CAMPAIGNS_JOIN],
        },
      ],
    };

    // Create parent -> child categories + another category with ltree paths
    const parent = await prisma.category.create({
      data: { slug: parentCatSlug, nameI18n: { en: 'CM3a Parent' } },
    });
    createdCategories.push(parent.id);
    const parentLtree = parentCatSlug.replace(/-/g, '_');
    await prisma.$executeRawUnsafe(
      `UPDATE "catalog"."category" SET "path" = $1::ltree WHERE "id" = $2::uuid`,
      parentLtree,
      parent.id,
    );

    const child = await prisma.category.create({
      data: { slug: childCatSlug, nameI18n: { en: 'CM3a Child' }, parentId: parent.id },
    });
    childCatId = child.id;
    createdCategories.push(child.id);
    const childLtree = `${parentLtree}.${childCatSlug.replace(/-/g, '_')}`;
    await prisma.$executeRawUnsafe(
      `UPDATE "catalog"."category" SET "path" = $1::ltree WHERE "id" = $2::uuid`,
      childLtree,
      child.id,
    );

    const other = await prisma.category.create({
      data: { slug: otherCatSlug, nameI18n: { en: 'CM3a Other' } },
    });
    otherCatId = other.id;
    createdCategories.push(other.id);
    await prisma.$executeRawUnsafe(
      `UPDATE "catalog"."category" SET "path" = $1::ltree WHERE "id" = $2::uuid`,
      otherCatSlug.replace(/-/g, '_'),
      other.id,
    );
  });

  afterAll(async () => {
    if (!prisma) return;
    if (createdCampaigns.length > 0) {
      await prisma.campaignEntry.deleteMany({ where: { campaignId: { in: createdCampaigns } } });
      await prisma.platformCampaign.deleteMany({ where: { id: { in: createdCampaigns } } });
    }
    if (createdProducts.length > 0) {
      const variants = await prisma.variant.findMany({
        where: { productId: { in: createdProducts } },
        select: { id: true },
      });
      const vIds = variants.map((v) => v.id);
      if (vIds.length > 0) {
        const offers = await prisma.offer.findMany({
          where: { variantId: { in: vIds } },
          select: { id: true },
        });
        const oIds = offers.map((o) => o.id);
        if (oIds.length > 0) {
          await prisma.stock.deleteMany({ where: { offerId: { in: oIds } } });
          await prisma.offerPriceHistory.deleteMany({ where: { offerId: { in: oIds } } });
          await prisma.offer.deleteMany({ where: { id: { in: oIds } } });
        }
        await prisma.variant.deleteMany({ where: { id: { in: vIds } } });
      }
      await prisma.product.deleteMany({ where: { id: { in: createdProducts } } });
    }
    if (createdCategories.length > 0) {
      await prisma.category.deleteMany({ where: { id: { in: createdCategories } } });
    }
    if (createdSellers.length > 0) {
      await prisma.warehouse.deleteMany({ where: { sellerId: { in: createdSellers } } });
      await prisma.shop.deleteMany({ where: { sellerId: { in: createdSellers } } });
      await prisma.seller.deleteMany({ where: { id: { in: createdSellers } } });
    }
    if (createdAccounts.length > 0) {
      await prisma.account.deleteMany({ where: { id: { in: createdAccounts } } });
    }
    await prisma.$disconnect();
  });

  async function createOffer(opts: {
    categoryId: string;
    priceMinor: bigint;
    salePriceMinor?: bigint;
    productId?: string;
    skuSuffix?: string;
  }) {
    let productId = opts.productId;
    let productSlug = `cm3a-prod-${randomUUID().slice(0, 8)}`;
    if (!productId) {
      const prod = await prisma.product.create({
        data: {
          slug: productSlug,
          titleI18n: { en: `Product ${productSlug}` },
          categoryId: opts.categoryId,
          status: 'active',
          currency: 'USD',
        },
      });
      productId = prod.id;
      createdProducts.push(prod.id);
    } else {
      const p = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
      productSlug = p.slug;
    }

    const variant = await prisma.variant.create({
      data: {
        productId,
        skuCode: `CM3A-${randomUUID().slice(0, 8)}${opts.skuSuffix ?? ''}`,
        comboSignature: randomUUID(),
        status: 'active',
      },
    });

    const offer = await prisma.offer.create({
      data: {
        sellerId,
        variantId: variant.id,
        priceMinor: opts.priceMinor,
        salePriceMinor: opts.salePriceMinor ?? null,
        currency: 'USD',
        status: 'active',
      },
    });
    await prisma.stock.create({
      data: { offerId: offer.id, warehouseId, onHand: 20, reserved: 0, safetyStock: 0 },
    });
    return { productId, productSlug, variantId: variant.id, offerId: offer.id };
  }

  it('returns 404 for draft/open/cancelled, no products for scheduled/ended, and lists only scheduled+live', async () => {
    const now = new Date();
    const past = new Date(now.getTime() - 3600_000);
    const future = new Date(now.getTime() + 3600_000);
    const future2 = new Date(now.getTime() + 7200_000);

    const mkCampaign = async (
      status: 'draft' | 'open' | 'scheduled' | 'live' | 'ended' | 'cancelled',
      startsAt = past,
      endsAt = future,
    ) => {
      const slug = `cm3a-${status}-${randomUUID().slice(0, 6)}`;
      const c = await prisma.platformCampaign.create({
        data: {
          slug,
          type: 'event',
          name: { en: `Campaign ${status}` },
          startsAt,
          endsAt,
          applicationsCloseAt: new Date(startsAt.getTime() - 1000),
          minDiscountBps: 1000,
          platformShareBps: 0,
          status,
          createdBy: createdAccounts[0]!,
        },
      });
      createdCampaigns.push(c.id);
      return c;
    };

    const draft = await mkCampaign('draft', future, future2);
    const open = await mkCampaign('open', future, future2);
    const cancelled = await mkCampaign('cancelled', past, future);
    const scheduled = await mkCampaign('scheduled', future, future2);
    const endedByDate = await mkCampaign('live', new Date(past.getTime() - 3600_000), past);

    for (const hidden of [draft, open, cancelled]) {
      await expect(
        storefrontCampaigns.getPublicCampaignBySlug(hidden.slug, now),
      ).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        storefrontCampaigns.getPublicCampaignProducts(
          hidden.slug,
          { category: '', sort: 'discount_desc', page: 1 },
          now,
        ),
      ).rejects.toMatchObject({ status: 404 });
    }

    // Scheduled has an entry attached, yet returns NO products and NO prices
    const schedOffer = await createOffer({ categoryId: childCatId, priceMinor: 2000n });
    await prisma.campaignEntry.create({
      data: {
        campaignId: scheduled.id,
        offerId: schedOffer.offerId,
        sellerId,
        campaignPriceMinor: 1500n,
        referencePriceMinor: 2000n,
        fundingBaseMinor: 2000n,
        origin: 'applied',
        status: 'approved',
        startsAt: scheduled.startsAt,
        endsAt: scheduled.endsAt,
      },
    });
    const schedDetail = await storefrontCampaigns.getPublicCampaignBySlug(scheduled.slug, now);
    expect(schedDetail.status).toBe('scheduled');
    const schedProds = await storefrontCampaigns.getPublicCampaignProducts(
      scheduled.slug,
      { category: '', sort: 'discount_desc', page: 1 },
      now,
    );
    expect(schedProds.products).toEqual([]);
    expect(schedProds.totalCount).toBe(0);

    // Ended by endsAt <= now (before sweeper ran)
    const endedDetail = await storefrontCampaigns.getPublicCampaignBySlug(endedByDate.slug, now);
    expect(endedDetail.status).toBe('ended');
    const endedProds = await storefrontCampaigns.getPublicCampaignProducts(
      endedByDate.slug,
      { category: '', sort: 'discount_desc', page: 1 },
      now,
    );
    expect(endedProds.products).toEqual([]);

    const publicList = await storefrontCampaigns.listPublicCampaigns(now);
    const slugs = publicList.map((c) => c.slug);
    expect(slugs).toContain(scheduled.slug);
    expect(slugs).not.toContain(draft.slug);
    expect(slugs).not.toContain(open.slug);
    expect(slugs).not.toContain(cancelled.slug);
    expect(slugs).not.toContain(endedByDate.slug);
  });

  it('matches PDP price, moves sold-out last, picks lower buyable variant, filters child categories, sorts, paginates 24/page, and hides budget/split', async () => {
    const now = new Date();
    const startsAt = new Date(now.getTime() - 3600_000);
    const endsAt = new Date(now.getTime() + 7200_000);
    const slug = `cm3a-live-${randomUUID().slice(0, 6)}`;

    const campaign = await prisma.platformCampaign.create({
      data: {
        slug,
        type: 'flash',
        name: { en: 'Live Flash' },
        startsAt,
        endsAt,
        applicationsCloseAt: new Date(startsAt.getTime() - 1000),
        minDiscountBps: 1000,
        platformShareBps: 3000,
        budgetMinor: 100_000n,
        spentMinor: 0n,
        status: 'live',
        createdBy: createdAccounts[0]!,
      },
    });
    createdCampaigns.push(campaign.id);

    // 1. Two variants of the same product -> picks lower price ($12 vs $16)
    const o1 = await createOffer({ categoryId: childCatId, priceMinor: 2000n });
    const o1Cheaper = await createOffer({
      categoryId: childCatId,
      priceMinor: 2000n,
      productId: o1.productId,
    });
    // 2. Sold-out entry -> appears at the END of the list
    const oSoldOut = await createOffer({ categoryId: otherCatId, priceMinor: 5000n });
    // 3. Own-price-lower entry -> NOT included on the campaign page
    const oOwnLower = await createOffer({
      categoryId: otherCatId,
      priceMinor: 2000n,
      salePriceMinor: 1000n,
    });

    await prisma.campaignEntry.createMany({
      data: [
        {
          campaignId: campaign.id,
          offerId: o1.offerId,
          sellerId,
          campaignPriceMinor: 1600n,
          referencePriceMinor: 2000n,
          fundingBaseMinor: 2000n,
          dealQty: 50,
          soldQty: 5,
          origin: 'applied',
          status: 'approved',
          liveFrom: startsAt,
          startsAt,
          endsAt,
        },
        {
          campaignId: campaign.id,
          offerId: o1Cheaper.offerId,
          sellerId,
          campaignPriceMinor: 1200n,
          referencePriceMinor: 2000n,
          fundingBaseMinor: 2000n,
          dealQty: 50,
          soldQty: 10,
          origin: 'applied',
          status: 'approved',
          liveFrom: startsAt,
          startsAt,
          endsAt,
        },
        {
          campaignId: campaign.id,
          offerId: oSoldOut.offerId,
          sellerId,
          campaignPriceMinor: 2500n,
          referencePriceMinor: 5000n,
          fundingBaseMinor: 5000n,
          dealQty: 10,
          soldQty: 10,
          origin: 'applied',
          status: 'sold_out',
          liveFrom: startsAt,
          liveTo: now,
          startsAt,
          endsAt,
        },
        {
          campaignId: campaign.id,
          offerId: oOwnLower.offerId,
          sellerId,
          campaignPriceMinor: 1500n,
          referencePriceMinor: 2000n,
          fundingBaseMinor: 2000n,
          dealQty: 20,
          soldQty: 0,
          origin: 'applied',
          status: 'approved',
          liveFrom: startsAt,
          startsAt,
          endsAt,
        },
      ],
    });

    // Add 23 more buyable products (total 24 buyable + 1 sold_out = 25 total -> 2 pages!)
    for (let i = 0; i < 23; i++) {
      const extra = await createOffer({
        categoryId: otherCatId,
        priceMinor: BigInt(3000 + i * 100),
      });
      await prisma.campaignEntry.create({
        data: {
          campaignId: campaign.id,
          offerId: extra.offerId,
          sellerId,
          campaignPriceMinor: BigInt(2000 + i * 100),
          referencePriceMinor: BigInt(3000 + i * 100),
          fundingBaseMinor: BigInt(3000 + i * 100),
          dealQty: 10,
          soldQty: 0,
          origin: 'applied',
          status: 'approved',
          liveFrom: startsAt,
          startsAt,
          endsAt,
        },
      });
    }

    // Check PDP price matches landing page price for o1Cheaper's product
    const pdp = await storefront.getProductBySlug(o1.productSlug);
    const pdpVariant = pdp.variants.find((v) => v.id === o1Cheaper.variantId)!;
    const pdpOffer = pdpVariant.offers.find((o) => o.id === o1Cheaper.offerId)!;
    expect(pdpOffer.campaign?.priceMinor).toBe(1200);
    expect(pdpOffer.campaign?.slug).toBe(slug);
    expect(pdpOffer.campaign?.type).toBe('flash');
    expect(pdpOffer.campaign?.dealClaimedPct).toBe(20);

    // Page 1 & Page 2 without repeats; sold-out is last (on Page 2!)
    const page1 = await storefrontCampaigns.getPublicCampaignProducts(
      slug,
      { category: '', sort: 'price_asc', page: 1 },
      now,
    );
    const page2 = await storefrontCampaigns.getPublicCampaignProducts(
      slug,
      { category: '', sort: 'price_asc', page: 2 },
      now,
    );
    expect(page1.totalCount).toBe(25);
    expect(page1.totalPages).toBe(2);
    expect(page1.products).toHaveLength(24);
    expect(page2.products).toHaveLength(1);
    const page1Ids = new Set(page1.products.map((p) => p.productId));
    expect(page1Ids.has(page2.products[0]!.productId)).toBe(false);
    expect(page2.products[0]!.productId).toBe(oSoldOut.productId);
    expect(page2.products[0]!.campaignSoldOut).toBe(true);
    expect(page2.products[0]!.dealClaimedPct).toBe(100);

    // First product on price_asc is o1Cheaper (1200), matching PDP
    expect(page1.products[0]!.productId).toBe(o1.productId);
    expect(page1.products[0]!.variantId).toBe(o1Cheaper.variantId);
    expect(page1.products[0]!.priceMinor).toBe(pdpOffer.campaign?.priceMinor);
    // Own-price-lower excluded
    expect([...page1Ids, page2.products[0]!.productId]).not.toContain(oOwnLower.productId);

    // Response leaks no budget, split, or raw unit counts
    const detail = await storefrontCampaigns.getPublicCampaignBySlug(slug, now);
    const serialized = JSON.stringify({ detail, page1 });
    expect(serialized).not.toContain('budgetMinor');
    expect(serialized).not.toContain('spentMinor');
    expect(serialized).not.toContain('platformShareBps');
    expect(serialized).not.toContain('dealQty');
    expect(serialized).not.toContain('soldQty');

    // Category filter with parent category includes child category products
    const byParent = await storefrontCampaigns.getPublicCampaignProducts(
      slug,
      { category: parentCatSlug, sort: 'discount_desc', page: 1 },
      now,
    );
    expect(byParent.totalCount).toBe(1);
    expect(byParent.products[0]!.productId).toBe(o1.productId);
    // Its top-level department, for the tile colour (plan/54 SR-P3).
    expect(byParent.products[0]!.department?.slug).toBe(parentCatSlug);

    // Sorts: discount_desc vs price_desc
    const descSort = await storefrontCampaigns.getPublicCampaignProducts(
      slug,
      { category: '', sort: 'price_desc', page: 1 },
      now,
    );
    expect(descSort.products[0]!.priceMinor).toBeGreaterThanOrEqual(
      descSort.products[1]!.priceMinor,
    );
    const discSort = await storefrontCampaigns.getPublicCampaignProducts(
      slug,
      { category: '', sort: 'discount_desc', page: 1 },
      now,
    );
    expect(discSort.products[0]!.productId).toBe(o1.productId); // 40% off ($20 -> $12)

    // Bad category / page falls back without error
    const bad = await storefrontCampaigns.getPublicCampaignProducts(
      slug,
      { category: 'does-not-exist', sort: 'discount_desc', page: 99 },
      now,
    );
    expect(bad.page).toBe(1);
    expect(bad.products).toHaveLength(24);
  });

  it('returns CM-T34 priceState and admin-only budgetShortfall on entries', async () => {
    const now = new Date();
    const startsAt = new Date(now.getTime() - 3600_000);
    const endsAt = new Date(now.getTime() + 3600_000);

    const campaign = await prisma.platformCampaign.create({
      data: {
        slug: `cm3a-state-${randomUUID().slice(0, 6)}`,
        type: 'event',
        name: { en: 'Budget State' },
        startsAt,
        endsAt,
        applicationsCloseAt: new Date(startsAt.getTime() - 1000),
        minDiscountBps: 1000,
        platformShareBps: 10_000,
        budgetMinor: 2000n,
        spentMinor: 0n,
        allowSellerContinue: true,
        status: 'live',
        createdBy: createdAccounts[0]!,
      },
    });
    createdCampaigns.push(campaign.id);

    const oBudgetOff = await createOffer({ categoryId: otherCatId, priceMinor: 5000n });
    const oContinue = await createOffer({ categoryId: otherCatId, priceMinor: 5000n });
    const oFits = await createOffer({ categoryId: otherCatId, priceMinor: 3000n });

    await prisma.campaignEntry.createMany({
      data: [
        {
          campaignId: campaign.id,
          offerId: oBudgetOff.offerId,
          sellerId,
          campaignPriceMinor: 2150n, // P = 2850 > 2000
          referencePriceMinor: 5000n,
          fundingBaseMinor: 5000n,
          sellerContinue: false,
          origin: 'applied',
          status: 'approved',
          liveFrom: startsAt,
          liveTo: now,
          startsAt,
          endsAt,
        },
        {
          campaignId: campaign.id,
          offerId: oContinue.offerId,
          sellerId,
          campaignPriceMinor: 2150n, // P = 2850 > 2000, but continues on own
          referencePriceMinor: 5000n,
          fundingBaseMinor: 5000n,
          sellerContinue: true,
          origin: 'applied',
          status: 'approved',
          liveFrom: startsAt,
          liveTo: null,
          startsAt,
          endsAt,
        },
        {
          campaignId: campaign.id,
          offerId: oFits.offerId,
          sellerId,
          campaignPriceMinor: 1500n, // P = 1500 <= 2000
          referencePriceMinor: 3000n,
          fundingBaseMinor: 3000n,
          sellerContinue: false,
          origin: 'applied',
          status: 'approved',
          liveFrom: startsAt,
          liveTo: null,
          startsAt,
          endsAt,
        },
      ],
    });

    const adminPage = await entriesService.entriesForAdmin(campaign.id, { limit: 20 });
    const byOfferAdmin = new Map(adminPage.data.map((e) => [e.offerId, e]));
    expect(byOfferAdmin.get(oBudgetOff.offerId)?.priceState).toBe('budget_off');
    expect(byOfferAdmin.get(oBudgetOff.offerId)?.budgetShortfall).toEqual({
      unitPlatformPartMinor: 2850,
      budgetLeftMinor: 2000,
    });
    expect(byOfferAdmin.get(oContinue.offerId)?.priceState).toBe('on');
    expect(byOfferAdmin.get(oFits.offerId)?.priceState).toBe('on');
    expect(byOfferAdmin.get(oFits.offerId)?.budgetShortfall).toBeNull();

    const sellerPage = await entriesService.entriesForSeller(sellerActor, campaign.id, {
      limit: 20,
    });
    const byOfferSeller = new Map(sellerPage.data.map((e) => [e.offerId, e]));
    expect(byOfferSeller.get(oBudgetOff.offerId)?.priceState).toBe('budget_off');
    expect(byOfferSeller.get(oBudgetOff.offerId)?.budgetShortfall).toBeNull();
  });
});

if (!RUN_INTEGRATION) {
  describe.skip(SKIP_MSG, () => {
    it('skipped', () => {});
  });
}
