import { describe, expect, it, vi, beforeEach, type MockInstance } from 'vitest';
import {
  processBulkImportJob,
  type BulkImportDb,
  type BulkImportJobContext,
  type BulkImportTx,
} from './bulk-import-processor.js';
import type { BulkImportStorageDriver } from './bulk-import-storage.js';
import * as recalculateModule from './recalculate-buybox.js';

describe('bulk-import-processor', () => {
  let mockPrisma: BulkImportDb;
  let mockStorage: BulkImportStorageDriver;
  let recalculateSpy: MockInstance;
  let mockTx: BulkImportTx;

  beforeEach(() => {
    recalculateSpy = vi.spyOn(recalculateModule, 'recalculateBuybox').mockResolvedValue(undefined);

    mockStorage = {
      readBuffer: vi.fn(),
      saveFile: vi.fn(),
    };

    mockTx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      offer: {
        findUnique: vi.fn().mockResolvedValue(null),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'off-new-1' }),
        update: vi.fn().mockResolvedValue({}),
        findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'off-new-1', status: 'active' }),
      },
      stock: {
        upsert: vi.fn().mockResolvedValue({}),
        findMany: vi.fn().mockResolvedValue([{ onHand: 15, reserved: 0 }]),
      },
    };

    mockPrisma = {
      importJob: {
        findUnique: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
      },
      warehouse: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 'wh-1', name: 'Main Warehouse', isDefault: true }]),
      },
      variant: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'var-100',
            skuCode: 'SKU-ABC',
            status: 'active',
            product: { id: 'prod-100', status: 'active', deletedAt: null, kind: 'physical' },
          },
        ]),
      },
      seller: { findUnique: vi.fn().mockResolvedValue({ digitalAllowedAt: null }) },
      inventoryOutbox: { create: vi.fn().mockResolvedValue({}) },
      $transaction: vi
        .fn()
        .mockImplementation(async <T>(cb: (tx: BulkImportTx) => Promise<T>): Promise<T> => {
          return cb(mockTx);
        }),
    };
  });

  it('parses CSV, creates/updates offers & stock, and recalculates buybox for affected variants', async () => {
    vi.mocked(mockPrisma.importJob.findUnique).mockResolvedValue({
      id: 'job-1',
      type: 'offers',
      plane: 'marketplace',
      actorId: '22222222-2222-2222-2222-222222222222',
      fileKey: 'imports/seller-apex/sample.csv',
      sellerId: 'seller-apex',
      status: 'pending',
      totalRows: 1,
      processedRows: 0,
      succeededRows: 0,
      failedRows: 0,
      rowErrors: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      completedAt: null,
    });

    const csvContent = [
      'variantSku,priceMinor,currency,condition,warehouseName,initialStock',
      'SKU-ABC,1999,USD,new,Main Warehouse,15',
    ].join('\n');

    vi.mocked(mockStorage.readBuffer).mockResolvedValue(Buffer.from(csvContent, 'utf-8'));

    const mockJob: BulkImportJobContext = {
      data: {
        importJobId: 'job-1',
        type: 'offers',
        plane: 'marketplace',
        actorId: '22222222-2222-2222-2222-222222222222',
        fileKey: 'imports/seller-apex/sample.csv',
        sellerId: 'seller-apex',
      },
      updateProgress: vi.fn().mockResolvedValue(undefined),
    };

    const processor = processBulkImportJob(mockPrisma, mockStorage);
    await processor(mockJob);

    // Verify recalculateBuybox was called for variant var-100
    expect(recalculateSpy).toHaveBeenCalledWith(mockPrisma, 'var-100');

    // One event per offer, after the buy box is known (RV-20)
    const event = vi.mocked(mockPrisma.inventoryOutbox.create);
    expect(event).toHaveBeenCalledTimes(1);
    expect(event.mock.calls[0]?.[0].data).toMatchObject({
      aggregateType: 'offer',
      eventType: 'offer.created',
      payload: { sellerId: 'seller-apex', variantId: 'var-100', priceChanged: true },
    });
    expect(event.mock.invocationCallOrder[0]).toBeGreaterThan(
      recalculateSpy.mock.invocationCallOrder[0] ?? Infinity,
    );

    // Verify job completion update
    expect(mockPrisma.importJob.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'job-1' },
        data: expect.objectContaining({
          status: 'completed',
          succeededRows: 1,
          failedRows: 0,
        }),
      }),
    );
  });

  async function run(lines: string[]) {
    vi.mocked(mockPrisma.importJob.findUnique).mockResolvedValue({
      id: 'job-2',
      type: 'offers',
      plane: 'marketplace',
      actorId: '22222222-2222-2222-2222-222222222222',
      fileKey: 'f.csv',
      sellerId: 'seller-apex',
      status: 'pending',
      totalRows: 1,
      processedRows: 0,
      succeededRows: 0,
      failedRows: 0,
      rowErrors: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      completedAt: null,
    });
    const head = 'variantSku,priceMinor,currency,minQty,maxQty,handlingDays,initialStock';
    vi.mocked(mockStorage.readBuffer).mockResolvedValue(Buffer.from([head, ...lines].join('\n')));
    await processBulkImportJob(
      mockPrisma,
      mockStorage,
    )({
      data: {
        importJobId: 'job-2',
        type: 'offers',
        plane: 'marketplace',
        actorId: '22222222-2222-2222-2222-222222222222',
        fileKey: 'f.csv',
        sellerId: 'seller-apex',
      },
      updateProgress: vi.fn().mockResolvedValue(undefined),
    });
    return vi.mocked(mockPrisma.importJob.update).mock.lastCall?.[0].data;
  }

  const digitalProduct = () =>
    vi.mocked(mockPrisma.variant.findMany).mockResolvedValue([
      Object.assign(Object.create(null), {
        id: 'var-100',
        skuCode: 'SKU-ABC',
        status: 'active',
        product: { id: 'prod-100', status: 'active', deletedAt: null, kind: 'digital_file' },
      }),
    ]);

  it('an offer that takes backorders stays on sale with 0 units, as by hand (RV-20)', async () => {
    vi.mocked(mockTx.stock.findMany).mockResolvedValue([
      Object.assign(Object.create(null), { onHand: 0, reserved: 0, backorder: true }),
    ]);
    vi.mocked(mockTx.offer.findUniqueOrThrow).mockResolvedValue(
      Object.assign(Object.create(null), { id: 'offer-1', status: 'active' }),
    );
    await run(['SKU-ABC,1999,USD,1,,1,0']);
    expect(mockTx.offer.update).not.toHaveBeenCalled();
  });

  it('a price of 0 and wrong limits write nothing (RV-10)', async () => {
    const data = await run(['SKU-ABC,0,USD,1,,1,5', 'SKU-ABC,1999,USD,5,2,1,5']);
    expect(data).toMatchObject({ succeededRows: 0, failedRows: 2 });
    expect(mockTx.offer.create).not.toHaveBeenCalled();
  });

  it('a price at or under the running sale price is refused (RV-10)', async () => {
    vi.mocked(mockTx.offer.findFirst).mockResolvedValue(
      Object.assign(Object.create(null), { id: 'off-1', salePriceMinor: 1500n }),
    );
    expect(await run(['SKU-ABC,1500,USD,1,,1,5'])).toMatchObject({ failedRows: 1 });
    expect(mockTx.offer.update).not.toHaveBeenCalled();
  });

  it('an empty stock cell leaves the stock of a known offer alone; 0 sets it to 0', async () => {
    vi.mocked(mockTx.offer.findFirst).mockResolvedValue(
      Object.assign(Object.create(null), { id: 'off-1', salePriceMinor: null }),
    );
    expect(await run(['SKU-ABC,1999,USD,1,,1,'])).toMatchObject({ succeededRows: 1 });
    expect(mockTx.offer.update).toHaveBeenCalled();
    expect(mockTx.stock.upsert).not.toHaveBeenCalled();
    await run(['SKU-ABC,1999,USD,1,,1,0']);
    expect(mockTx.stock.upsert).toHaveBeenCalledTimes(1);
  });

  it('digital: refused without the switch, else to staff review without stock (RV-9)', async () => {
    digitalProduct();
    expect(await run(['SKU-ABC,1999,USD,1,,3,0'])).toMatchObject({
      failedRows: 1,
      rowErrors: [expect.objectContaining({ error: expect.stringContaining('digital') })],
    });
    expect(mockTx.offer.create).not.toHaveBeenCalled();

    vi.mocked(mockPrisma.seller.findUnique).mockResolvedValue(
      Object.assign(Object.create(null), { digitalAllowedAt: new Date() }),
    );
    expect(await run(['SKU-ABC,1999,USD,1,,3,4'])).toMatchObject({ failedRows: 1 });
    expect(await run(['SKU-ABC,1999,USD,1,,3,0'])).toMatchObject({ succeededRows: 1 });
    expect(mockTx.offer.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        status: 'under_review',
        handlingDays: 0,
        changedMindReturnable: false,
      }),
    });
    expect(mockTx.stock.upsert).not.toHaveBeenCalled();
  });
});
