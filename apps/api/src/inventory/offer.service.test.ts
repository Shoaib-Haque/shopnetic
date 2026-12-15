import { describe, expect, it, vi } from 'vitest';
import { Permission, type Actor } from '@shopnetic/auth';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { BuyboxService } from './buybox.service.js';
import { OfferService } from './offer.service.js';
import { SensitivityClassificationService } from '../catalog/services/sensitivity-classification.service.js';
import type { ShadowDraftService } from '../catalog/services/shadow-draft.service.js';

describe('OfferService (Sensitivity & Shadow Draft)', () => {
  const sellerActor: Actor = {
    plane: 'marketplace',
    accountId: 'seller-acc-1',
    grants: [
      {
        scopeType: 'seller',
        scopeId: 'seller-1',
        role: 'SELLER',
        permissions: [Permission.OFFER_MANAGE],
      },
    ],
  };

  const meta = { correlationId: 'corr-1', ip: '127.0.0.1', userAgent: 'test-agent' };

  const classification = new SensitivityClassificationService();

  const mockExistingOffer = {
    id: 'offer-1',
    sellerId: 'seller-1',
    variantId: 'variant-1',
    priceMinor: 5516n, // $55.16
    currency: 'USD',
    salePriceMinor: null,
    saleStartsAt: null,
    saleEndsAt: null,
    compareAtMinor: null,
    condition: 'new',
    conditionNotes: null,
    handlingDays: 2,
    status: 'active',
    minQty: 1,
    maxQty: null,
    stocks: [],
    createdAt: new Date('2026-11-01T00:00:00Z'),
    updatedAt: new Date('2026-11-01T00:00:00Z'),
    deletedAt: null,
  };

  it('applies routine price change (< 30%) directly to live row without review queue', async () => {
    const upsertShadowDraftMock = vi.fn();
    const shadowDraftService = {
      upsertShadowDraft: upsertShadowDraftMock,
    } as object as ShadowDraftService;

    const txMock = {
      offer: {
        update: vi.fn().mockResolvedValue({
          ...mockExistingOffer,
          priceMinor: 6000n, // ~8.7% change
        }),
        // Price history (plan/49 CM-T3) reads the offer again; tested on a real database.
        findUnique: vi.fn().mockResolvedValue(null),
      },
      $queryRaw: vi.fn().mockResolvedValue([]),
      inventoryOutbox: {
        create: vi.fn().mockResolvedValue({}),
      },
    };

    const prismaMock = {
      offer: {
        findUnique: vi.fn().mockResolvedValue(mockExistingOffer),
      },
      variant: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'variant-1',
          status: 'active',
          deletedAt: null,
          product: { status: 'active', deletedAt: null },
        }),
      },
      seller: {
        findUnique: vi.fn().mockResolvedValue({ id: 'seller-1', name: 'Seller Shop', shop: null }),
      },
      campaignEntry: { findMany: vi.fn().mockResolvedValue([]) },
      buybox: {
        findUnique: vi.fn().mockResolvedValue({ winningOfferId: 'offer-1' }),
      },
      $transaction: vi.fn().mockImplementation(async (cb) => cb(txMock)),
      inventoryOutbox: {
        create: vi.fn().mockResolvedValue({}),
      },
    };

    const auditMock = { record: vi.fn().mockResolvedValue(undefined) };
    const buyboxMock = { recalculate: vi.fn().mockResolvedValue({}) };

    const service = new OfferService(
      prismaMock as object as PrismaService,
      auditMock as object as AuditService,
      buyboxMock as object as BuyboxService,
      shadowDraftService,
      classification,
    );

    const result = await service.update('offer-1', { priceMinor: '6000' }, sellerActor, meta);

    expect(upsertShadowDraftMock).not.toHaveBeenCalled();
    expect(txMock.offer.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'offer-1' },
        data: expect.objectContaining({ priceMinor: 6000n }),
      }),
    );
    expect(result.priceMinor).toBe('6000');
  });

  it('diverts price spike (>= 30%) to shadow draft with ownerType: offer', async () => {
    const upsertShadowDraftMock = vi.fn().mockResolvedValue({
      id: 'draft-offer-spike',
      ownerType: 'offer',
      ownerId: 'offer-1',
      productId: 'product-1',
      status: 'pending_review',
      changedFields: ['priceMinor'],
    });

    const shadowDraftService = {
      upsertShadowDraft: upsertShadowDraftMock,
    } as object as ShadowDraftService;

    const txMock = {
      offer: {
        update: vi.fn(),
      },
    };

    const prismaMock = {
      offer: {
        findUnique: vi.fn().mockResolvedValue(mockExistingOffer),
      },
      variant: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (where.id === 'variant-1') {
            return {
              id: 'variant-1',
              productId: 'product-1',
              status: 'active',
              deletedAt: null,
              product: { status: 'active', deletedAt: null },
            };
          }
          return null;
        }),
      },
      seller: {
        findUnique: vi.fn().mockResolvedValue({ id: 'seller-1', name: 'Seller Shop', shop: null }),
      },
      campaignEntry: { findMany: vi.fn().mockResolvedValue([]) },
      buybox: {
        findUnique: vi.fn().mockResolvedValue({ winningOfferId: 'offer-1' }),
      },
      $transaction: vi.fn().mockImplementation(async (cb) => cb(txMock)),
      inventoryOutbox: {
        create: vi.fn().mockResolvedValue({}),
      },
    };

    const auditMock = { record: vi.fn().mockResolvedValue(undefined) };
    const buyboxMock = { recalculate: vi.fn().mockResolvedValue({}) };

    const service = new OfferService(
      prismaMock as object as PrismaService,
      auditMock as object as AuditService,
      buyboxMock as object as BuyboxService,
      shadowDraftService,
      classification,
    );

    // Spike from $55.16 -> $120.00 (117% increase)
    const result = await service.update('offer-1', { priceMinor: '12000' }, sellerActor, meta);

    expect(upsertShadowDraftMock).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerType: 'offer',
        ownerId: 'offer-1',
        productId: 'product-1',
        proposedChanges: { priceMinor: 12000 },
        changedFields: ['priceMinor'],
      }),
      meta,
    );

    // Live offer was NOT updated to $120.00
    expect(txMock.offer.update).not.toHaveBeenCalled();
    expect(result.priceMinor).toBe('5516');
    expect(result.shadowDraft?.id).toBe('draft-offer-spike');
  });
});
