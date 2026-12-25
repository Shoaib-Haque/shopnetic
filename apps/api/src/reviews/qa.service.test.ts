import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../common/app-error.js';
import { QaService } from './qa.service.js';

const PROD_ID = '01936a1e-7c00-7000-8000-000000000001';
const ACCT_ID = '01936a1e-7c00-7000-8000-000000000002';
const Q_ID = '01936a1e-7c00-7000-8000-000000000003';
const REV_ID = '01936a1e-7c00-7000-8000-000000000004';

function makeService() {
  const tx = {
    productQuestion: {
      create: vi.fn().mockResolvedValue({
        id: Q_ID,
        productId: PROD_ID,
        accountId: ACCT_ID,
        questionText: 'Is this machine washable?',
        upvotes: 0,
        createdAt: new Date('2026-11-26T00:00:00Z'),
      }),
    },
    productAnswer: {
      create: vi.fn().mockResolvedValue({
        id: '01936a1e-7c00-7000-8000-000000000005',
        authorType: 'buyer',
        isVerifiedPurchase: true,
        answerText: 'Yes, cold wash works great.',
        isAccepted: false,
        upvotes: 0,
        createdAt: new Date('2026-11-26T00:00:00Z'),
      }),
    },
    productReview: {
      update: vi.fn().mockResolvedValue({
        id: REV_ID,
        sellerResponse: 'Thank you for your feedback!',
        sellerRespondedAt: new Date('2026-11-26T00:00:00Z'),
      }),
    },
    reviewOutbox: { create: vi.fn() },
  };
  const prisma = {
    product: { findUnique: vi.fn().mockResolvedValue({ id: PROD_ID }) },
    productQuestion: {
      findUnique: vi.fn().mockResolvedValue({ id: Q_ID, productId: PROD_ID, status: 'published' }),
    },
    productReview: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ id: REV_ID, productId: PROD_ID, status: 'published' }),
    },
    orderLine: { findFirst: vi.fn().mockResolvedValue({ id: 'line-1' }) },
    seller: { findUnique: vi.fn().mockResolvedValue({ id: 'seller-1', status: 'approved' }) },
    variant: { findMany: vi.fn().mockResolvedValue([{ id: 'var-1' }]) },
    offer: { findFirst: vi.fn().mockResolvedValue({ id: 'offer-1' }) },
    account: { findUnique: vi.fn().mockResolvedValue({ email: 'buyer@shopnetic.test' }) },
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const service: QaService = Reflect.construct(QaService, [prisma]);
  return { service, prisma, tx };
}

describe('QaService', () => {
  it('creates a product question and verified buyer answer', async () => {
    const { service } = makeService();
    const q = await service.createQuestion(ACCT_ID, {
      productId: PROD_ID,
      questionText: 'Is this machine washable?',
    });
    expect(q.questionText).toBe('Is this machine washable?');

    const ans = await service.createAnswer(ACCT_ID, Q_ID, {
      answerText: 'Yes, cold wash works great.',
    });
    expect(ans.isVerifiedPurchase).toBe(true);
    expect(ans.authorType).toBe('buyer');
  });

  it('rejects seller reply containing external URLs', async () => {
    const { service } = makeService();
    await expect(
      service.replyToReview({ accountId: ACCT_ID, plane: 'marketplace', grants: [] }, REV_ID, {
        response: 'Visit https://offsite.example.com for warranty.',
      }),
    ).rejects.toThrow(AppError);
  });
});
