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

  beforeEach(() => {
    recalculateSpy = vi.spyOn(recalculateModule, 'recalculateBuybox').mockResolvedValue(undefined);

    mockStorage = {
      readBuffer: vi.fn(),
      saveFile: vi.fn(),
    };

    const mockTx: BulkImportTx = {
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
            product: { id: 'prod-100', status: 'active', deletedAt: null },
          },
        ]),
      },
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
});
