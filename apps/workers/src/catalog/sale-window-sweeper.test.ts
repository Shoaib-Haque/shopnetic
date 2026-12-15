import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { PrismaClient } from '@shopnetic/db';
import type { Redis } from 'ioredis';
import type { Queue } from 'bullmq';
import type { SearchIndexJob } from '@shopnetic/events';
import {
  sweepSaleWindows,
  SALE_WINDOW_REDIS_KEY,
  type SaleWindowLogger,
} from './sale-window-sweeper.js';

describe('sweepSaleWindows', () => {
  const now = new Date('2026-11-18T12:00:00.000Z');
  const nowEpochMinute = Math.floor(now.getTime() / 60_000);

  let mockPrisma: Partial<PrismaClient>;
  let mockRedis: Partial<Redis>;
  let mockSearchQueue: Partial<Queue<SearchIndexJob>>;
  let mockLogger: SaleWindowLogger;
  let mockRecalc: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockPrisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $transaction: vi.fn().mockResolvedValue(undefined),
    };
    mockRedis = {
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockResolvedValue('OK'),
    };
    mockSearchQueue = {
      add: vi.fn().mockResolvedValue({} as never),
    };
    mockLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    mockRecalc = vi.fn().mockResolvedValue(undefined);
  });

  it('uses 24h lookback when watermark key is missing in Redis', async () => {
    (mockRedis.get as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    const result = await sweepSaleWindows({
      prisma: mockPrisma as PrismaClient,
      redis: mockRedis as Redis,
      searchIndexQueue: mockSearchQueue as Queue<SearchIndexJob>,
      env: { SALE_WINDOW_LOOKBACK_HOURS: 24, SALE_WINDOW_OVERLAP_MS: 60_000 },
      logger: mockLogger,
      now,
      recalculateFn: mockRecalc,
    });

    expect(result.from).toEqual(new Date('2026-11-17T12:00:00.000Z'));
    expect(result.to).toEqual(now);
    expect(mockRedis.set).toHaveBeenCalledWith(SALE_WINDOW_REDIS_KEY, now.getTime().toString());
    expect(mockSearchQueue.add).not.toHaveBeenCalled();
    expect(mockRecalc).not.toHaveBeenCalled();
  });

  it('uses lastRun - overlapMs when watermark key exists in Redis', async () => {
    const lastRunTs = new Date('2026-11-18T11:55:00.000Z').getTime(); // 5 min ago
    (mockRedis.get as ReturnType<typeof vi.fn>).mockResolvedValue(lastRunTs.toString());

    const result = await sweepSaleWindows({
      prisma: mockPrisma as PrismaClient,
      redis: mockRedis as Redis,
      searchIndexQueue: mockSearchQueue as Queue<SearchIndexJob>,
      env: { SALE_WINDOW_LOOKBACK_HOURS: 24, SALE_WINDOW_OVERLAP_MS: 60_000 }, // 1 min overlap
      logger: mockLogger,
      now,
      recalculateFn: mockRecalc,
    });

    // 11:55:00 - 1 min = 11:54:00
    expect(result.from).toEqual(new Date('2026-11-18T11:54:00.000Z'));
    expect(result.to).toEqual(now);
    expect(mockRedis.set).toHaveBeenCalledWith(SALE_WINDOW_REDIS_KEY, now.getTime().toString());
  });

  it('recalculates buybox then enqueues variant upsert jobs with retry backoff', async () => {
    (mockRedis.get as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (mockPrisma.$queryRaw as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([
        { id: 'offer-1', variant_id: '018f0000-0000-7000-8000-000000000001' },
        { id: 'offer-2', variant_id: '018f0000-0000-7000-8000-000000000002' },
        { id: 'offer-3', variant_id: '018f0000-0000-7000-8000-000000000002' },
      ])
      .mockResolvedValueOnce([]);

    const result = await sweepSaleWindows({
      prisma: mockPrisma as PrismaClient,
      redis: mockRedis as Redis,
      searchIndexQueue: mockSearchQueue as Queue<SearchIndexJob>,
      env: { SALE_WINDOW_LOOKBACK_HOURS: 24, SALE_WINDOW_OVERLAP_MS: 60_000 },
      logger: mockLogger,
      now,
      recalculateFn: mockRecalc,
    });

    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(3); // price history, per offer
    expect(result.variantsDispatched).toBe(2);
    expect(mockRecalc).toHaveBeenCalledTimes(2);
    expect(mockRecalc).toHaveBeenNthCalledWith(
      1,
      mockPrisma,
      '018f0000-0000-7000-8000-000000000001',
    );
    expect(mockRecalc).toHaveBeenNthCalledWith(
      2,
      mockPrisma,
      '018f0000-0000-7000-8000-000000000002',
    );

    expect(mockSearchQueue.add).toHaveBeenCalledTimes(2);
    expect(mockSearchQueue.add).toHaveBeenNthCalledWith(
      1,
      'variant.sale_window_transition',
      {
        action: 'upsert',
        variantId: '018f0000-0000-7000-8000-000000000001',
      },
      {
        jobId: `sale_window_018f0000-0000-7000-8000-000000000001_${nowEpochMinute}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
      },
    );
    expect(mockRedis.set).toHaveBeenCalledWith(SALE_WINDOW_REDIS_KEY, now.getTime().toString());
  });

  it('keeps the watermark in Redis when a recalculation fails', async () => {
    (mockRedis.get as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (mockPrisma.$queryRaw as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([
        { id: 'offer-1', variant_id: '018f0000-0000-7000-8000-000000000001' },
        { id: 'offer-2', variant_id: '018f0000-0000-7000-8000-000000000002' },
      ])
      .mockResolvedValueOnce([]);

    mockRecalc
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('DB transaction deadlock'));

    const result = await sweepSaleWindows({
      prisma: mockPrisma as PrismaClient,
      redis: mockRedis as Redis,
      searchIndexQueue: mockSearchQueue as Queue<SearchIndexJob>,
      env: { SALE_WINDOW_LOOKBACK_HOURS: 24, SALE_WINDOW_OVERLAP_MS: 60_000 },
      logger: mockLogger,
      now,
      recalculateFn: mockRecalc,
    });

    expect(result.variantsDispatched).toBe(1);
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
    expect(mockLogger.warn).toHaveBeenCalledTimes(1);
    // CRITICAL: Redis watermark must NOT advance when any variant failed
    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  it('keeps the watermark when a price could not be recorded (plan/49 CM-T3)', async () => {
    (mockPrisma.$queryRaw as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([{ id: 'offer-1', variant_id: 'variant-1' }])
      .mockResolvedValueOnce([]);
    (mockPrisma.$transaction as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('down'));

    const result = await sweepSaleWindows({
      prisma: mockPrisma as PrismaClient,
      redis: mockRedis as Redis,
      searchIndexQueue: mockSearchQueue as Queue<SearchIndexJob>,
      env: { SALE_WINDOW_LOOKBACK_HOURS: 24, SALE_WINDOW_OVERLAP_MS: 60_000 },
      logger: mockLogger,
      now,
      recalculateFn: mockRecalc,
    });

    expect(result.variantsDispatched).toBe(1);
    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  it('re-indexes the product of a volume price whose start or end passed (plan/34 VP10)', async () => {
    (mockRedis.get as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (mockPrisma.$queryRaw as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ product_id: '018f0000-0000-7000-8000-0000000000p1' }]);

    const result = await sweepSaleWindows({
      prisma: mockPrisma as PrismaClient,
      redis: mockRedis as Redis,
      searchIndexQueue: mockSearchQueue as Queue<SearchIndexJob>,
      env: { SALE_WINDOW_LOOKBACK_HOURS: 24, SALE_WINDOW_OVERLAP_MS: 60_000 },
      logger: mockLogger,
      now,
      recalculateFn: mockRecalc,
    });

    expect(result.productsDispatched).toBe(1);
    expect(mockRecalc).not.toHaveBeenCalled();
    expect(mockSearchQueue.add).toHaveBeenCalledWith(
      'product.volume_price_window_transition',
      { action: 'upsert', productId: '018f0000-0000-7000-8000-0000000000p1' },
      expect.objectContaining({
        jobId: `volume_window_018f0000-0000-7000-8000-0000000000p1_${nowEpochMinute}`,
      }),
    );
    expect(mockRedis.set).toHaveBeenCalledWith(SALE_WINDOW_REDIS_KEY, now.getTime().toString());
  });
});
