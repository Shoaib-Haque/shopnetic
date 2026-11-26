import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { loadApiEnv } from '../config/env.js';
import type { PaymentOperationsService } from '../payment/payment-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SearchIndexQueueService } from '../queue/search-index-queue.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ReportsDisputesService } from './reports-disputes.service.js';
import { ReviewsService } from './reviews.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('Reports & Disputes DB integration (Batch 15d)', () => {
  let prisma: PrismaClient;
  let service: ReportsDisputesService;
  const beginRefund = vi.fn().mockResolvedValue({ kind: 'full', subOrderId: 'mock' });
  const finishRefund = vi.fn().mockResolvedValue(undefined);

  const ids = {
    buyerId: randomUUID(),
    sellerAccountId: randomUUID(),
    staffId: randomUUID(),
    sellerId: randomUUID(),
    categoryId: randomUUID(),
    productId: randomUUID(),
    variantId: randomUUID(),
    offerId: randomUUID(),
    orderId: randomUUID(),
    subOrderId: randomUUID(),
  };

  beforeAll(async () => {
    prisma = getPrismaClient();
    const env = loadApiEnv({
      NODE_ENV: 'test',
      DATABASE_URL: process.env['DATABASE_URL']!,
      STORAGE_PUBLIC_BASE_URL: 'http://localhost:4000/media',
      STORAGE_HMAC_SECRET: 'test-storage-hmac-secret-32-chars-long',
    });

    const audit = new AuditService(prisma as object as PrismaService);
    const storage = new StorageService(env);
    const searchQueue = {
      enqueue: vi.fn().mockResolvedValue(undefined),
    } as object as SearchIndexQueueService;
    const reviews = new ReviewsService(
      prisma as object as PrismaService,
      storage,
      audit,
      searchQueue,
      env,
    );
    const paymentOps = {
      beginRefund,
      finishRefund,
    } as object as PaymentOperationsService;

    service = new ReportsDisputesService(
      prisma as object as PrismaService,
      audit,
      paymentOps,
      reviews,
    );

    await prisma.account.createMany({
      data: [
        {
          id: ids.buyerId,
          email: `buyer-${ids.buyerId.slice(0, 8)}@test.local`,
          plane: 'marketplace',
          status: 'active',
        },
        {
          id: ids.sellerAccountId,
          email: `seller-${ids.sellerAccountId.slice(0, 8)}@test.local`,
          plane: 'marketplace',
          status: 'active',
        },
        {
          id: ids.staffId,
          email: `staff-${ids.staffId.slice(0, 8)}@test.local`,
          plane: 'staff',
          status: 'active',
        },
      ],
    });

    await prisma.seller.create({
      data: {
        id: ids.sellerId,
        accountId: ids.sellerAccountId,
        status: 'approved',
        legalName: 'Dispute Shop LLC',
        type: 'business',
        country: 'US',
      },
    });

    await prisma.category.create({
      data: {
        id: ids.categoryId,
        slug: `cat-${ids.categoryId.slice(0, 8)}`,
        nameI18n: { en: 'Dispute Cat' },
        isActive: true,
      },
    });

    await prisma.product.create({
      data: {
        id: ids.productId,
        categoryId: ids.categoryId,
        titleI18n: { en: 'Reported Gadget' },
        slug: `prod-${ids.productId.slice(0, 8)}`,
        status: 'active',
        currency: 'USD',
      },
    });

    await prisma.variant.create({
      data: {
        id: ids.variantId,
        productId: ids.productId,
        skuCode: `SKU-${ids.variantId.slice(0, 8)}`,
        status: 'active',
        comboSignature: 'default',
      },
    });

    await prisma.offer.create({
      data: {
        id: ids.offerId,
        sellerId: ids.sellerId,
        variantId: ids.variantId,
        priceMinor: 4900n,
        currency: 'USD',
        status: 'active',
      },
    });

    await prisma.order.create({
      data: {
        id: ids.orderId,
        orderNumber: `SN-DISP-${ids.orderId.slice(0, 8)}`,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        accountId: ids.buyerId,
        status: 'placed',
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 4900n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 4900n,
        shippingAddress: {
          fullName: 'Dispute Buyer',
          line1: '456 Oak Ave',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
        subOrders: {
          create: {
            id: ids.subOrderId,
            sellerId: ids.sellerId,
            sellerNameSnapshot: 'Dispute Shop',
            status: 'delivered',
            deliveredAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
            itemsSubtotalMinor: 4900n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 4900n,
            lines: {
              create: {
                offerId: ids.offerId,
                variantId: ids.variantId,
                productId: ids.productId,
                titleSnapshot: { en: 'Reported Gadget' },
                qty: 1,
                unitPriceMinor: 4900n,
                lineTotalMinor: 4900n,
                taxMinor: 0n,
              },
            },
          },
        },
      },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('creates and resolves a product misinformation report (listing_suppressed)', async () => {
    const report = await service.createReport(ids.buyerId, {
      targetType: 'product',
      targetId: ids.productId,
      reasonCategory: 'counterfeit',
      evidenceText: 'Serial number sticker looks counterfeit and packaging is wrong.',
    });

    expect(report.status).toBe('pending');

    const listed = await service.listAdminReports({ status: 'pending' });
    const found = listed.items.find((r) => r.id === report.id);
    expect(found?.targetLabel).toBe('Reported Gadget');

    const resolved = await service.resolveReport(
      ids.staffId,
      report.id,
      {
        status: 'actioned',
        actionTaken: 'listing_suppressed',
        resolutionNote: 'Verified counterfeit packaging report; listing archived.',
      },
      { correlationId: randomUUID() },
    );

    expect(resolved.status).toBe('actioned');
    expect(resolved.actionTaken).toBe('listing_suppressed');

    const prod = await prisma.product.findUnique({ where: { id: ids.productId } });
    expect(prod?.status).toBe('archived');
  });

  it('runs the full A-to-Z dispute lifecycle, escrow freeze check, and refund adjudication', async () => {
    const dispute = await service.createDispute(ids.buyerId, {
      subOrderId: ids.subOrderId,
      claimReason: 'materially_different',
      message: 'Received an empty accessory box without the main unit.',
    });

    expect(dispute.status).toBe('seller_response_pending');
    expect(dispute.caseNumber).toMatch(/^DISP-\d{4}-[A-F0-9]{6}$/);

    // Duplicate open dispute on same sub-order must fail with 409
    await expect(
      service.createDispute(ids.buyerId, {
        subOrderId: ids.subOrderId,
        claimReason: 'damaged',
        message: 'Duplicate dispute attempt should be rejected.',
      }),
    ).rejects.toMatchObject({ status: 409 });

    // Escrow release sweeper freeze condition: open dispute exists for sub-order
    const openDispute = await prisma.disputeCase.findFirst({
      where: {
        subOrderId: ids.subOrderId,
        status: { in: ['opened', 'seller_response_pending', 'under_review'] },
      },
    });
    expect(openDispute).not.toBeNull();

    // Seller responds with evidence -> moves to under_review
    const sellerResp = await service.respondToDispute(ids.sellerAccountId, dispute.id, {
      body: 'Courier weight manifest shows 1.2kg shipped from warehouse.',
    });
    expect(sellerResp.status).toBe('under_review');

    // Admin adjudicates with full refund
    const adjudicated = await service.adjudicateDispute(
      ids.staffId,
      dispute.id,
      {
        decision: 'resolved_refund',
        resolutionSummary:
          'Buyer unboxing evidence confirmed missing main unit; full refund issued.',
      },
      { correlationId: randomUUID() },
    );

    expect(adjudicated.status).toBe('resolved_refund');
    expect(beginRefund).toHaveBeenCalledTimes(1);
    expect(finishRefund).toHaveBeenCalledTimes(1);

    // No open disputes remain -> escrow freeze lifted
    const remainingOpen = await prisma.disputeCase.findFirst({
      where: {
        subOrderId: ids.subOrderId,
        status: { in: ['opened', 'seller_response_pending', 'under_review'] },
      },
    });
    expect(remainingOpen).toBeNull();
  });
});
