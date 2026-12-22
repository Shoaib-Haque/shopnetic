import { describe, expect, it, vi } from 'vitest';
import { Permission, type Actor } from '@shopnetic/auth';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { BuyboxService } from './buybox.service.js';
import { StockService } from './stock.service.js';
import { SensitivityClassificationService } from '../catalog/services/sensitivity-classification.service.js';
import type { ShadowDraftService } from '../catalog/services/shadow-draft.service.js';

describe('StockService (Sensitivity & Shadow Draft)', () => {
  const sellerActor: Actor = {
    plane: 'marketplace',
    accountId: 'seller-acc-1',
    grants: [
      {
        scopeType: 'seller',
        scopeId: 'seller-1',
        role: 'SELLER',
        permissions: [Permission.INVENTORY_MANAGE],
      },
    ],
  };

  const meta = { correlationId: 'corr-1', ip: '127.0.0.1', userAgent: 'test-agent' };

  const mockOffer = {
    id: 'offer-1',
    sellerId: 'seller-1',
    variantId: 'variant-1',
    deletedAt: null,
  };

  const mockVariant = {
    id: 'variant-1',
    productId: 'prod-1',
    deletedAt: null,
    product: {
      id: 'prod-1',
      status: 'active',
      kind: 'physical',
      deletedAt: null,
    },
  };

  const mockWarehouse = {
    id: 'wh-1',
    sellerId: 'seller-1',
    name: 'Main Warehouse',
    deletedAt: null,
  };

  const mockExistingStock = {
    id: 'stock-1',
    offerId: 'offer-1',
    warehouseId: 'wh-1',
    onHand: 10,
    reserved: 2,
    safetyStock: 1,
    backorder: false,
    restockEta: null,
    updatedAt: new Date('2026-11-01T00:00:00Z'),
  };

  it('applies routine stock update directly to live row without review queue', async () => {
    const classification = new SensitivityClassificationService();
    const upsertShadowDraftMock = vi.fn();
    const shadowDraftService = {
      upsertShadowDraft: upsertShadowDraftMock,
    } as object as ShadowDraftService;

    const txMock = {
      stock: {
        findUnique: vi.fn().mockResolvedValue(mockExistingStock),
        findMany: vi.fn().mockResolvedValue([{ ...mockExistingStock, onHand: 25 }]),
        upsert: vi.fn().mockResolvedValue({
          ...mockExistingStock,
          onHand: 25,
        }),
      },
      offer: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'offer-1',
          status: 'active',
          variantId: 'variant-1',
          sellerId: 'seller-1',
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      inventoryOutbox: {
        create: vi.fn().mockResolvedValue({}),
      },
    };

    const prismaMock = {
      offer: { findUnique: vi.fn().mockResolvedValue(mockOffer) },
      variant: { findUnique: vi.fn().mockResolvedValue(mockVariant) },
      warehouse: { findUnique: vi.fn().mockResolvedValue(mockWarehouse) },
      stock: { findUnique: vi.fn().mockResolvedValue(mockExistingStock) },
      $transaction: vi.fn().mockImplementation((cb) => cb(txMock)),
    };

    const auditMock = { record: vi.fn().mockResolvedValue(undefined) };
    const buyboxMock = {
      recalculate: vi.fn().mockResolvedValue({ winningOfferId: null }),
    };

    const service = new StockService(
      prismaMock as object as PrismaService,
      auditMock as object as AuditService,
      buyboxMock as object as BuyboxService,
      classification,
      shadowDraftService,
    );

    const result = await service.update('offer-1', 'wh-1', { onHand: 25 }, sellerActor, meta);

    expect(result.onHand).toBe(25);
    expect(result.shadowDraft).toBeNull();
    expect(upsertShadowDraftMock).not.toHaveBeenCalled();
    expect(txMock.stock.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ onHand: 25 }),
      }),
    );
  });

  it('diverts Tier-3 changes to shadow draft if sensitivity classification requires review', async () => {
    const mockClassificationService = {
      classifyStockUpdate: vi.fn().mockReturnValue({
        requiresReview: true,
        tier3Fields: ['safetyStock'],
        changes: [{ field: 'safetyStock', tier: 3, proposedValue: 999 }],
      }),
    };

    const upsertShadowDraftMock = vi.fn().mockResolvedValue({
      id: 'draft-stock-1',
      ownerType: 'stock',
      ownerId: 'stock-1',
      productId: 'prod-1',
      status: 'pending_review',
      snapshot: { safetyStock: 999 },
      changedFields: ['safetyStock'],
      proposedBy: 'seller-acc-1',
      proposedByType: 'seller',
      rejectionReason: null,
      lastReviewNote: null,
      reviewedBy: null,
      reviewedAt: null,
      appliedAt: null,
      createdAt: '2026-11-10T12:00:00Z',
      updatedAt: '2026-11-10T12:00:00Z',
    });

    const shadowDraftService = {
      upsertShadowDraft: upsertShadowDraftMock,
    } as object as ShadowDraftService;

    const txMock = {
      stock: {
        findUnique: vi.fn().mockResolvedValue(mockExistingStock),
        findMany: vi.fn().mockResolvedValue([{ ...mockExistingStock, onHand: 15 }]),
        upsert: vi.fn().mockResolvedValue({
          ...mockExistingStock,
          onHand: 15,
        }),
      },
      offer: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'offer-1',
          status: 'active',
          variantId: 'variant-1',
          sellerId: 'seller-1',
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      inventoryOutbox: {
        create: vi.fn().mockResolvedValue({}),
      },
    };

    const prismaMock = {
      offer: { findUnique: vi.fn().mockResolvedValue(mockOffer) },
      variant: { findUnique: vi.fn().mockResolvedValue(mockVariant) },
      warehouse: { findUnique: vi.fn().mockResolvedValue(mockWarehouse) },
      stock: { findUnique: vi.fn().mockResolvedValue(mockExistingStock) },
      $transaction: vi.fn().mockImplementation((cb) => cb(txMock)),
    };

    const auditMock = { record: vi.fn().mockResolvedValue(undefined) };
    const buyboxMock = {
      recalculate: vi.fn().mockResolvedValue({ winningOfferId: null }),
    };

    const service = new StockService(
      prismaMock as object as PrismaService,
      auditMock as object as AuditService,
      buyboxMock as object as BuyboxService,
      mockClassificationService as object as SensitivityClassificationService,
      shadowDraftService,
    );

    const result = await service.update(
      'offer-1',
      'wh-1',
      { onHand: 15, safetyStock: 999 },
      sellerActor,
      meta,
    );

    expect(upsertShadowDraftMock).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerType: 'stock',
        ownerId: 'stock-1',
        productId: 'prod-1',
        proposedChanges: { safetyStock: 999 },
        changedFields: ['safetyStock'],
      }),
      meta,
    );
    expect(result.shadowDraft).not.toBeNull();
    expect(result.shadowDraft?.id).toBe('draft-stock-1');
  });
  it('refuses stock on a digital product (plan/51 DG-T8)', async () => {
    const prismaMock = {
      offer: { findUnique: vi.fn().mockResolvedValue(mockOffer) },
      variant: {
        findUnique: vi.fn().mockResolvedValue({
          ...mockVariant,
          product: { ...mockVariant.product, kind: 'digital_key' },
        }),
      },
      warehouse: { findUnique: vi.fn().mockResolvedValue(mockWarehouse) },
      stock: { findUnique: vi.fn().mockResolvedValue(mockExistingStock) },
      $transaction: vi.fn(),
    };
    const service = new StockService(
      prismaMock as object as PrismaService,
      { record: vi.fn() } as object as AuditService,
      { recalculate: vi.fn() } as object as BuyboxService,
    );
    await expect(
      service.update('offer-1', 'wh-1', { onHand: 5 }, sellerActor, meta),
    ).rejects.toMatchObject({ code: 'DIGITAL_NO_STOCK' });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  describe('restock ETA in the past', () => {
    function serviceWith(restockEta: Date | null) {
      const stock = { ...mockExistingStock, restockEta };
      const txMock = {
        stock: {
          findUnique: vi.fn().mockResolvedValue(stock),
          findMany: vi.fn().mockResolvedValue([{ ...stock, onHand: 25 }]),
          upsert: vi.fn().mockResolvedValue({ ...stock, onHand: 25 }),
        },
        offer: {
          findUniqueOrThrow: vi.fn().mockResolvedValue({
            id: 'offer-1',
            status: 'active',
            variantId: 'variant-1',
            sellerId: 'seller-1',
          }),
          update: vi.fn().mockResolvedValue({}),
        },
        inventoryOutbox: { create: vi.fn().mockResolvedValue({}) },
      };
      const prismaMock = {
        offer: { findUnique: vi.fn().mockResolvedValue(mockOffer) },
        variant: { findUnique: vi.fn().mockResolvedValue(mockVariant) },
        warehouse: { findUnique: vi.fn().mockResolvedValue(mockWarehouse) },
        stock: { findUnique: vi.fn().mockResolvedValue(stock) },
        $transaction: vi.fn().mockImplementation((cb) => cb(txMock)),
      };
      return new StockService(
        prismaMock as object as PrismaService,
        { record: vi.fn().mockResolvedValue(undefined) } as object as AuditService,
        {
          recalculate: vi.fn().mockResolvedValue({ winningOfferId: null }),
        } as object as BuyboxService,
      );
    }

    it('a saved date that has since passed can be sent back unchanged', async () => {
      const service = serviceWith(new Date('2020-01-15T00:00:00.000Z'));
      const result = await service.update(
        'offer-1',
        'wh-1',
        { onHand: 25, restockEta: '2020-01-15T00:00:00.000Z' },
        sellerActor,
        meta,
      );
      expect(result.onHand).toBe(25);
    });

    it('a new date in the past is refused', async () => {
      const service = serviceWith(new Date('2020-01-15T00:00:00.000Z'));
      await expect(
        service.update(
          'offer-1',
          'wh-1',
          { onHand: 25, restockEta: '2020-01-16T00:00:00.000Z' },
          sellerActor,
          meta,
        ),
      ).rejects.toMatchObject({ code: 'RESTOCK_ETA_PAST' });
    });
  });
});
