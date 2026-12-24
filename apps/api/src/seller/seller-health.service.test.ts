import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SellerHealthService } from './seller-health.service.js';

const row = (day: string, odrDefects: number, odrOrders: number) => ({
  day: new Date(`${day}T00:00:00Z`),
  level: 'poor' as const,
  odrDefects,
  odrOrders,
  lsrLate: 1,
  lsrShipped: 50,
  crCancelled: 0,
  crOrders: 5,
  vtrScanned: 0,
  vtrLabels: 0,
  returnRequests: 2,
  returnDelivered: 40,
});

function serviceWith(rows: ReturnType<typeof row>[]) {
  const prisma = {
    seller: {
      findUnique: vi.fn(async () => ({
        ratingAvg: { toString: () => '4.25' },
        ratingCount: 8,
        replyBucket: 'within_day',
      })),
    },
    sellerHealthDay: { findMany: vi.fn(async () => rows) },
  };
  return new SellerHealthService(prisma as object as PrismaService);
}

describe('SellerHealthService.forSeller (plan/53 SD0)', () => {
  it('uses the latest day for metrics and keeps the history oldest first', async () => {
    const h = await serviceWith([row('2026-12-22', 0, 100), row('2026-12-23', 2, 100)]).forSeller(
      'sid',
      new Date('2026-12-24T05:00:00Z'),
    );
    expect(h.asOf).toBe('2026-12-23');
    expect(h.level).toBe('poor');
    const odr = h.metrics.find((m) => m.key === 'odr')!;
    expect(odr).toMatchObject({ num: 2, den: 100, ratePct: 2, level: 'poor', limitPct: 1 });
    expect(h.metrics.find((m) => m.key === 'cr')!.level).toBe('not_enough');
    expect(h.metrics.find((m) => m.key === 'vtr')!.ratePct).toBeNull();
    expect(h.returnRate.ratePct).toBe(5);
    expect(h.rating).toEqual({ avg: 4.25, count: 8 });
    expect(h.history.map((d) => d.day)).toEqual(['2026-12-22', '2026-12-23']);
    expect(h.history[0]!.odr).toBe(0);
  });

  it('before the first run: no date, not enough orders', async () => {
    const h = await serviceWith([]).forSeller('sid');
    expect(h.asOf).toBeNull();
    expect(h.level).toBe('not_enough');
    expect(h.metrics.every((m) => m.level === 'not_enough')).toBe(true);
  });
});
