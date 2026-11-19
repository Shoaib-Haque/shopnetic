import { describe, expect, it, vi } from 'vitest';
import { ShippingPolicyService, type ShippingPolicyDbClient } from './shipping-policy.service.js';

describe('ShippingPolicyService', () => {
  it('falls back to default 599 when no shipping policy row exists', async () => {
    const mockPrisma: ShippingPolicyDbClient = {
      shippingPolicy: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    };

    const service = new ShippingPolicyService(mockPrisma);
    const quote = await service.calculateShipping('unknown-seller', 1500n);

    expect(quote.flatRateMinor).toBe(599n);
    expect(quote.shippingMinor).toBe(599n);
    expect(quote.freeOverMinor).toBeNull();
  });

  it('applies free shipping when items subtotal exceeds freeOverMinor', async () => {
    const mockPrisma: ShippingPolicyDbClient = {
      shippingPolicy: {
        findUnique: vi.fn().mockResolvedValue({
          sellerId: 'shopnetic-retail',
          flatRateMinor: 499n,
          freeOverMinor: 3500n,
          currency: 'USD',
        }),
      },
    };

    const service = new ShippingPolicyService(mockPrisma);

    const quoteBelow = await service.calculateShipping('shopnetic-retail', 3499n);
    expect(quoteBelow.shippingMinor).toBe(499n);
    expect(quoteBelow.freeOverMinor).toBe(3500n);

    const quoteAbove = await service.calculateShipping('shopnetic-retail', 3500n);
    expect(quoteAbove.shippingMinor).toBe(0n);
  });
});
