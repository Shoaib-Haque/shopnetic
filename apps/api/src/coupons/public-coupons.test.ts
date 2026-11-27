import { describe, expect, it, vi } from 'vitest';
import type { Coupon } from '@shopnetic/db';
import { CouponService } from './coupon.service.js';
import { PublicCouponsController } from './coupon.controller.js';

function makeCoupon(over: Partial<Coupon> = {}): Coupon {
  const now = new Date();
  return {
    id: '0193a000-0000-7000-8000-000000000001',
    code: 'WELCOME10',
    codeNormalized: 'WELCOME10',
    name: 'Welcome 10%',
    ownerType: 'platform',
    sellerId: null,
    platformSharePct: null,
    kind: 'percent',
    percentBps: 1000,
    maxDiscountMinor: 2000n,
    amountMinor: null,
    minSpendMinor: 0n,
    appliesToSaleItems: false,
    startsAt: new Date(now.getTime() - 86_400_000),
    endsAt: new Date(now.getTime() + 86_400_000),
    maxRedemptions: 100,
    maxPerBuyer: 1,
    budgetMinor: null,
    redemptionCount: 0,
    spentMinor: 0n,
    status: 'active',
    pausedBy: null,
    pauseNote: null,
    isPublic: true,
    sellerAcceptedAt: null,
    sellerStoppedAt: null,
    createdById: null,
    createdAt: now,
    updatedAt: now,
    ...over,
  };
}

describe('Public coupons endpoint (CP-D11)', () => {
  it('returns only active, non-exhausted, accepted public coupons and never private codes', async () => {
    const rows: Coupon[] = [
      makeCoupon({ id: '0193a000-0000-7000-8000-000000000001', code: 'WELCOME10', isPublic: true }),
      makeCoupon({
        id: '0193a000-0000-7000-8000-000000000002',
        code: 'COFUND_PENDING',
        ownerType: 'co_funded',
        sellerId: '0193a000-0000-7000-8000-000000000099',
        sellerAcceptedAt: null,
        isPublic: true,
      }),
      makeCoupon({
        id: '0193a000-0000-7000-8000-000000000003',
        code: 'EXHAUSTED_USES',
        maxRedemptions: 5,
        redemptionCount: 5,
        isPublic: true,
      }),
      makeCoupon({
        id: '0193a000-0000-7000-8000-000000000004',
        code: 'EXHAUSTED_BUDGET',
        budgetMinor: 5000n,
        spentMinor: 5000n,
        isPublic: true,
      }),
    ];

    const findMany = vi.fn().mockResolvedValue(rows);
    const prisma = { coupon: { findMany } } as never;
    const audit = {} as never;
    const service = new CouponService(prisma, audit);
    const controller = new PublicCouponsController(service);

    const res = await controller.list({ id: 'req-1', headers: {} } as never, {
      sellerId: '0193a000-0000-7000-8000-000000000099',
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isPublic: true,
          status: 'active',
          sellerStoppedAt: null,
        }),
      }),
    );
    expect(res.data.map((c) => c.code)).toEqual(['WELCOME10']);
  });
});
