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

  beforeEach(() => {
    mockPrisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
    };
    mockRedis = {
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockResolvedValue('OK'),
    };
    mockSearchQueue = {
      addBulk: vi.fn().mockResolvedValue([]),
    };
    mockLogger = {
      info: vi.fn(),
      warn: vi.fn(),
    };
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
    });

    expect(result.from).toEqual(new Date('2026-11-17T12:00:00.000Z'));
    expect(result.to).toEqual(now);
    expect(mockRedis.set).toHaveBeenCalledWith(SALE_WINDOW_REDIS_KEY, now.getTime().toString());
    expect(mockSearchQueue.addBulk).not.toHaveBeenCalled();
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
    });

    // 11:55:00 - 1 min = 11:54:00
    expect(result.from).toEqual(new Date('2026-11-18T11:54:00.000Z'));
    expect(result.to).toEqual(now);
    expect(mockRedis.set).toHaveBeenCalledWith(SALE_WINDOW_REDIS_KEY, now.getTime().toString());
  });

  it('enqueues variant upsert jobs with deterministic deduplicated jobId', async () => {
    (mockRedis.get as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    (mockPrisma.$queryRaw as ReturnType<typeof vi.fn>).mockResolvedValue([
      { variant_id: '018f0000-0000-7000-8000-000000000001' },
      { variant_id: '018f0000-0000-7000-8000-000000000002' },
    ]);

    const result = await sweepSaleWindows({
      prisma: mockPrisma as PrismaClient,
      redis: mockRedis as Redis,
      searchIndexQueue: mockSearchQueue as Queue<SearchIndexJob>,
      env: { SALE_WINDOW_LOOKBACK_HOURS: 24, SALE_WINDOW_OVERLAP_MS: 60_000 },
      logger: mockLogger,
      now,
    });

    expect(result.variantsDispatched).toBe(2);
    expect(mockSearchQueue.addBulk).toHaveBeenCalledTimes(1);
    expect(mockSearchQueue.addBulk).toHaveBeenCalledWith([
      {
        name: 'variant.sale_window_transition',
        data: {
          action: 'upsert',
          variantId: '018f0000-0000-7000-8000-000000000001',
        },
        opts: {
          jobId: `sale_window_018f0000-0000-7000-8000-000000000001_${nowEpochMinute}`,
          removeOnComplete: true,
        },
      },
      {
        name: 'variant.sale_window_transition',
        data: {
          action: 'upsert',
          variantId: '018f0000-0000-7000-8000-000000000002',
        },
        opts: {
          jobId: `sale_window_018f0000-0000-7000-8000-000000000002_${nowEpochMinute}`,
          removeOnComplete: true,
        },
      },
    ]);
    expect(mockRedis.set).toHaveBeenCalledWith(SALE_WINDOW_REDIS_KEY, now.getTime().toString());
  });
});
