import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@shopnetic/db';
import { AppError } from '../common/app-error.js';
import { ReviewsService } from './reviews.service.js';

const PROD_ID = '01936a1e-7c00-7000-8000-000000000001';
const ACCT_ID = '01936a1e-7c00-7000-8000-000000000002';
const LINE_ID = '01936a1e-7c00-7000-8000-000000000003';
const REV_ID = '01936a1e-7c00-7000-8000-000000000004';

function makeService(overrides: Record<string, unknown> = {}) {
  const tx = {
    productReview: {
      create: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn(),
      aggregate: vi.fn().mockResolvedValue({ _avg: { rating: 5 }, _count: { rating: 1 } }),
    },
    reviewMedia: { deleteMany: vi.fn() },
    reviewVote: { findUnique: vi.fn(), create: vi.fn(), delete: vi.fn(), update: vi.fn() },
    product: { update: vi.fn() },
    reviewOutbox: { create: vi.fn() },
    $queryRaw: vi
      .fn()
      .mockResolvedValue([
        { id: REV_ID, status: 'published', helpful_count: 1, unhelpful_count: 0 },
      ]),
  };
  const prisma = {
    orderLine: { findFirst: vi.fn().mockResolvedValue(null) },
    productReview: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    product: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    account: {
      findUnique: vi.fn().mockResolvedValue({ email: 'buyer@shopnetic.test' }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    reviewVote: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn() },
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    ...overrides,
  };
  const storage = { createUploadUrl: vi.fn() };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const searchQueue = { enqueue: vi.fn().mockResolvedValue(undefined) };
  const env = { STORAGE_PUBLIC_BASE_URL: 'http://localhost:4000/media' };

  const service: ReviewsService = Reflect.construct(ReviewsService, [
    prisma,
    storage,
    audit,
    searchQueue,
    env,
  ]);
  return { service, prisma, tx, audit, searchQueue };
}

describe('ReviewsService', () => {
  it('blocks review creation when buyer has no delivered order line', async () => {
    const { service } = makeService();
    await expect(
      service.createReview(ACCT_ID, {
        productId: PROD_ID,
        rating: 5,
        title: 'Great item',
        body: 'Really liked this product from day one.',
      }),
    ).rejects.toThrow(AppError);
  });

  it('auto-flags review with external URL into under_review without recalculating rating', async () => {
    const { service, prisma, tx } = makeService();
    prisma.orderLine.findFirst.mockResolvedValueOnce({ id: LINE_ID, variantId: null });
    tx.productReview.create.mockResolvedValueOnce({
      id: REV_ID,
      productId: PROD_ID,
      variantId: null,
      accountId: ACCT_ID,
      isVerifiedPurchase: true,
      rating: 4,
      title: 'Check deal',
      body: 'Visit https://spam.example.com for coupon',
      helpfulCount: 0,
      unhelpfulCount: 0,
      status: 'under_review',
      sellerResponse: null,
      sellerRespondedAt: null,
      editedAt: null,
      createdAt: new Date('2026-11-26T00:00:00Z'),
      media: [],
    });

    const created = await service.createReview(ACCT_ID, {
      productId: PROD_ID,
      rating: 4,
      title: 'Check deal',
      body: 'Visit https://spam.example.com for coupon',
    });

    expect(created.status).toBe('under_review');
    expect(tx.product.update).not.toHaveBeenCalled();
  });

  it('toggles helpful vote off when clicked twice', async () => {
    const { service, tx } = makeService();
    tx.productReview.findUnique.mockResolvedValue({
      id: REV_ID,
      status: 'published',
      helpfulCount: 1,
      unhelpfulCount: 0,
    });
    tx.reviewVote.findUnique.mockResolvedValueOnce({
      reviewId: REV_ID,
      accountId: ACCT_ID,
      helpful: true,
    });
    tx.productReview.update.mockResolvedValueOnce({ helpfulCount: 0, unhelpfulCount: 0 });

    const res = await service.voteReview(ACCT_ID, REV_ID, { helpful: true });
    expect(tx.reviewVote.delete).toHaveBeenCalled();
    expect(res).toEqual({ helpfulCount: 0, unhelpfulCount: 0, viewerVote: null });
  });

  it('maps concurrent createReview P2002 to 409 CONFLICT (RV-93)', async () => {
    const { service, prisma, tx } = makeService();
    prisma.orderLine.findFirst.mockResolvedValueOnce({ id: LINE_ID, variantId: null });
    prisma.productReview.findUnique.mockResolvedValueOnce(null);
    tx.productReview.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '6',
      }),
    );

    await expect(
      service.createReview(ACCT_ID, {
        productId: PROD_ID,
        rating: 5,
        title: 'Great item',
        body: 'Really liked this product from day one.',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
  });

  it('handles concurrent voteReview P2002 by returning current state instead of 500 (RV-93)', async () => {
    const { service, prisma, tx } = makeService();
    const lockQuery = vi.fn().mockResolvedValue([
      {
        id: REV_ID,
        status: 'published',
        helpful_count: 1,
        unhelpful_count: 0,
      },
    ]);
    Reflect.set(tx, '$queryRaw', lockQuery);
    prisma.productReview.findUnique.mockResolvedValueOnce({
      id: REV_ID,
      status: 'published',
      helpfulCount: 1,
      unhelpfulCount: 0,
    });
    prisma.reviewVote.findUnique.mockResolvedValueOnce({
      reviewId: REV_ID,
      accountId: ACCT_ID,
      helpful: true,
    });
    tx.reviewVote.findUnique.mockResolvedValueOnce(null);
    tx.reviewVote.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '6',
      }),
    );

    const res = await service.voteReview(ACCT_ID, REV_ID, { helpful: true });
    expect(lockQuery).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ helpfulCount: 1, unhelpfulCount: 0, viewerVote: 'helpful' });
  });

  it('listAdminReviews returns deleted flags in one batched query per table without raw UUID fallbacks (RV-86)', async () => {
    const missingProd = '01936a1e-7c00-7000-8000-000000000099';
    const deletedProd = '01936a1e-7c00-7000-8000-000000000088';
    const deletedAcct = '01936a1e-7c00-7000-8000-000000000077';
    const anonAcct = '01936a1e-7c00-7000-8000-000000000066';
    const { service, prisma } = makeService();

    prisma.productReview.findMany.mockResolvedValueOnce([
      {
        id: REV_ID,
        productId: deletedProd,
        accountId: deletedAcct,
        rating: 4,
        title: 'Nice',
        body: 'Solid build quality.',
        status: 'under_review',
        flagReason: null,
        moderationNote: null,
        media: [],
        createdAt: new Date('2026-12-10T00:00:00Z'),
      },
      {
        id: '01936a1e-7c00-7000-8000-000000000010',
        productId: missingProd,
        accountId: anonAcct,
        rating: 2,
        title: 'Meh',
        body: 'Not what I expected.',
        status: 'under_review',
        flagReason: null,
        moderationNote: null,
        media: [],
        createdAt: new Date('2026-12-09T00:00:00Z'),
      },
    ]);
    prisma.product.findMany.mockResolvedValueOnce([
      {
        id: deletedProd,
        titleI18n: { en: 'Old Boots' },
        slug: 'old-boots',
        deletedAt: new Date('2026-12-01T00:00:00Z'),
      },
    ]);
    prisma.account.findMany.mockResolvedValueOnce([
      {
        id: deletedAcct,
        email: 'ana@example.test',
        deletedAt: new Date('2026-12-02T00:00:00Z'),
      },
      {
        id: anonAcct,
        email: 'deleted-01936a1e@anonymized.invalid',
        deletedAt: new Date('2026-12-03T00:00:00Z'),
      },
    ]);

    const res = await service.listAdminReviews({ status: 'under_review' });
    expect(prisma.product.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.account.findMany).toHaveBeenCalledTimes(1);
    expect(res.items[0]).toEqual(
      expect.objectContaining({
        productTitle: 'Old Boots',
        productDeleted: true,
        authorLabel: 'ana@example.test',
        authorDeleted: true,
      }),
    );
    expect(res.items[1]).toEqual(
      expect.objectContaining({
        productTitle: '',
        productDeleted: true,
        authorLabel: '',
        authorDeleted: true,
      }),
    );
    expect(res.items[1]?.productTitle).not.toContain(missingProd);
    expect(res.items[1]?.authorLabel).not.toContain(anonAcct);
  });
});
