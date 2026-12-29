import { describe, expect, it, vi } from 'vitest';
import { Permission, type Actor } from '@shopnetic/auth';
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
    product: {
      findUnique: vi.fn().mockResolvedValue({ id: PROD_ID, status: 'active', deletedAt: null }),
    },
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
  it.each([
    ['unknown', null],
    ['a draft', { status: 'draft', deletedAt: null }],
    ['archived', { status: 'archived', deletedAt: null }],
    ['deleted', { status: 'active', deletedAt: new Date() }],
  ])('refuses a question when the product is %s (RV-94)', async (_name, product) => {
    const { service, prisma } = makeService();
    prisma.product.findUnique.mockResolvedValueOnce(product);
    await expect(
      service.createQuestion(ACCT_ID, { productId: PROD_ID, questionText: 'Does it fit?' }),
    ).rejects.toMatchObject({ status: 404 });
  });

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

  it('listHeld resolves product and author deleted flags in one batched query per table without leaking email (RV-86)', async () => {
    const missingProd = '01936a1e-7c00-7000-8000-000000000099';
    const deletedProd = '01936a1e-7c00-7000-8000-000000000088';
    const deletedAcct = '01936a1e-7c00-7000-8000-000000000077';
    const missingAcct = '01936a1e-7c00-7000-8000-000000000066';
    const { service, prisma } = makeService();
    const productFindMany = vi.fn().mockResolvedValue([
      {
        id: deletedProd,
        titleI18n: { en: 'Old Jacket' },
        slug: 'old-jacket',
        deletedAt: new Date('2026-12-01T00:00:00Z'),
      },
    ]);
    const accountFindMany = vi.fn().mockResolvedValue([
      {
        id: deletedAcct,
        email: 'deleted-buyer@example.test',
        deletedAt: new Date('2026-12-02T00:00:00Z'),
      },
    ]);
    Object.assign(prisma, {
      $queryRaw: vi.fn().mockResolvedValue([
        {
          id: Q_ID,
          kind: 'question',
          text: 'Call me?',
          questionText: null,
          authorType: 'buyer',
          accountId: deletedAcct,
          productId: deletedProd,
          createdAt: new Date('2026-12-10T00:00:00Z'),
        },
        {
          id: REV_ID,
          kind: 'answer',
          text: 'Check example.com',
          questionText: 'Where?',
          authorType: 'buyer',
          accountId: missingAcct,
          productId: missingProd,
          createdAt: new Date('2026-12-11T00:00:00Z'),
        },
      ]),
      product: { ...prisma.product, findMany: productFindMany },
      account: { ...prisma.account, findMany: accountFindMany },
    });

    const res = await service.listHeld({});
    expect(productFindMany).toHaveBeenCalledTimes(1);
    expect(accountFindMany).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(res.items)).not.toContain('deleted-buyer@example.test');
    expect(res.items[0]).toEqual(
      expect.objectContaining({
        productTitle: 'Old Jacket',
        productDeleted: true,
        authorLabel: 'd***',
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
  });

  it('listSellerReviews and listSellerQuestions return productDeleted and never raw UUIDs (RV-86)', async () => {
    const missingProd = '01936a1e-7c00-7000-8000-000000000099';
    const deletedProd = '01936a1e-7c00-7000-8000-000000000088';
    const { service, prisma } = makeService();
    const productFindMany = vi.fn().mockResolvedValue([
      {
        id: deletedProd,
        titleI18n: { en: 'Retired Tee' },
        slug: 'retired-tee',
        deletedAt: new Date('2026-12-01T00:00:00Z'),
      },
    ]);
    Object.assign(prisma, {
      $queryRaw: vi.fn().mockResolvedValue([{ id: REV_ID }, { id: Q_ID }]),
      productReview: {
        ...prisma.productReview,
        findMany: vi.fn().mockResolvedValue([
          {
            id: REV_ID,
            productId: deletedProd,
            rating: 5,
            title: 'Great',
            body: 'Loved it',
            sellerResponse: null,
            sellerRespondedAt: null,
            createdAt: new Date('2026-12-10T00:00:00Z'),
          },
          {
            id: Q_ID,
            productId: missingProd,
            rating: 4,
            title: 'Good',
            body: 'Works well',
            sellerResponse: null,
            sellerRespondedAt: null,
            createdAt: new Date('2026-12-11T00:00:00Z'),
          },
        ]),
      },
      productQuestion: {
        ...prisma.productQuestion,
        findMany: vi.fn().mockResolvedValue([
          {
            id: Q_ID,
            productId: missingProd,
            questionText: 'Size?',
            createdAt: new Date('2026-12-10T00:00:00Z'),
            answers: [],
          },
        ]),
      },
      offer: { ...prisma.offer, findMany: vi.fn().mockResolvedValue([{ variantId: 'var-1' }]) },
      variant: {
        ...prisma.variant,
        findMany: vi.fn().mockResolvedValue([{ productId: missingProd }]),
      },
      product: { ...prisma.product, findMany: productFindMany },
    });

    const sellerActor: Actor = {
      accountId: ACCT_ID,
      plane: 'marketplace',
      grants: [
        {
          role: 'SELLER_OWNER',
          scopeType: 'seller',
          scopeId: 'seller-1',
          permissions: [Permission.SELLER_MESSAGES_REPLY],
        },
      ],
    };

    const reviewsRes = await service.listSellerReviews(sellerActor, {});
    expect(productFindMany).toHaveBeenCalledTimes(1);
    expect(reviewsRes.items[0]).toEqual(
      expect.objectContaining({
        productTitle: 'Retired Tee',
        productDeleted: true,
      }),
    );
    expect(reviewsRes.items[1]).toEqual(
      expect.objectContaining({
        productTitle: '',
        productDeleted: true,
      }),
    );
    expect(JSON.stringify(reviewsRes.items[1]?.productTitle)).not.toContain(missingProd);

    const questionsRes = await service.listSellerQuestions(sellerActor, {});
    expect(productFindMany).toHaveBeenCalledTimes(2);
    expect(questionsRes.items[0]).toEqual(
      expect.objectContaining({
        productTitle: '',
        productDeleted: true,
      }),
    );
  });
});
