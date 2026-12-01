import { Controller, Post } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import type { Prisma } from '@shopnetic/db';
import type { AuditService } from '../audit/audit.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { startHttpApp, type HttpApp } from '../test/http-app.js';
import { AdminBogoDealsController, PublicBogoDealsController } from './bogo-deal.controller.js';
import { BogoDealService } from './bogo-deal.service.js';
import type { AppliedDealResult, BogoDealForEval } from './bogo-eval.js';
import type { CouponService } from './coupon.service.js';

const DEAL_ID = '01a22c12-0000-7000-8000-000000000001';
const SELLER = '01a22c12-0000-7000-8000-0000000000aa';

const evalDeal: BogoDealForEval = {
  id: DEAL_ID,
  name: 'Apex 3 for 2',
  ownerType: 'seller',
  sellerId: SELLER,
  sellerName: 'Apex',
  buyQty: 2,
  getQty: 1,
  rewardKind: 'free',
  percentBps: null,
  amountMinor: null,
  maxSetsPerOrder: null,
  appliesToSaleItems: false,
  budgetMinor: null,
  spentMinor: 0n,
  createdAt: new Date('2026-11-01T00:00:00Z'),
  buyProducts: [],
  getProducts: [],
};

/** A tx in which the deal was paused after the buyer saw the price. */
const pausedTx = {
  $queryRaw: async () => [],
  $executeRaw: async () => 0,
  bogoDeal: {
    findUnique: async () => ({
      id: DEAL_ID,
      sellerId: SELLER,
      status: 'paused',
      startsAt: new Date('2026-01-01T00:00:00Z'),
      endsAt: new Date('2099-01-01T00:00:00Z'),
      budgetMinor: null,
      spentMinor: 0n,
    }),
  },
  bogoDealUse: { create: async () => ({}) },
};

function isTx(x: object): x is Prisma.TransactionClient {
  return 'bogoDeal' in x;
}

/** Calls the real BogoDealService.recordAtPlacement so its error goes through the real filter. */
@Controller('test-bogo')
class TestPlacementController {
  @Post('place')
  async place(): Promise<void> {
    const service = new BogoDealService(
      {} as PrismaService,
      {} as AuditService,
      {} as CouponService,
    );
    const applied: AppliedDealResult = {
      deal: evalDeal,
      sets: 1,
      discountMinor: 1299n,
      perLine: new Map([['line-1', 1299n]]),
      usedUnitKeys: [],
    };
    if (!isTx(pausedTx)) throw new Error('bad fake tx');
    await service.recordAtPlacement(
      pausedTx,
      'order-1',
      'account-1',
      [applied],
      new Map([[SELLER, 'sub-1']]),
    );
  }
}

const admin: Actor = {
  accountId: '01a22c12-0000-7000-8000-0000000000ad',
  plane: 'staff',
  grants: [
    {
      role: Role.ADMIN,
      scopeType: 'global',
      scopeId: null,
      permissions: [Permission.COUPON_MANAGE],
    },
  ],
};

describe('C4 deals over HTTP', () => {
  let app: HttpApp;
  const optionCalls: unknown[] = [];

  beforeAll(async () => {
    const fakeDeals = {
      listPublicDeals: async () => [],
      listAdminProductOptions: async (_actor: Actor, query: unknown) => {
        optionCalls.push(query);
        return [];
      },
    };
    app = await startHttpApp([
      { controller: TestPlacementController, deps: [] },
      {
        controller: PublicBogoDealsController,
        deps: [{ token: BogoDealService, value: fakeDeals }],
      },
      {
        controller: AdminBogoDealsController,
        deps: [{ token: BogoDealService, value: fakeDeals }],
      },
    ]);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('a deal paused before placement: 409 PROMOTION_CHANGED envelope (BG6)', async () => {
    const res = await app.request('POST', '/test-bogo/place');
    expect(res.status).toBe(409);
    const body = res.body as { error: { code: string; status: number; detail: string } };
    expect(body.error.code).toBe('PROMOTION_CHANGED');
    expect(body.error.status).toBe(409);
  });

  it('public deals are cacheable for 60 seconds (BG12)', async () => {
    const res = await app.request('GET', `/promotions/v1/bogo-deals/public?sellerId=${SELLER}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
  });

  it('product-options is its own route, not read as a deal id (BG12)', async () => {
    const res = await app.request(
      'GET',
      `/admin/v1/bogo-deals/product-options?sellerId=${SELLER}&q=tee`,
      { actor: admin },
    );
    expect(res.status).toBe(200);
    expect(optionCalls).toEqual([{ sellerId: SELLER, q: 'tee', limit: 20 }]);
  });
});
