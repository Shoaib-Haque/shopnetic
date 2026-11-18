import { describe, expect, it, vi } from 'vitest';
import { sweepAbandonedGuestCarts, type CartPurgePrismaClient } from './cart-purge-sweeper.js';

describe('sweepAbandonedGuestCarts', () => {
  it('purges only abandoned guest carts and saved items older than cutoff', async () => {
    const mockCartDeleteMany = vi.fn().mockResolvedValue({ count: 5 });
    const mockSavedDeleteMany = vi.fn().mockResolvedValue({ count: 2 });

    const mockPrisma: CartPurgePrismaClient = {
      cart: { deleteMany: mockCartDeleteMany },
      savedItem: { deleteMany: mockSavedDeleteMany },
    };

    const fixedNow = new Date('2026-11-18T12:00:00Z');
    const result = await sweepAbandonedGuestCarts({
      prisma: mockPrisma,
      retentionDays: 30,
      now: fixedNow,
    });

    expect(result.deletedCarts).toBe(5);
    expect(result.deletedSavedItems).toBe(2);

    const expectedCutoff = new Date(fixedNow.getTime() - 30 * 24 * 60 * 60 * 1000);
    expect(result.cutoff).toEqual(expectedCutoff);

    expect(mockCartDeleteMany).toHaveBeenCalledWith({
      where: {
        accountId: null,
        anonTokenHash: { not: null },
        status: 'active',
        updatedAt: { lt: expectedCutoff },
      },
    });

    expect(mockSavedDeleteMany).toHaveBeenCalledWith({
      where: {
        accountId: null,
        anonTokenHash: { not: null },
        updatedAt: { lt: expectedCutoff },
      },
    });
  });
});
