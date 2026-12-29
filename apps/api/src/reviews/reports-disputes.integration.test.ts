import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Actor } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { postJournal, releaseJournal } from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { loadApiEnv } from '../config/env.js';
import type { PaymentOperationsService } from '../payment/payment-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SearchIndexQueueService } from '../queue/search-index-queue.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ReportsDisputesService } from './reports-disputes.service.js';
import { ReviewsService } from './reviews.service.js';

/** The shop's owner, found by owning the shop. */
const asActor = (accountId: string): Actor => ({ accountId, plane: 'marketplace', grants: [] });

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('Reports & Disputes DB integration (Batch 15d)', () => {
  let prisma: PrismaClient;
  let service: ReportsDisputesService;
  const beginRefund = vi.fn().mockResolvedValue({ kind: 'full', subOrderId: 'mock' });
  const decideReturnEscalation = vi.fn().mockResolvedValue(null);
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
      decideReturnEscalation,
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
        nameI18n: { en: `Dispute Cat ${ids.categoryId.slice(0, 8)}` },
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
            deliveredAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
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

  it('creates and resolves a product misinformation report (listing_suppressed) suppressing only the targeted seller offers', async () => {
    const otherSellerAccountId = randomUUID();
    const otherSellerId = randomUUID();
    const otherOfferId = randomUUID();
    await prisma.account.create({
      data: {
        id: otherSellerAccountId,
        email: `other-seller-${otherSellerAccountId.slice(0, 8)}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    await prisma.seller.create({
      data: {
        id: otherSellerId,
        accountId: otherSellerAccountId,
        legalName: 'Other Clean Seller',
        country: 'US',
        status: 'approved',
        shop: {
          create: {
            slug: `clean-shop-${otherSellerId.slice(0, 8)}`,
            displayName: 'Clean Shop',
          },
        },
      },
    });
    await prisma.offer.create({
      data: {
        id: otherOfferId,
        sellerId: otherSellerId,
        variantId: ids.variantId,
        priceMinor: 5200n,
        currency: 'USD',
        status: 'active',
      },
    });

    const report = await service.createReport(ids.buyerId, {
      targetType: 'product',
      targetId: ids.productId,
      offerId: ids.offerId,
      sellerId: ids.sellerId,
      reasonCategory: 'counterfeit',
      evidenceText: 'Serial number sticker looks counterfeit and packaging is wrong.',
    });

    expect(report.status).toBe('pending');

    const listed = await service.listAdminReports({ status: 'pending' });
    const found = listed.items.find((r) => r.id === report.id);
    expect(found?.targetLabel).toBe('Reported Gadget');
    expect(found?.offerId).toBe(ids.offerId);
    expect(found?.sellerId).toBe(ids.sellerId);
    expect(found?.defaultSellerId).toBe(ids.sellerId);
    expect(found?.sellerOptions?.length).toBeGreaterThanOrEqual(2);

    // The offer decides the seller: a different sellerId from the client is ignored.
    const mismatched = await service.createReport(ids.buyerId, {
      targetType: 'product',
      targetId: ids.productId,
      offerId: ids.offerId,
      sellerId: otherSellerId,
      reasonCategory: 'counterfeit',
      evidenceText: 'Second report sends a seller that does not own the offer.',
    });
    expect(mismatched.id).toBe(report.id);
    const mismatchedRow = await prisma.misinformationReport.findUniqueOrThrow({
      where: { id: mismatched.id },
    });
    expect(mismatchedRow.sellerId).toBe(ids.sellerId);

    // Without an offer, only a seller that sells this product is kept.
    const strangerAccountId = randomUUID();
    await prisma.account.create({
      data: {
        id: strangerAccountId,
        email: `stranger-seller-${strangerAccountId.slice(0, 8)}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const strangerSeller = await prisma.seller.create({
      data: {
        accountId: strangerAccountId,
        legalName: 'Stranger Seller',
        country: 'US',
        status: 'approved',
      },
      select: { id: true },
    });
    const stranger = await service.createReport(ids.buyerId, {
      targetType: 'product',
      targetId: ids.productId,
      sellerId: strangerSeller.id,
      reasonCategory: 'counterfeit',
      evidenceText: 'Third report names a seller with no offer on this product.',
    });
    const strangerRow = await prisma.misinformationReport.findUniqueOrThrow({
      where: { id: stranger.id },
    });
    expect(strangerRow.sellerId).toBeNull();
    await prisma.misinformationReport.deleteMany({
      where: { id: { in: [stranger.id] } },
    });

    const resolved = await service.resolveReport(
      asActor(ids.staffId),
      report.id,
      {
        status: 'actioned',
        actionTaken: 'listing_suppressed',
        sellerId: ids.sellerId,
        resolutionNote: 'Verified counterfeit packaging report; seller offer suppressed.',
      },
      { correlationId: randomUUID() },
    );

    expect(resolved.status).toBe('actioned');
    expect(resolved.actionTaken).toBe('listing_suppressed');

    const prod = await prisma.product.findUnique({ where: { id: ids.productId } });
    expect(prod?.status).toBe('active');

    const suppressedOffer = await prisma.offer.findUnique({ where: { id: ids.offerId } });
    expect(suppressedOffer?.status).toBe('suppressed');

    const otherOffer = await prisma.offer.findUnique({ where: { id: otherOfferId } });
    expect(otherOffer?.status).toBe('active');
  });

  it('two staff at once close a report only once, and no action is stored without being done', async () => {
    const report = await service.createReport(ids.buyerId, {
      targetType: 'product',
      targetId: ids.productId,
      reasonCategory: 'counterfeit',
      evidenceText: 'Reported once, closed by two staff members in the same second.',
    });
    const resolve = (status: 'investigating' | 'dismissed') =>
      service.resolveReport(
        asActor(ids.staffId),
        report.id,
        { status, actionTaken: 'listing_suppressed', resolutionNote: 'Checked the packaging.' },
        { correlationId: randomUUID() },
      );

    expect(await resolve('investigating')).toMatchObject({ actionTaken: 'none' });
    const closed = await Promise.allSettled([resolve('dismissed'), resolve('dismissed')]);
    expect(closed.map((c) => c.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(closed.find((c) => c.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
    await expect(resolve('investigating')).rejects.toMatchObject({ status: 409 });

    const [events, audits] = await Promise.all([
      prisma.reviewOutbox.count({
        where: { aggregateId: report.id, eventType: 'review.report_resolved' },
      }),
      prisma.auditEvent.count({ where: { targetId: report.id, action: 'report.resolved' } }),
    ]);
    expect([events, audits]).toEqual([2, 2]);
  });

  it('de-duplicates concurrent open product, seller, and review reports per reporter (RV-95)', async () => {
    const productInput = {
      targetType: 'product' as const,
      targetId: ids.productId,
      reasonCategory: 'misleading_specs' as const,
      evidenceText: 'Concurrent duplicate product report should return one open report.',
    };
    const [p1, p2] = await Promise.all([
      service.createReport(ids.buyerId, productInput),
      service.createReport(ids.buyerId, productInput),
    ]);
    expect(p2.id).toBe(p1.id);

    const sellerInput = {
      targetType: 'seller' as const,
      targetId: ids.sellerId,
      reasonCategory: 'counterfeit' as const,
      evidenceText: 'Concurrent duplicate seller report should return one open report.',
    };
    const [s1, s2] = await Promise.all([
      service.createReport(ids.buyerId, sellerInput),
      service.createReport(ids.buyerId, sellerInput),
    ]);
    expect(s2.id).toBe(s1.id);

    const orderLine = await prisma.orderLine.findFirstOrThrow({
      where: { subOrderId: ids.subOrderId },
      select: { id: true },
    });
    const reviewRow = await prisma.productReview.create({
      data: {
        productId: ids.productId,
        accountId: ids.buyerId,
        orderLineId: orderLine.id,
        isVerifiedPurchase: true,
        rating: 4,
        title: 'Solid item',
        body: 'Review used to verify duplicate report de-duplication.',
        status: 'published',
      },
      select: { id: true },
    });
    const reviewInput = {
      targetType: 'review' as const,
      targetId: reviewRow.id,
      reasonCategory: 'offensive' as const,
      evidenceText: 'Concurrent duplicate review report should return one open report.',
    };
    const [r1, r2] = await Promise.all([
      service.createReport(ids.buyerId, reviewInput),
      service.createReport(ids.buyerId, reviewInput),
    ]);
    expect(r2.id).toBe(r1.id);

    const openCount = await prisma.misinformationReport.count({
      where: {
        reporterAccountId: ids.buyerId,
        status: { in: ['pending', 'investigating'] },
        id: { in: [p1.id, p2.id, s1.id, s2.id, r1.id, r2.id] },
      },
    });
    expect(openCount).toBe(3);
    await prisma.misinformationReport.deleteMany({
      where: { id: { in: [p1.id, p2.id, s1.id, s2.id, r1.id, r2.id] } },
    });
    await prisma.productReview.delete({ where: { id: reviewRow.id } });
  });

  it('returns 422 VALIDATION_ERROR with field errors on invalid report payload', async () => {
    await expect(
      service.createReport(ids.buyerId, {
        targetType: 'product',
        targetId: ids.productId,
        reasonCategory: 'counterfeit',
        evidenceText: 'short',
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
      fields: expect.arrayContaining([expect.objectContaining({ field: 'evidenceText' })]),
    });
  });

  it('runs the full A-to-Z dispute lifecycle, escrow freeze check, and refund adjudication', async () => {
    const dispute = await service.createDispute(ids.buyerId, {
      subOrderId: ids.subOrderId,
      claimReason: 'not_received',
      message: 'The tracking says delivered but nothing reached me.',
    });

    expect(dispute.status).toBe('seller_response_pending');
    expect(dispute.caseNumber).toMatch(/^DISP-\d{4}-[A-F0-9]{6}$/);

    // Duplicate open dispute on same sub-order must fail with 409
    await expect(
      service.createDispute(ids.buyerId, {
        subOrderId: ids.subOrderId,
        claimReason: 'not_received',
        message: 'Duplicate dispute attempt should be rejected.',
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'DISPUTE_NOT_ALLOWED',
      extra: { reason: 'open' },
    });

    // Escrow release sweeper freeze condition: open dispute exists for sub-order
    const openDispute = await prisma.disputeCase.findFirst({
      where: {
        subOrderId: ids.subOrderId,
        status: { in: ['opened', 'seller_response_pending', 'under_review'] },
      },
    });
    expect(openDispute).not.toBeNull();

    // Seller responds with evidence -> moves to under_review
    const sellerResp = await service.respondToDispute(asActor(ids.sellerAccountId), dispute.id, {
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

  it('opens disputes only for delivered card parcels whose money is still held', async () => {
    const day = 24 * 60 * 60 * 1000;
    const cases = [
      {
        reason: 'not_delivered',
        pay: 'card',
        status: 'packed',
        deliveredAgo: null,
        released: false,
      },
      {
        reason: 'not_card',
        pay: 'cod',
        status: 'delivered',
        deliveredAgo: 2 * day,
        released: false,
      },
      {
        reason: 'window_closed',
        pay: 'card',
        status: 'delivered',
        deliveredAgo: 8 * day,
        released: false,
      },
      {
        reason: 'released',
        pay: 'card',
        status: 'delivered',
        deliveredAgo: 2 * day,
        released: true,
      },
    ] as const;
    for (const c of cases) {
      const subOrderId = await parcel(c.pay, c.status, c.deliveredAgo);
      if (c.released) {
        const draft = releaseJournal(
          { subOrderId, sellerId: ids.sellerId },
          { itemsMinor: 4900n, shippingMinor: 0n, taxMinor: 0n, totalMinor: 4900n },
          490n,
        );
        if (draft) await prisma.$transaction((tx) => postJournal(tx, draft));
      }
      await expect(
        service.createDispute(ids.buyerId, {
          subOrderId,
          claimReason: 'not_received',
          message: 'The parcel never reached my door.',
        }),
      ).rejects.toMatchObject({
        status: 409,
        code: 'DISPUTE_NOT_ALLOWED',
        extra: { reason: c.reason },
      });
    }
    expect(
      await prisma.disputeCase.count({
        where: { buyerAccountId: ids.buyerId, subOrderId: { not: ids.subOrderId } },
      }),
    ).toBe(0);
  });

  it('refuses an admin card refund for a cash on delivery dispute and keeps the case open', async () => {
    const subOrderId = await parcel('cod', 'delivered', 24 * 60 * 60 * 1000);
    const sub = await prisma.subOrder.findUniqueOrThrow({ where: { id: subOrderId } });
    // Opened before the 2026-11-26 rule, so it exists although createDispute now refuses COD.
    const legacy = await prisma.disputeCase.create({
      data: {
        caseNumber: `DISP-2026-${randomUUID().slice(0, 6).toUpperCase()}`,
        orderId: sub.orderId,
        subOrderId,
        buyerAccountId: ids.buyerId,
        sellerId: ids.sellerId,
        claimReason: 'damaged',
        disputedAmountMinor: 4900n,
        status: 'under_review',
        sellerDeadlineAt: new Date(),
      },
    });
    beginRefund.mockClear();
    await expect(
      service.adjudicateDispute(
        ids.staffId,
        legacy.id,
        { decision: 'resolved_refund', resolutionSummary: 'Refund the cash buyer by card.' },
        {},
      ),
    ).rejects.toMatchObject({
      status: 409,
      code: 'DISPUTE_NOT_ALLOWED',
      extra: { reason: 'not_card' },
    });
    expect(beginRefund).not.toHaveBeenCalled();
    const after = await prisma.disputeCase.findUniqueOrThrow({ where: { id: legacy.id } });
    expect(after.status).toBe('under_review');
  });

  it('plan/47 RT-P3: new cases are "Item not received" only; damage goes through returns', async () => {
    for (const claimReason of ['damaged', 'materially_different', 'return_rejected']) {
      await expect(
        service.createDispute(ids.buyerId, {
          subOrderId: ids.subOrderId,
          claimReason,
          message: 'The item is broken, please refund me.',
        }),
      ).rejects.toMatchObject({ status: 422 });
    }
  });

  it('plan/47 RT5: a return case is decided through the return, audited, never a parcel refund', async () => {
    const subOrderId = await parcel('cod', 'delivered', 24 * 60 * 60 * 1000);
    const sub = await prisma.subOrder.findUniqueOrThrow({ where: { id: subOrderId } });
    const ret = await prisma.returnRequest.create({
      data: {
        returnNumber: `RT-DSP${randomUUID().slice(0, 8).toUpperCase()}`,
        orderId: sub.orderId,
        subOrderId,
        buyerAccountId: ids.buyerId,
        sellerId: ids.sellerId,
        status: 'under_review',
        resolution: 'refund',
        reasonKind: 'changed_mind',
      },
    });
    const kase = await prisma.disputeCase.create({
      data: {
        caseNumber: `DISP-2026-${randomUUID().slice(0, 6).toUpperCase()}`,
        orderId: sub.orderId,
        subOrderId,
        buyerAccountId: ids.buyerId,
        sellerId: ids.sellerId,
        claimReason: 'return_rejected',
        returnId: ret.id,
        disputedAmountMinor: 4900n,
        status: 'under_review',
        sellerDeadlineAt: new Date(),
      },
    });
    beginRefund.mockClear();
    // Cash on delivery is no reason to refuse: the return pays back to the wallet (RT-D4).
    const res = await service.adjudicateDispute(
      ids.staffId,
      kase.id,
      { decision: 'resolved_denied', resolutionSummary: 'The seller photos show wear.' },
      { correlationId: randomUUID() },
    );
    expect(res.status).toBe('resolved_denied');
    expect(decideReturnEscalation).toHaveBeenCalledWith(
      expect.anything(),
      ret.id,
      'uphold',
      ids.staffId,
    );
    expect(beginRefund).not.toHaveBeenCalled();
    const audit = await prisma.auditEvent.findFirst({
      where: { action: 'dispute.adjudicated', targetId: kase.id },
    });
    expect(audit?.actorAccountId).toBe(ids.staffId);
    expect(
      await prisma.reviewOutbox.count({
        where: { aggregateId: kase.id, eventType: { contains: 'resolved' } },
      }),
    ).toBe(0);
  });

  async function parcel(
    pay: 'card' | 'cod',
    status: 'packed' | 'delivered',
    deliveredAgo: number | null,
  ): Promise<string> {
    const orderId = randomUUID();
    const subOrderId = randomUUID();
    await prisma.order.create({
      data: {
        id: orderId,
        orderNumber: `SN-DW-${orderId.slice(0, 8)}`,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        accountId: ids.buyerId,
        status: 'placed',
        paymentMethodType: pay,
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
            id: subOrderId,
            sellerId: ids.sellerId,
            sellerNameSnapshot: 'Dispute Shop',
            status,
            deliveredAt: deliveredAgo === null ? null : new Date(Date.now() - deliveredAgo),
            itemsSubtotalMinor: 4900n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 4900n,
            // No saved commission: the order sweepers skip these rows (shared test database).
            commissionMinor: null,
          },
        },
      },
    });
    return subOrderId;
  }

  it('pages through all reports, also when the last row shown was closed meanwhile', async () => {
    const at = Date.now() + 86_400_000; // newest first: these are the first pages
    await prisma.misinformationReport.createMany({
      data: Array.from({ length: 25 }, (_, i) => ({
        reporterAccountId: ids.buyerId,
        targetType: 'product' as const,
        targetId: ids.productId,
        reasonCategory: 'counterfeit' as const,
        evidenceText: `paging ${i}`,
        // Pairs of the same moment, so the order inside a pair must be fixed too.
        createdAt: new Date(at - Math.floor(i / 2) * 1000),
      })),
    });
    const isMine = (r: { evidenceText: string | null }) => r.evidenceText?.startsWith('paging ');

    const first = await service.listAdminReports({ status: 'pending' });
    expect(first.items).toHaveLength(20);
    const last = first.items.at(-1);
    await service.resolveReport(
      asActor(ids.staffId),
      last?.id ?? '',
      { status: 'dismissed', actionTaken: 'none', resolutionNote: 'Nothing wrong here.' },
      {},
    );
    const second = await service.listAdminReports({
      status: 'pending',
      cursor: first.nextCursor ?? '',
    });
    const seen = [...first.items, ...second.items].filter(isMine).map((r) => r.evidenceText);
    expect(new Set(seen).size).toBe(25);
    expect(seen).toHaveLength(25);
    await prisma.misinformationReport.deleteMany({
      where: { targetId: ids.productId, evidenceText: { startsWith: 'paging ' } },
    });
  });

  it('a shop can page through all its disputes', async () => {
    await prisma.disputeCase.createMany({
      data: Array.from({ length: 23 }, (_, i) => ({
        caseNumber: `PG-${ids.sellerId.slice(0, 8)}-${i}`,
        orderId: ids.orderId,
        subOrderId: ids.subOrderId,
        buyerAccountId: ids.buyerId,
        sellerId: ids.sellerId,
        claimReason: 'damaged' as const,
        disputedAmountMinor: 100n,
        status: 'resolved_denied' as const,
        sellerDeadlineAt: new Date(),
      })),
    });
    const total = await prisma.disputeCase.count({ where: { sellerId: ids.sellerId } });
    const actor = asActor(ids.sellerAccountId);
    const first = await service.listSellerDisputes(actor);
    const second = await service.listSellerDisputes(actor, { cursor: first.nextCursor ?? '' });
    expect(first.items).toHaveLength(20);
    expect(new Set([...first.items, ...second.items].map((d) => d.id)).size).toBe(total);
    expect(second.nextCursor).toBeNull();
  });
});
