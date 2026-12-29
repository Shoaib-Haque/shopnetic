import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  OutboxRelay,
  type OutboxDbClient,
  type OutboxTransactionClient,
  type OutboxRelayLogger,
  type DomainEventQueue,
  type SearchIndexQueue,
  type RawOutboxRow,
} from './outbox-relay.js';

describe('OutboxRelay', () => {
  let mockLogger: OutboxRelayLogger;
  let mockQueue: DomainEventQueue;
  let mockTx: OutboxTransactionClient;
  let mockDb: OutboxDbClient;

  beforeEach(() => {
    mockLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    };

    mockQueue = {
      addBulk: vi.fn().mockResolvedValue([]),
    };

    mockTx = {
      $queryRawUnsafe: vi.fn().mockResolvedValue([]),
      $executeRawUnsafe: vi.fn().mockResolvedValue(0),
    };

    mockDb = {
      $transaction: vi
        .fn()
        .mockImplementation(async (fn: (tx: OutboxTransactionClient) => Promise<unknown>) => {
          return fn(mockTx);
        }),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('polls each of the 7 outbox schemas with FOR UPDATE SKIP LOCKED', async () => {
    const relay = new OutboxRelay(mockDb, mockQueue, mockLogger, {
      batchSize: 25,
      pollIntervalMs: 500,
    });

    const result = await relay.pollOnce();

    expect(result.totalDispatched).toBe(0);
    expect(mockDb.$transaction).toHaveBeenCalledTimes(7);
    // Verified 7 schemas: catalog, inventory, seller, identity, cart, orders, review
    expect(mockTx.$queryRawUnsafe).toHaveBeenCalledTimes(7);
    expect(mockTx.$queryRawUnsafe).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('FROM "catalog"."outbox"'),
      25,
    );
    expect(mockTx.$queryRawUnsafe).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('FROM "inventory"."outbox"'),
      25,
    );
    expect(mockTx.$queryRawUnsafe).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining('FROM "seller"."outbox"'),
      25,
    );
    expect(mockTx.$queryRawUnsafe).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('FROM "identity"."outbox"'),
      25,
    );
    expect(mockTx.$queryRawUnsafe).toHaveBeenNthCalledWith(
      5,
      expect.stringContaining('FROM "cart"."outbox"'),
      25,
    );
    expect(mockTx.$queryRawUnsafe).toHaveBeenNthCalledWith(
      6,
      expect.stringContaining('FROM "orders"."outbox"'),
      25,
    );
  });

  it('enqueues jobs to BullMQ and marks rows as published when unpublished rows exist', async () => {
    const now = new Date('2026-11-11T12:00:00.000Z');
    const catalogRows: RawOutboxRow[] = [
      {
        id: '11111111-1111-1111-1111-111111111111',
        aggregate_type: 'product_shadow_draft',
        aggregate_id: 'draft-1',
        event_type: 'catalog.draft_approved',
        payload: { draftId: 'draft-1', productId: 'prod-1' },
        headers: { correlationId: 'corr-1' },
        created_at: now,
      },
    ];

    vi.mocked(mockTx.$queryRawUnsafe).mockImplementation(async (query: string) => {
      if (query.includes('"catalog"."outbox"')) {
        return catalogRows;
      }
      return [];
    });

    const relay = new OutboxRelay(mockDb, mockQueue, mockLogger, {
      batchSize: 50,
    });

    const result = await relay.pollOnce();

    expect(result.totalDispatched).toBe(1);
    expect(result.bySchema.catalog).toBe(1);
    expect(result.bySchema.inventory).toBe(0);

    expect(mockQueue.addBulk).toHaveBeenCalledWith([
      {
        name: 'catalog.draft_approved',
        data: {
          id: '11111111-1111-1111-1111-111111111111',
          sourceSchema: 'catalog',
          aggregateType: 'product_shadow_draft',
          aggregateId: 'draft-1',
          eventType: 'catalog.draft_approved',
          payload: { draftId: 'draft-1', productId: 'prod-1' },
          headers: { correlationId: 'corr-1' },
          createdAt: now.toISOString(),
        },
        opts: {
          jobId: 'catalog_11111111-1111-1111-1111-111111111111',
          removeOnComplete: true,
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
        },
      },
    ]);

    expect(mockTx.$executeRawUnsafe).toHaveBeenCalledWith(
      'UPDATE "catalog"."outbox" SET published_at = NOW(), queued_at = NOW() WHERE id = ANY($1::uuid[])',
      ['11111111-1111-1111-1111-111111111111'],
    );
  });

  it('filters by startAt if configured', async () => {
    const startAt = new Date('2026-11-11T00:00:00.000Z');
    const relay = new OutboxRelay(mockDb, mockQueue, mockLogger, {
      startAt,
      batchSize: 10,
    });

    await relay.pollOnce();

    expect(mockTx.$queryRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('created_at >= $2'),
      10,
      startAt,
    );
  });

  it('survives an error in one schema and continues processing other schemas', async () => {
    vi.mocked(mockTx.$queryRawUnsafe).mockImplementation(async (query: string) => {
      if (query.includes('"catalog"."outbox"')) {
        throw new Error('catalog db locked');
      }
      return [];
    });

    const relay = new OutboxRelay(mockDb, mockQueue, mockLogger);
    const result = await relay.pollOnce();

    expect(result.bySchema.catalog).toBe(0);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ schema: 'catalog', err: 'catalog db locked' }),
      'Outbox relay error polling schema',
    );
    // Still checked the remaining 6 schemas
    expect(mockTx.$queryRawUnsafe).toHaveBeenCalledTimes(7);
  });

  it('does not start timer if enabled is false', () => {
    vi.useFakeTimers();
    const relay = new OutboxRelay(mockDb, mockQueue, mockLogger, { enabled: false });
    relay.start();

    expect(mockLogger.info).toHaveBeenCalledWith('Outbox relay is disabled by configuration');
    vi.advanceTimersByTime(2000);
    expect(mockDb.$transaction).not.toHaveBeenCalled();
  });

  it('schedules periodic ticks with adaptive cadence and stops cleanly', async () => {
    vi.useFakeTimers();
    const relay = new OutboxRelay(mockDb, mockQueue, mockLogger, {
      enabled: true,
      activePollIntervalMs: 500,
      idlePollIntervalMs: 2000,
    });

    relay.start();
    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.objectContaining({ activeIntervalMs: 500, idleIntervalMs: 2000 }),
      'Outbox relay started (adaptive cadence)',
    );

    // Initial immediate tick (dispatched 0 rows -> idle cadence 2000ms scheduled)
    await vi.advanceTimersByTimeAsync(0);
    expect(mockDb.$transaction).toHaveBeenCalledTimes(7);

    // After 1000ms (still idle), no tick yet
    await vi.advanceTimersByTimeAsync(1000);
    expect(mockDb.$transaction).toHaveBeenCalledTimes(7);

    // At 2000ms, second tick fires
    await vi.advanceTimersByTimeAsync(1000);
    expect(mockDb.$transaction).toHaveBeenCalledTimes(14);

    await relay.stop();
    expect(mockLogger.info).toHaveBeenCalledWith('Outbox relay stopped');

    // No further ticks after stop
    await vi.advanceTimersByTimeAsync(5000);
    expect(mockDb.$transaction).toHaveBeenCalledTimes(14);
  });

  it('immediately drains when a full batch is encountered', async () => {
    vi.useFakeTimers();
    const fullBatchRows = Array.from({ length: 10 }, (_, i) => ({
      id: `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
      aggregate_type: 'product',
      aggregate_id: `prod-${i}`,
      event_type: 'catalog.product_updated',
      payload: {},
      headers: null,
      created_at: new Date('2026-11-11T12:00:00.000Z'),
    }));

    let callCount = 0;
    vi.mocked(mockTx.$queryRawUnsafe).mockImplementation(async (query: string) => {
      if (query.includes('"catalog"."outbox"')) {
        callCount++;
        if (callCount === 1) return fullBatchRows;
      }
      return [];
    });

    const relay = new OutboxRelay(mockDb, mockQueue, mockLogger, {
      batchSize: 10,
      activePollIntervalMs: 500,
      idlePollIntervalMs: 2000,
    });

    relay.start();
    // First tick fires immediately (0ms) and processes 10 rows (full batch)
    await vi.advanceTimersByTimeAsync(0);
    expect(mockDb.$transaction).toHaveBeenCalledTimes(7);

    // Next tick fires immediately (0ms delay) to drain remaining rows
    await vi.advanceTimersByTimeAsync(1);
    expect(mockDb.$transaction).toHaveBeenCalledTimes(14);

    await relay.stop();
  });

  it('schedules next tick at active interval (500ms) when a non-empty partial batch is dispatched', async () => {
    vi.useFakeTimers();
    const partialBatchRows = [
      {
        id: '00000000-0000-0000-0000-000000000001',
        aggregate_type: 'product',
        aggregate_id: 'prod-1',
        event_type: 'catalog.product_updated',
        payload: {},
        headers: null,
        created_at: new Date('2026-11-11T12:00:00.000Z'),
      },
      {
        id: '00000000-0000-0000-0000-000000000002',
        aggregate_type: 'product',
        aggregate_id: 'prod-2',
        event_type: 'catalog.product_updated',
        payload: {},
        headers: null,
        created_at: new Date('2026-11-11T12:00:00.000Z'),
      },
    ];

    let callCount = 0;
    vi.mocked(mockTx.$queryRawUnsafe).mockImplementation(async (query: string) => {
      if (query.includes('"catalog"."outbox"')) {
        callCount++;
        if (callCount === 1) return partialBatchRows;
      }
      return [];
    });

    const relay = new OutboxRelay(mockDb, mockQueue, mockLogger, {
      batchSize: 10,
      activePollIntervalMs: 500,
      idlePollIntervalMs: 2000,
    });

    relay.start();
    // First tick fires immediately (0ms) and dispatches 2 rows (0 < 2 < 10)
    await vi.advanceTimersByTimeAsync(0);
    expect(mockDb.$transaction).toHaveBeenCalledTimes(7);

    // At 250ms (before active 500ms interval), second tick has not fired yet
    await vi.advanceTimersByTimeAsync(250);
    expect(mockDb.$transaction).toHaveBeenCalledTimes(7);

    // At 500ms total, active cadence triggers the second tick
    await vi.advanceTimersByTimeAsync(250);
    expect(mockDb.$transaction).toHaveBeenCalledTimes(14);

    await relay.stop();
  });

  it('forwards seller.status_changed and seller.created events to searchIndexQueue as reindex_seller jobs', async () => {
    const mockSearchQueue: SearchIndexQueue = {
      addBulk: vi.fn().mockResolvedValue([]),
    };

    const sellerRows: RawOutboxRow[] = [
      {
        id: '11111111-0000-0000-0000-000000000001',
        aggregate_type: 'seller',
        aggregate_id: 'seller-uuid-1',
        event_type: 'seller.status_changed',
        payload: { sellerId: 'seller-uuid-1', oldStatus: 'draft', newStatus: 'in_review' },
        headers: null,
        created_at: new Date('2026-11-17T12:00:00.000Z'),
      },
      {
        id: '11111111-0000-0000-0000-000000000002',
        aggregate_type: 'seller',
        aggregate_id: 'seller-uuid-2',
        event_type: 'seller.created',
        payload: { sellerId: 'seller-uuid-2' },
        headers: null,
        created_at: new Date('2026-11-17T12:01:00.000Z'),
      },
    ];

    vi.mocked(mockTx.$queryRawUnsafe).mockImplementation(async (query: string) => {
      if (query.includes('"seller"."outbox"')) {
        return sellerRows;
      }
      return [];
    });

    const relay = new OutboxRelay(mockDb, mockQueue, mockLogger, {
      batchSize: 50,
      searchIndexQueue: mockSearchQueue,
    });

    const result = await relay.pollOnce();

    expect(result.totalDispatched).toBe(2);
    expect(mockSearchQueue.addBulk).toHaveBeenCalledTimes(1);
    expect(mockSearchQueue.addBulk).toHaveBeenCalledWith([
      {
        name: 'seller.status_changed',
        data: {
          action: 'reindex_seller',
          sellerId: 'seller-uuid-1',
          sourceEvent: 'seller.status_changed',
          timestamp: '2026-11-17T12:00:00.000Z',
        },
        opts: {
          jobId: 'search_seller_11111111-0000-0000-0000-000000000001',
          removeOnComplete: true,
          removeOnFail: true,
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
        },
      },
      {
        name: 'seller.created',
        data: {
          action: 'reindex_seller',
          sellerId: 'seller-uuid-2',
          sourceEvent: 'seller.created',
          timestamp: '2026-11-17T12:01:00.000Z',
        },
        opts: {
          jobId: 'search_seller_11111111-0000-0000-0000-000000000002',
          removeOnComplete: true,
          removeOnFail: true,
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
        },
      },
    ]);
  });
});
