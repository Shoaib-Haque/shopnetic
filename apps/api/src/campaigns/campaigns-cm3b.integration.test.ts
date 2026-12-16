import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { clearBuyerData } from '@shopnetic/payments';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CampaignResultsService } from './campaign-results.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('CM3b Results & Buyer Anonymize Integration (CM-T39, CM-T40)', () => {
  let prisma: PrismaClient;
  let results: CampaignResultsService;

  let buyerAId: string;
  let buyerBId: string;
  let sellerAId: string;
  let sellerBId: string;
  let offerA1Id: string;
  let offerA2Id: string;
  let offerB1Id: string;
  let variantA1Id: string;
  let variantB1Id: string;
  let productA1Id: string;
  let productB1Id: string;

  let sellerAActor: Actor;
  let campaignId: string;
  let entryA1Id: string;
  let entryA2Id: string;
  let entryA3Id: string;
  let entryB1Id: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    results = new CampaignResultsService(prisma as object as PrismaService);

    const ts = Date.now();
    const buyerA = await prisma.account.create({
      data: {
        email: `cm3b-buyer-a-${ts}@example.com`,
        plane: 'marketplace',
        status: 'active',
        buyerStatus: 'active',
      },
    });
    buyerAId = buyerA.id;

    const buyerB = await prisma.account.create({
      data: {
        email: `cm3b-buyer-b-${ts}@example.com`,
        plane: 'marketplace',
        status: 'active',
        buyerStatus: 'active',
      },
    });
    buyerBId = buyerB.id;

    const sellerUserA = await prisma.account.create({
      data: {
        email: `cm3b-seller-a-${ts}@example.com`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const sellerUserB = await prisma.account.create({
      data: {
        email: `cm3b-seller-b-${ts}@example.com`,
        plane: 'marketplace',
        status: 'active',
      },
    });

    const sellerA = await prisma.seller.create({
      data: {
        accountId: sellerUserA.id,
        legalName: 'Seller A Legal',
        country: 'US',
        status: 'approved',
        shop: {
          create: {
            slug: `cm3b-shop-a-${ts}`,
            displayName: 'Alpha Gear',
          },
        },
      },
    });
    sellerAId = sellerA.id;
    sellerAActor = {
      accountId: sellerUserA.id,
      plane: 'marketplace',
      grants: [
        {
          role: Role.SELLER,
          scopeType: 'seller',
          scopeId: sellerAId,
          permissions: [Permission.SELLER_CAMPAIGNS_JOIN],
        },
      ],
    };

    const sellerB = await prisma.seller.create({
      data: {
        accountId: sellerUserB.id,
        legalName: 'Seller B Legal',
        country: 'US',
        status: 'approved',
        shop: {
          create: {
            slug: `cm3b-shop-b-${ts}`,
            displayName: '=Beta Evil Shop',
          },
        },
      },
    });
    sellerBId = sellerB.id;

    const brand = await prisma.brand.findFirstOrThrow();
    const category = await prisma.category.findFirstOrThrow();

    const makeOffer = async (sellerId: string, suffix: string, titleEn: string) => {
      const product = await prisma.product.create({
        data: {
          slug: `cm3b-prod-${suffix}-${ts}`,
          titleI18n: { en: titleEn },
          descriptionI18n: { en: 'desc' },
          brandId: brand.id,
          categoryId: category.id,
          status: 'active',
        },
      });
      const variant = await prisma.variant.create({
        data: {
          productId: product.id,
          skuCode: `CM3B-SKU-${suffix}-${ts}`,
          comboSignature: `sig-${suffix}-${ts}`,
          status: 'active',
        },
      });
      const offer = await prisma.offer.create({
        data: {
          sellerId,
          variantId: variant.id,
          priceMinor: 8000n,
          currency: 'USD',
          status: 'active',
        },
      });
      return { productId: product.id, variantId: variant.id, offerId: offer.id };
    };

    const oA1 = await makeOffer(sellerAId, 'a1', '=SUM(1+1) Jacket');
    productA1Id = oA1.productId;
    variantA1Id = oA1.variantId;
    offerA1Id = oA1.offerId;

    const oA2 = await makeOffer(sellerAId, 'a2', 'Zero Sales Hat');
    offerA2Id = oA2.offerId;

    const oB1 = await makeOffer(sellerBId, 'b1', 'Beta Boots');
    productB1Id = oB1.productId;
    variantB1Id = oB1.variantId;
    offerB1Id = oB1.offerId;

    const now = Date.now();
    const campaign = await prisma.platformCampaign.create({
      data: {
        type: 'event',
        slug: `cm3b-results-${ts}`,
        name: { en: 'CM3b Results Sale' },
        status: 'live',
        minDiscountBps: 2000,
        platformShareBps: 2500,
        budgetMinor: 50000n,
        spentMinor: 1000n,
        allowSellerContinue: false,
        applicationsCloseAt: new Date(now - 3600_000),
        startsAt: new Date(now - 1800_000),
        endsAt: new Date(now + 86400_000),
        createdByActor: { connect: { id: buyerAId } },
      },
    });
    campaignId = campaign.id;

    const oA3 = await makeOffer(sellerAId, 'a3', 'Removed Live Scarf');
    entryA1Id = randomUUID();
    entryA2Id = randomUUID();
    entryA3Id = randomUUID();
    entryB1Id = randomUUID();

    await prisma.campaignEntry.createMany({
      data: [
        {
          id: entryA1Id,
          campaignId,
          offerId: offerA1Id,
          sellerId: sellerAId,
          status: 'approved',
          origin: 'applied',
          referencePriceMinor: 8000n,
          campaignPriceMinor: 6000n,
          liveFrom: new Date(now - 1800_000),
          startsAt: new Date(now - 1800_000),
          endsAt: new Date(now + 86400_000),
        },
        {
          id: entryA2Id,
          campaignId,
          offerId: offerA2Id,
          sellerId: sellerAId,
          status: 'approved',
          origin: 'applied',
          referencePriceMinor: 8000n,
          campaignPriceMinor: 6000n,
          liveFrom: new Date(now - 1800_000),
          startsAt: new Date(now - 1800_000),
          endsAt: new Date(now + 86400_000),
        },
        {
          id: entryA3Id,
          campaignId,
          offerId: oA3.offerId,
          sellerId: sellerAId,
          status: 'removed',
          origin: 'applied',
          referencePriceMinor: 8000n,
          campaignPriceMinor: 6000n,
          liveFrom: new Date(now - 1800_000),
          startsAt: new Date(now - 1800_000),
          endsAt: new Date(now + 86400_000),
        },
        {
          id: entryB1Id,
          campaignId,
          offerId: offerB1Id,
          sellerId: sellerBId,
          status: 'approved',
          origin: 'applied',
          referencePriceMinor: 8000n,
          campaignPriceMinor: 6000n,
          liveFrom: new Date(now - 1800_000),
          startsAt: new Date(now - 1800_000),
          endsAt: new Date(now + 86400_000),
        },
      ],
    });

    // Order 1: Seller A1 (qty 2, unitPriceMinor 8000, coupon discounts platform 500 + seller 300) + Seller A3 (qty 1, unitPriceMinor 8000) in SAME order!
    const order1 = await prisma.order.create({
      data: {
        orderNumber: `CM3B-ORD1-${ts}`,
        accountId: buyerAId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: `cm3b-ord1-${ts}`,
        itemsSubtotalMinor: 18000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 17200n,
        discountTotalMinor: 800n,
        shippingAddress: { city: 'NY' },
      },
    });
    const sub1 = await prisma.subOrder.create({
      data: {
        orderId: order1.id,
        sellerId: sellerAId,
        sellerNameSnapshot: 'Alpha Gear',
        itemsSubtotalMinor: 18000n,
        shippingMinor: 0n,
        taxMinor: 0n,
        totalMinor: 17200n,
      },
    });
    const line1a = await prisma.orderLine.create({
      data: {
        subOrderId: sub1.id,
        offerId: offerA1Id,
        variantId: variantA1Id,
        productId: productA1Id,
        titleSnapshot: { en: '=SUM(1+1) Jacket' },
        qty: 2,
        unitPriceMinor: 8000n,
        lineTotalMinor: 11200n,
        taxMinor: 0n,
        platformDiscountMinor: 500n,
        sellerDiscountMinor: 300n,
      },
    });
    const line1b = await prisma.orderLine.create({
      data: {
        subOrderId: sub1.id,
        offerId: oA3.offerId,
        variantId: oA3.variantId,
        productId: oA3.productId,
        titleSnapshot: { en: 'Removed Live Scarf' },
        qty: 1,
        unitPriceMinor: 8000n,
        lineTotalMinor: 6000n,
        taxMinor: 0n,
      },
    });
    await prisma.campaignUse.create({
      data: {
        entryId: entryA1Id,
        campaignId,
        orderId: order1.id,
        subOrderId: sub1.id,
        orderLineId: line1a.id,
        accountId: buyerAId,
        qty: 2,
        platformPartMinor: 1000n,
      },
    });
    await prisma.campaignUse.create({
      data: {
        entryId: entryA3Id,
        campaignId,
        orderId: order1.id,
        subOrderId: sub1.id,
        orderLineId: line1b.id,
        accountId: buyerAId,
        qty: 1,
        platformPartMinor: 0n,
      },
    });

    // Order 2: Reversed parcel for A1 (qty 1) -> excluded from sales/orders/units/D, counted in cancelledUnits
    const order2 = await prisma.order.create({
      data: {
        orderNumber: `CM3B-ORD2-${ts}`,
        accountId: buyerBId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: `cm3b-ord2-${ts}`,
        itemsSubtotalMinor: 6000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 6000n,
        shippingAddress: { city: 'NY' },
      },
    });
    const sub2 = await prisma.subOrder.create({
      data: {
        orderId: order2.id,
        sellerId: sellerAId,
        sellerNameSnapshot: 'Alpha Gear',
        itemsSubtotalMinor: 6000n,
        shippingMinor: 0n,
        taxMinor: 0n,
        totalMinor: 6000n,
      },
    });
    const line2 = await prisma.orderLine.create({
      data: {
        subOrderId: sub2.id,
        offerId: offerA1Id,
        variantId: variantA1Id,
        productId: productA1Id,
        titleSnapshot: { en: '=SUM(1+1) Jacket' },
        qty: 1,
        unitPriceMinor: 8000n,
        lineTotalMinor: 6000n,
        taxMinor: 0n,
      },
    });
    await prisma.campaignUse.create({
      data: {
        entryId: entryA1Id,
        campaignId,
        orderId: order2.id,
        subOrderId: sub2.id,
        orderLineId: line2.id,
        accountId: buyerBId,
        qty: 1,
        platformPartMinor: 500n,
        reversedAt: new Date(now - 60_000),
      },
    });

    // Order 3: Seller B1 (qty 1) -> proves seller A isolation
    const order3 = await prisma.order.create({
      data: {
        orderNumber: `CM3B-ORD3-${ts}`,
        accountId: buyerBId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: `cm3b-ord3-${ts}`,
        itemsSubtotalMinor: 6000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 6000n,
        shippingAddress: { city: 'LA' },
      },
    });
    const sub3 = await prisma.subOrder.create({
      data: {
        orderId: order3.id,
        sellerId: sellerBId,
        sellerNameSnapshot: '=Beta Evil Shop',
        itemsSubtotalMinor: 6000n,
        shippingMinor: 0n,
        taxMinor: 0n,
        totalMinor: 6000n,
      },
    });
    const line3 = await prisma.orderLine.create({
      data: {
        subOrderId: sub3.id,
        offerId: offerB1Id,
        variantId: variantB1Id,
        productId: productB1Id,
        titleSnapshot: { en: 'Beta Boots' },
        qty: 1,
        unitPriceMinor: 8000n,
        lineTotalMinor: 6000n,
        taxMinor: 0n,
      },
    });
    await prisma.campaignUse.create({
      data: {
        entryId: entryB1Id,
        campaignId,
        orderId: order3.id,
        subOrderId: sub3.id,
        orderLineId: line3.id,
        accountId: buyerBId,
        qty: 1,
        platformPartMinor: 0n,
      },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('computes exact worked example, excludes reversed uses, counts distinct orders, ignores coupon discounts, keeps 0-sales & removed-with-liveFrom, and matches spentMinor', async () => {
    const adminEntries = await results.getForAdmin(campaignId, { view: 'entries', page: 1 });

    // A1: 2 units @ 6000 instead of 8000, coupon doesn't change sales/D, reversed parcel excluded from sales & counted in cancelledUnits
    const a1 = adminEntries.entries.find((e) => e.entryId === entryA1Id);
    expect(a1).toMatchObject({
      orders: 1,
      units: 2,
      salesMinor: 12000,
      discountMinor: 4000,
      platformPaidMinor: 1000,
      sellerPaidMinor: 3000,
      cancelledUnits: 1,
    });

    // A2: 0-sales live entry present
    const a2 = adminEntries.entries.find((e) => e.entryId === entryA2Id);
    expect(a2).toMatchObject({ orders: 0, units: 0, salesMinor: 0, cancelledUnits: 0 });

    // A3: removed entry with liveFrom present
    const a3 = adminEntries.entries.find((e) => e.entryId === entryA3Id);
    expect(a3).toMatchObject({ orders: 1, units: 1, salesMinor: 6000, discountMinor: 2000 });

    // Overall campaign totals: Order 1 (Seller A1 + A3) + Order 3 (Seller B1) => 2 distinct orders!
    expect(adminEntries.totals).toEqual({
      orders: 2,
      units: 4,
      salesMinor: 24000,
      discountMinor: 8000,
      platformPaidMinor: 1000,
      sellerPaidMinor: 7000,
      cancelledUnits: 1,
    });
    expect(adminEntries.totals.platformPaidMinor).toBe(adminEntries.spentMinor);

    // Admin seller view
    const adminSellers = await results.getForAdmin(campaignId, { view: 'sellers', page: 1 });
    expect(adminSellers.sellers).toHaveLength(2);
    const sA = adminSellers.sellers.find((s) => s.sellerId === sellerAId);
    expect(sA).toMatchObject({
      entryCount: 3,
      orders: 1, // Order 1 had both A1 and A3 -> distinct order count is 1!
      units: 3,
      salesMinor: 18000,
      discountMinor: 6000,
      platformPaidMinor: 1000,
      sellerPaidMinor: 5000,
      cancelledUnits: 1,
    });

    // Formula neutralization in CSV
    const csvRes = await results.exportCsvForAdmin(campaignId, 'entries');
    expect(csvRes.csv).toContain("'=SUM(1+1) Jacket");
    expect(csvRes.csv).toContain("'=Beta Evil Shop");
  });

  it('isolates seller A from seller B and omits platform budget/spent in seller JSON and CSV', async () => {
    const sellerRes = await results.getForSeller(sellerAActor, campaignId, { page: 1 });
    expect(sellerRes.entries.every((e) => e.sellerId === sellerAId)).toBe(true);
    expect(sellerRes.entries.find((e) => e.entryId === entryB1Id)).toBeUndefined();
    expect(sellerRes.totals).toEqual({
      orders: 1,
      units: 3,
      salesMinor: 18000,
      discountMinor: 6000,
      platformPaidMinor: 1000,
      sellerPaidMinor: 5000,
      cancelledUnits: 1,
    });
    expect('budgetMinor' in sellerRes).toBe(false);
    expect('spentMinor' in sellerRes).toBe(false);

    const sellerCsv = await results.exportCsvForSeller(sellerAActor, campaignId);
    expect(sellerCsv.csv).not.toContain('Beta Boots');
    expect(sellerCsv.csv).not.toContain('Beta Evil Shop');
  });

  it('paginates >50 entries (50 on page 1, remaining on page 2) while CSV exports all rows', async () => {
    const ts = Date.now();
    const now = Date.now();
    const bigCampaign = await prisma.platformCampaign.create({
      data: {
        type: 'event',
        slug: `cm3b-big-${ts}`,
        name: { en: 'Big Campaign' },
        status: 'live',
        minDiscountBps: 1000,
        platformShareBps: 0,
        allowSellerContinue: false,
        applicationsCloseAt: new Date(now - 3600_000),
        startsAt: new Date(now - 1800_000),
        endsAt: new Date(now + 86400_000),
        createdByActor: { connect: { id: buyerAId } },
      },
    });
    const offers = await prisma.offer.findMany({
      where: { campaignEntries: { none: {} } },
      take: 52,
      select: { id: true, sellerId: true },
    });
    expect(offers.length).toBe(52);
    await prisma.campaignEntry.createMany({
      data: offers.map((o) => ({
        campaignId: bigCampaign.id,
        offerId: o.id,
        sellerId: o.sellerId,
        status: 'approved',
        origin: 'applied',
        referencePriceMinor: 5000n,
        campaignPriceMinor: 4000n,
        liveFrom: new Date(now - 1800_000),
        startsAt: new Date(now - 1800_000),
        endsAt: new Date(now + 86400_000),
      })),
    });

    const p1 = await results.getForAdmin(bigCampaign.id, { view: 'entries', page: 1 });
    expect(p1.totalCount).toBe(52);
    expect(p1.totalPages).toBe(2);
    expect(p1.entries).toHaveLength(50);

    const p2 = await results.getForAdmin(bigCampaign.id, { view: 'entries', page: 2 });
    expect(p2.entries).toHaveLength(2);

    const csv = await results.exportCsvForAdmin(bigCampaign.id, 'entries');
    const dataLines = csv.csv.trim().split('\n').slice(1);
    expect(dataLines).toHaveLength(52);
  });

  it('deletes only the anonymized buyer reminders in clearBuyerData', async () => {
    const now = Date.now();
    const upcoming = await prisma.platformCampaign.create({
      data: {
        type: 'event',
        slug: `cm3b-anon-${now}`,
        name: { en: 'Anon Test' },
        status: 'scheduled',
        minDiscountBps: 1000,
        platformShareBps: 0,
        allowSellerContinue: false,
        applicationsCloseAt: new Date(now - 3600_000),
        startsAt: new Date(now + 3600_000),
        endsAt: new Date(now + 86400_000),
        createdByActor: { connect: { id: buyerAId } },
      },
    });
    await prisma.campaignReminder.createMany({
      data: [
        { campaignId: upcoming.id, accountId: buyerAId },
        { campaignId: upcoming.id, accountId: buyerBId },
      ],
    });

    await prisma.$transaction((tx) => clearBuyerData(tx, buyerAId));

    const remaining = await prisma.campaignReminder.findMany({
      where: { campaignId: upcoming.id },
    });
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.accountId).toBe(buyerBId);
  });
});
