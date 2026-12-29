import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Actor } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { loadApiEnv } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SearchIndexQueueService } from '../queue/search-index-queue.service.js';
import { StorageService } from '../storage/storage.service.js';
import { QaService } from './qa.service.js';
import { ReviewsService } from './reviews.service.js';

/** The shop's owner, found by owning the shop. */
const asActor = (accountId: string): Actor => ({ accountId, plane: 'marketplace', grants: [] });

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('Reviews & Q&A DB integration (Batch 15b & 15c)', () => {
  let prisma: PrismaClient;
  let reviews: ReviewsService;
  let qa: QaService;

  const ids = {
    buyerId: randomUUID(),
    otherBuyerId: randomUUID(),
    sellerAccountId: randomUUID(),
    staffId: randomUUID(),
    sellerId: randomUUID(),
    categoryId: randomUUID(),
    productId: randomUUID(),
    variantId: randomUUID(),
    offerId: randomUUID(),
    orderId: randomUUID(),
    subOrderId: randomUUID(),
    orderLineId: randomUUID(),
    rivalAccountId: randomUUID(),
    rivalSellerId: randomUUID(),
    racedProductId: randomUUID(),
    racedVariantId: randomUUID(),
    racedOfferId: randomUUID(),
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

    reviews = new ReviewsService(
      prisma as object as PrismaService,
      storage,
      audit,
      searchQueue,
      env,
    );
    qa = new QaService(prisma as object as PrismaService, audit);

    await prisma.account.createMany({
      data: [
        {
          id: ids.buyerId,
          email: `buyer-${ids.buyerId.slice(0, 8)}@test.local`,
          plane: 'marketplace',
          status: 'active',
        },
        {
          id: ids.otherBuyerId,
          email: `other-${ids.otherBuyerId.slice(0, 8)}@test.local`,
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
        legalName: 'Test Shop LLC',
        type: 'business',
        country: 'US',
      },
    });

    await prisma.category.create({
      data: {
        id: ids.categoryId,
        slug: `cat-${ids.categoryId.slice(0, 8)}`,
        nameI18n: { en: `Test Cat ${ids.categoryId.slice(0, 8)}` },
        isActive: true,
      },
    });

    await prisma.product.create({
      data: {
        id: ids.productId,
        categoryId: ids.categoryId,
        titleI18n: { en: 'Integration Tee' },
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
        priceMinor: 2500n,
        currency: 'USD',
        status: 'active',
      },
    });

    await prisma.account.create({
      data: {
        id: ids.rivalAccountId,
        email: `rival-${ids.rivalAccountId.slice(0, 8)}@test.local`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    await prisma.seller.create({
      data: {
        id: ids.rivalSellerId,
        accountId: ids.rivalAccountId,
        status: 'approved',
        legalName: 'Rival Shop LLC',
        type: 'business',
        country: 'US',
      },
    });
    await prisma.offer.create({
      data: {
        sellerId: ids.rivalSellerId,
        variantId: ids.variantId,
        priceMinor: 2400n,
        currency: 'USD',
        status: 'active',
      },
    });
    await prisma.product.create({
      data: {
        id: ids.racedProductId,
        categoryId: ids.categoryId,
        titleI18n: { en: 'Race Tee' },
        slug: `race-${ids.racedProductId.slice(0, 8)}`,
        status: 'active',
        currency: 'USD',
      },
    });
    await prisma.variant.create({
      data: {
        id: ids.racedVariantId,
        productId: ids.racedProductId,
        skuCode: `RACE-${ids.racedVariantId.slice(0, 8)}`,
        status: 'active',
        comboSignature: 'default',
      },
    });
    await prisma.offer.create({
      data: {
        id: ids.racedOfferId,
        sellerId: ids.sellerId,
        variantId: ids.racedVariantId,
        priceMinor: 1000n,
        currency: 'USD',
        status: 'active',
      },
    });

    await prisma.order.create({
      data: {
        id: ids.orderId,
        orderNumber: `SN-TEST-${ids.orderId.slice(0, 8)}`,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        accountId: ids.buyerId,
        status: 'placed',
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 2500n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 2500n,
        shippingAddress: {
          fullName: 'Test Buyer',
          line1: '123 Main',
          city: 'NYC',
          state: 'NY',
          postalCode: '10001',
          country: 'US',
        },
        subOrders: {
          create: {
            id: ids.subOrderId,
            sellerId: ids.sellerId,
            sellerNameSnapshot: 'Test Shop',
            status: 'delivered',
            deliveredAt: new Date(),
            itemsSubtotalMinor: 2500n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 2500n,
            lines: {
              create: {
                id: ids.orderLineId,
                offerId: ids.offerId,
                variantId: ids.variantId,
                productId: ids.productId,
                titleSnapshot: { en: 'Integration Tee' },
                qty: 1,
                unitPriceMinor: 2500n,
                lineTotalMinor: 2500n,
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

  it('enforces verified purchase, updates ratingAvg/Count, supports votes, seller reply, moderation & Q&A', async () => {
    await expect(
      reviews.createReview(ids.otherBuyerId, {
        productId: ids.productId,
        rating: 5,
        title: 'Never bought',
        body: 'Should be blocked because no delivered order exists.',
      }),
    ).rejects.toThrow();

    const created = await reviews.createReview(ids.buyerId, {
      productId: ids.productId,
      rating: 5,
      title: 'Great fabric',
      body: 'Super comfortable and delivered quickly.',
    });
    expect(created.status).toBe('published');
    expect(created.isVerifiedPurchase).toBe(true);

    // plan/54 SR-T22: how it fits is asked, and kept, only with a size table.
    const edit = {
      rating: 5,
      title: 'Great fabric',
      body: 'Super comfortable and delivered quickly.',
    };
    const vote = (fitVote?: string | null) =>
      reviews.updateReview(ids.buyerId, created.id, {
        ...edit,
        ...(fitVote === undefined ? {} : { fitVote }),
      });
    expect((await reviews.getEligibility(ids.buyerId, ids.productId)).asksFit).toBe(false);
    expect((await vote('runs_small')).fitVote).toBeNull();
    await prisma.sizeChart.create({
      data: {
        categoryId: ids.categoryId,
        titleI18n: { en: 'Tops' },
        unit: 'in',
        rowsJson: {
          columns: [
            { label: { en: 'Size' }, isMeasure: false },
            { label: { en: 'Chest' }, isMeasure: true },
          ],
          rows: [['S', '35-38']],
        },
      },
    });
    expect((await reviews.getEligibility(ids.buyerId, ids.productId)).asksFit).toBe(true);
    expect((await vote('runs_small')).fitVote).toBe('runs_small');
    expect((await vote()).fitVote).toBe('runs_small');
    expect((await vote(null)).fitVote).toBeNull();
    await expect(vote('huge')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const prodAfterCreate = await prisma.product.findUnique({
      where: { id: ids.productId },
      select: { ratingAvg: true, ratingCount: true },
    });
    expect(Number(prodAfterCreate?.ratingAvg)).toBe(5);
    expect(prodAfterCreate?.ratingCount).toBe(1);
    // plan/43 BM-D6: the seller who sold the parcel is rated too.
    expect(await sellerRating()).toEqual({ avg: 5, count: 1 });

    const vote1 = await reviews.voteReview(ids.otherBuyerId, created.id, { helpful: true });
    expect(vote1).toEqual({ helpfulCount: 1, unhelpfulCount: 0, viewerVote: 'helpful' });
    const vote2 = await reviews.voteReview(ids.otherBuyerId, created.id, { helpful: true });
    expect(vote2).toEqual({ helpfulCount: 0, unhelpfulCount: 0, viewerVote: null });

    const reply = await qa.replyToReview(asActor(ids.sellerAccountId), created.id, {
      response: 'Thank you for choosing our shop!',
    });
    expect(reply.sellerResponse).toBe('Thank you for choosing our shop!');

    // Another seller with an offer on the same (shared) product did not sell this parcel.
    await expect(
      qa.replyToReview(asActor(ids.rivalAccountId), created.id, {
        response: 'Buy from us instead!',
      }),
    ).rejects.toMatchObject({ status: 403 });
    const rivalList = await qa.listSellerReviews(asActor(ids.rivalAccountId), {});
    expect(rivalList.items.map((r) => r.id)).not.toContain(created.id);
    const ownList = await qa.listSellerReviews(asActor(ids.sellerAccountId), {});
    expect(ownList.items.map((r) => r.id)).toContain(created.id);

    const question = await qa.createQuestion(ids.otherBuyerId, {
      productId: ids.productId,
      questionText: 'Does this shrink after washing?',
    });
    const sellerAns = await qa.createAnswer(
      ids.sellerAccountId,
      question.id,
      { answerText: 'Pre-shrunk cotton, wash cold.' },
      { asSeller: asActor(ids.sellerAccountId) },
    );
    expect(sellerAns.authorType).toBe('seller');

    const moderated = await reviews.moderateReview(
      ids.staffId,
      created.id,
      { action: 'hide', note: 'Policy test' },
      {},
    );
    expect(moderated.status).toBe('hidden');

    const prodAfterHide = await prisma.product.findUnique({
      where: { id: ids.productId },
      select: { ratingAvg: true, ratingCount: true },
    });
    expect(Number(prodAfterHide?.ratingAvg)).toBe(0);
    expect(prodAfterHide?.ratingCount).toBe(0);
    expect(await sellerRating()).toEqual({ avg: 0, count: 0 });

    // The author edits the hidden review: it stays hidden and does not count.
    const edited = await reviews.updateReview(ids.buyerId, created.id, {
      rating: 4,
      title: 'Edited after hide',
      body: 'Trying to bring the hidden review back online.',
    });
    expect(edited.status).toBe('hidden');
    const prodAfterEdit = await prisma.product.findUnique({
      where: { id: ids.productId },
      select: { ratingCount: true },
    });
    expect(prodAfterEdit?.ratingCount).toBe(0);
  });

  it('held questions and answers wait for staff; of two decisions only the first counts', async () => {
    const before = await qa.listHeld({});
    expect(before.nextCursor).toBeNull();
    const question = await qa.createQuestion(ids.otherBuyerId, {
      productId: ids.productId,
      questionText: 'Is it waterproof? See www.example.com',
    });
    const open = await qa.createQuestion(ids.otherBuyerId, {
      productId: ids.productId,
      questionText: 'Which sizes are there?',
    });
    const answer = await qa.createAnswer(ids.buyerId, open.id, {
      answerText: 'Write me at someone@example.com',
    });
    expect([question.held, open.held, answer.held]).toEqual([true, false, true]);
    const isPublic = async () => {
      const { items } = await qa.listProductQuestions(ids.productId, {});
      return [question.id, answer.id].filter((id) =>
        items.some((q) => q.id === id || q.answers.some((a) => a.id === id)),
      );
    };
    expect(await isPublic()).toEqual([]);

    const held = (await qa.listHeld({})).items.filter((h) =>
      [question.id, answer.id].includes(h.id),
    );
    expect(held).toMatchObject([
      { kind: 'question', flagReason: 'external_url', questionText: null },
      { kind: 'answer', flagReason: 'contact_info', questionText: 'Which sizes are there?' },
    ]);
    expect(held[0]?.productTitle).toBe('Integration Tee');
    expect(JSON.stringify(held)).not.toContain('@test.local');

    const decide = (action: 'publish' | 'hide') =>
      qa.moderateHeld(ids.staffId, 'question', question.id, { action, note: 'Fine' }, {});
    const both = await Promise.allSettled([decide('publish'), decide('hide')]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(both.find((r) => r.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
    const audits = await prisma.auditEvent.findMany({ where: { targetId: question.id } });
    const row = await prisma.productQuestion.findUniqueOrThrow({ where: { id: question.id } });
    expect(audits).toMatchObject([
      { action: 'review.question_moderated', reason: 'Fine', after: { status: row.status } },
    ]);

    // Written at sending, and once more only when staff publish it (the bell, workers).
    const events = (aggregateId: string) => prisma.reviewOutbox.count({ where: { aggregateId } });
    expect(await events(question.id)).toBe(row.status === 'published' ? 2 : 1);
    expect(await events(answer.id)).toBe(1);
    await qa.moderateHeld(ids.staffId, 'answer', answer.id, { action: 'publish' }, {});
    expect(await events(answer.id)).toBe(2);
    expect(await isPublic()).toContain(answer.id);
    const left = (await qa.listHeld({})).items.map((h) => h.id);
    expect(left).not.toContain(question.id);
    expect(left).not.toContain(answer.id);
    await expect(
      qa.moderateHeld(ids.staffId, 'answer', randomUUID(), { action: 'hide' }, {}),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('pages through held questions and answers without losing or repeating one', async () => {
    const parent = await prisma.productQuestion.create({
      data: { productId: ids.productId, accountId: ids.buyerId, questionText: 'Parent question' },
    });
    const made: string[] = [];
    for (let i = 0; i < 23; i++) {
      const data = { accountId: ids.buyerId, status: 'under_review' as const };
      const row =
        i % 2 === 0
          ? await prisma.productQuestion.create({
              data: { ...data, productId: ids.productId, questionText: `held ${i}` },
            })
          : await prisma.productAnswer.create({
              data: {
                ...data,
                questionId: parent.id,
                authorType: 'buyer',
                answerText: `held ${i}`,
              },
            });
      made.push(row.id);
    }
    const seen: string[] = [];
    let cursor: string | null | undefined;
    do {
      const page = await qa.listHeld({ ...(cursor ? { cursor } : {}) });
      seen.push(...page.items.map((h) => h.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen.filter((id) => made.includes(id))).toEqual(made);
    await prisma.productQuestion.deleteMany({ where: { id: { in: [...made, parent.id] } } });
  });

  it("refuses photos that are not the buyer's own uploads and variants of other products", async () => {
    const otherVariant = await prisma.variant.findFirst({
      where: { productId: { not: ids.productId } },
      select: { id: true },
    });
    await expect(
      reviews.updateReview(ids.buyerId, (await firstReviewId()) ?? '', {
        rating: 4,
        title: 'Photo test',
        body: 'Using a photo key from another account.',
        mediaKeys: [`reviews/${ids.otherBuyerId}/1-x.jpg`],
      }),
    ).rejects.toMatchObject({ status: 422 });
    if (otherVariant) {
      await expect(
        reviews.createReview(ids.buyerId, {
          productId: ids.productId,
          variantId: otherVariant.id,
          rating: 5,
          title: 'Wrong variant',
          body: 'This variant belongs to another product.',
        }),
      ).rejects.toMatchObject({ status: 422 });
    }
  });

  it('counts every review when several are written at once', async () => {
    const buyers = Array.from({ length: 6 }, () => randomUUID());
    await prisma.account.createMany({
      data: buyers.map((id) => ({
        id,
        email: `race-${id.slice(0, 8)}@test.local`,
        plane: 'marketplace' as const,
        status: 'active' as const,
      })),
    });
    for (const buyer of buyers) await deliveredPurchase(buyer);
    await Promise.all(
      buyers.map((buyer, i) =>
        reviews.createReview(buyer, {
          productId: ids.racedProductId,
          rating: (i % 5) + 1,
          title: 'Race review',
          body: 'Written at the same time as the others.',
        }),
      ),
    );
    const product = await prisma.product.findUnique({
      where: { id: ids.racedProductId },
      select: { ratingCount: true, ratingAvg: true },
    });
    expect(product?.ratingCount).toBe(6);
    expect(Number(product?.ratingAvg)).toBe(2.67);
    // The seller row is locked the same way, so all six count there too.
    expect(await sellerRating()).toEqual({ avg: 2.67, count: 6 });
  });

  async function sellerRating(): Promise<{ avg: number; count: number }> {
    const s = await prisma.seller.findUniqueOrThrow({
      where: { id: ids.sellerId },
      select: { ratingAvg: true, ratingCount: true },
    });
    return { avg: Number(s.ratingAvg), count: s.ratingCount };
  }

  async function firstReviewId(): Promise<string | undefined> {
    const r = await prisma.productReview.findFirst({
      where: { accountId: ids.buyerId, productId: ids.productId },
      select: { id: true },
    });
    return r?.id;
  }

  async function deliveredPurchase(buyerId: string): Promise<void> {
    const orderId = randomUUID();
    await prisma.order.create({
      data: {
        id: orderId,
        orderNumber: `SN-RACE-${orderId.slice(0, 8)}`,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        accountId: buyerId,
        status: 'placed',
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: {
          fullName: 'Race Buyer',
          line1: '1 Main',
          city: 'NYC',
          state: 'NY',
          postalCode: '10001',
          country: 'US',
        },
        subOrders: {
          create: {
            sellerId: ids.sellerId,
            sellerNameSnapshot: 'Test Shop',
            status: 'delivered',
            deliveredAt: new Date(),
            itemsSubtotalMinor: 1000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 1000n,
            lines: {
              create: {
                offerId: ids.racedOfferId,
                variantId: ids.racedVariantId,
                productId: ids.racedProductId,
                titleSnapshot: { en: 'Race Tee' },
                qty: 1,
                unitPriceMinor: 1000n,
                lineTotalMinor: 1000n,
                taxMinor: 0n,
              },
            },
          },
        },
      },
    });
  }
});
