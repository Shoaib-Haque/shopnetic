import { describe, expect, it, vi } from 'vitest';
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
  };
  const prisma = {
    orderLine: { findFirst: vi.fn().mockResolvedValue(null) },
    productReview: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    product: { findUnique: vi.fn() },
    account: {
      findUnique: vi.fn().mockResolvedValue({ email: 'buyer@shopnetic.test' }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    reviewVote: { findMany: vi.fn().mockResolvedValue([]) },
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
});
