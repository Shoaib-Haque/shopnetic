import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Permission, type Actor } from '@shopnetic/auth';
import { STOREFRONT_AUDIENCE } from '../identity/access-token.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminReviewsController } from './admin-reviews.controller.js';
import { QaService } from './qa.service.js';
import { ReviewsController } from './reviews.controller.js';
import { ReviewsService } from './reviews.service.js';

const PROD_ID = '01936a1e-7c00-7000-8000-000000000001';
const REV_ID = '01936a1e-7c00-7000-8000-000000000004';

const buyerActor: Actor = {
  accountId: '01936a1e-7c00-7000-8000-000000000010',
  plane: 'marketplace',
  grants: [
    { role: 'BUYER', scopeType: 'self', scopeId: null, permissions: [Permission.REVIEW_WRITE] },
  ],
};

const staffActor: Actor = {
  accountId: '01936a1e-7c00-7000-8000-000000000020',
  plane: 'staff',
  grants: [
    {
      role: 'SERVICE_ADMIN',
      scopeType: 'global',
      scopeId: null,
      permissions: [Permission.REVIEW_MODERATE],
    },
  ],
};

describe('Reviews & AdminReviews HTTP controllers', () => {
  let app: HttpApp;

  const mockReviews = {
    listProductReviews: vi.fn().mockResolvedValue({
      summary: { ratingAvg: 0, ratingCount: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
      items: [],
      nextCursor: null,
    }),
    getEligibility: vi.fn().mockResolvedValue({
      eligible: false,
      orderLineId: null,
      variantId: null,
      existingReview: null,
    }),
    createReview: vi.fn(),
    listAdminReviews: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    moderateReview: vi.fn().mockResolvedValue({ id: REV_ID, status: 'published' }),
  };

  const mockQa = {
    listHeld: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    moderateHeld: vi.fn().mockResolvedValue({ id: REV_ID, status: 'hidden' }),
  };

  beforeAll(async () => {
    app = await startHttpApp([
      {
        controller: ReviewsController,
        deps: [{ token: ReviewsService, value: mockReviews }],
      },
      {
        controller: AdminReviewsController,
        deps: [
          { token: ReviewsService, value: mockReviews },
          { token: QaService, value: mockQa },
        ],
      },
    ]);
  });

  afterAll(async () => {
    await app.close();
  });

  it('allows public GET /reviews/v1/products/:productId and guards eligibility/moderation', async () => {
    const pub = await app.request('GET', `/reviews/v1/products/${PROD_ID}`);
    expect(pub.status).toBe(200);

    const eligUnauth = await app.request('GET', `/reviews/v1/eligibility?productId=${PROD_ID}`);
    expect(eligUnauth.status).toBe(401);

    const eligOk = await app.request('GET', `/reviews/v1/eligibility?productId=${PROD_ID}`, {
      actor: buyerActor,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(eligOk.status).toBe(200);

    // A malformed id is "not found", never a database error.
    for (const path of ['eligibility?productId=x', 'eligibility', 'products/x']) {
      const bad = await app.request('GET', `/reviews/v1/${path}`, {
        actor: buyerActor,
        audience: STOREFRONT_AUDIENCE,
      });
      expect(bad.status).toBe(404);
    }

    const adminAsBuyer = await app.request('GET', '/admin/v1/reviews', {
      actor: buyerActor,
      audience: STOREFRONT_AUDIENCE,
    });
    expect(adminAsBuyer.status).toBe(401);

    const adminOk = await app.request('GET', '/admin/v1/reviews', { actor: staffActor });
    expect(adminOk.status).toBe(200);

    const modOk = await app.request('POST', `/admin/v1/reviews/${REV_ID}/moderate`, {
      actor: staffActor,
      body: { action: 'publish' },
    });
    expect(modOk.status).toBe(201);
  });

  it('held questions and answers are for staff with review:moderate only', async () => {
    const list = '/admin/v1/reviews/held-qa';
    expect((await app.request('GET', list)).status).toBe(401);
    const withoutPermission: Actor = { ...staffActor, grants: [] };
    expect((await app.request('GET', list, { actor: withoutPermission })).status).toBe(403);
    expect((await app.request('GET', list, { actor: staffActor })).status).toBe(200);
    expect((await app.request('GET', `${list}?cursor=x`, { actor: staffActor })).status).toBe(400);

    const decide = `${list}/answers/${REV_ID}/moderate`;
    const body = { action: 'hide' };
    expect((await app.request('POST', decide, { actor: withoutPermission, body })).status).toBe(
      403,
    );
    expect(
      (await app.request('POST', decide, { actor: staffActor, body: { action: 'x' } })).status,
    ).toBe(422);
    expect(mockQa.moderateHeld).not.toHaveBeenCalled();
    expect((await app.request('POST', decide, { actor: staffActor, body })).status).toBe(200);
    expect(mockQa.moderateHeld.mock.calls[0]?.slice(1, 3)).toEqual(['answer', REV_ID]);
  });
});
