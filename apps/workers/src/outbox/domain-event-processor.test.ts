import fs from 'node:fs';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Job } from 'bullmq';
import type { DomainEventJob } from '@shopnetic/events';
import type { DomainEventDbClient, DomainEventLogger } from './domain-event-processor.js';
import { processDomainEventJob } from './domain-event-processor.js';

function fakeJob(data: DomainEventJob): Job<DomainEventJob> {
  return { id: `job-${data.id}`, data } as Job<DomainEventJob>;
}

describe('domain-event-processor', () => {
  let mockLogger: DomainEventLogger;
  let mockPrisma: DomainEventDbClient;

  beforeEach(() => {
    mockLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    };

    mockPrisma = {};
  });

  describe('Invariant: Strict No-Mail Policy', () => {
    it('does not import or contain any nodemailer, MailService, or QueueName.MAIL references', async () => {
      // Statically assert source file does not import nodemailer, MailService, or QueueName.MAIL
      const sourceFile = new URL('./domain-event-processor.ts', import.meta.url);
      const sourceCode = fs.readFileSync(sourceFile, 'utf-8');

      expect(sourceCode).not.toMatch(/from\s+['"][^'"]*mail[^'"]*['"]/i);
      expect(sourceCode).not.toMatch(/nodemailer/i);
      expect(sourceCode).not.toMatch(/QueueName\.MAIL/);
      expect(sourceCode).not.toMatch(/MailService/);
      expect(sourceCode).not.toMatch(/MailQueueService/);

      // Dynamically verify processor execution performs strictly telemetry/audit and no mail side-effects
      const processor = processDomainEventJob(mockPrisma, mockLogger);

      const job = fakeJob({
        id: 'evt-1',
        sourceSchema: 'catalog',
        aggregateType: 'product_shadow_draft',
        aggregateId: 'draft-1',
        eventType: 'catalog.draft_approved',
        payload: {
          draftId: 'draft-1',
          productId: 'prod-1',
          proposedBy: 'seller-123',
          approvedBy: 'admin-456',
        },
        createdAt: '2026-11-11T12:00:00.000Z',
      });

      const result = await processor(job);

      expect(result.handled).toBe(true);
      expect(result.action).toBe('draft_approved_telemetry_recorded');
      // Verify info log was recorded for observability
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          draftId: 'draft-1',
          proposedBy: 'seller-123',
          approvedBy: 'admin-456',
        }),
        expect.stringContaining('Draft approved domain event consumed'),
      );
    });
  });

  describe('Zod boundary schema validation', () => {
    it('logs a warning when domain event payload fails schema validation and falls back to empty payload safely', async () => {
      const processor = processDomainEventJob(mockPrisma, mockLogger);

      const job = fakeJob({
        id: 'evt-malformed-1',
        sourceSchema: 'catalog',
        aggregateType: 'product_shadow_draft',
        aggregateId: 'draft-1',
        eventType: 'catalog.draft_approved',
        payload: {
          draftId: 12345, // invalid type: number instead of string
          version: 'invalid-string-version', // invalid type: string instead of number
        },
        createdAt: '2026-11-11T12:00:00.000Z',
      });

      const result = await processor(job);

      expect(result.handled).toBe(true);
      expect(result.action).toBe('draft_approved_telemetry_recorded');
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          eventId: 'evt-malformed-1',
          eventType: 'catalog.draft_approved',
          issues: expect.any(Array),
        }),
        'Domain event payload validation failed; falling back to empty payload',
      );
    });
  });

  describe('catalog.draft_* handlers', () => {
    it('handles catalog.draft_rejected with rejection reason telemetry', async () => {
      const processor = processDomainEventJob(mockPrisma, mockLogger);

      const job = fakeJob({
        id: 'evt-2',
        sourceSchema: 'catalog',
        aggregateType: 'product_shadow_draft',
        aggregateId: 'draft-2',
        eventType: 'catalog.draft_rejected',
        payload: {
          draftId: 'draft-2',
          productId: 'prod-2',
          proposedBy: 'seller-1',
          rejectedBy: 'admin-1',
          rejectionReason: 'Does not meet guidelines',
        },
        createdAt: '2026-11-11T12:00:00.000Z',
      });

      const result = await processor(job);

      expect(result.handled).toBe(true);
      expect(result.action).toBe('draft_rejected_telemetry_recorded');
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          draftId: 'draft-2',
          hasRejectionReason: true,
        }),
        expect.stringContaining('Draft rejected domain event consumed'),
      );
    });

    it('handles catalog.draft_partially_approved with counts telemetry', async () => {
      const processor = processDomainEventJob(mockPrisma, mockLogger);

      const job = fakeJob({
        id: 'evt-3',
        sourceSchema: 'catalog',
        aggregateType: 'product_shadow_draft',
        aggregateId: 'draft-3',
        eventType: 'catalog.draft_partially_approved',
        payload: {
          draftId: 'draft-3',
          productId: 'prod-3',
          approvedFields: ['titleI18n'],
          rejectedFields: ['slug'],
          remainingFields: [],
          reviewedBy: 'admin-2',
        },
        createdAt: '2026-11-11T12:00:00.000Z',
      });

      const result = await processor(job);

      expect(result.handled).toBe(true);
      expect(result.action).toBe('draft_partially_approved_telemetry_recorded');
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          approvedCount: 1,
          rejectedCount: 1,
          remainingCount: 0,
        }),
        expect.stringContaining('Draft partially approved domain event consumed'),
      );
    });

    it('handles catalog.draft_cancelled telemetry', async () => {
      const processor = processDomainEventJob(mockPrisma, mockLogger);

      const job = fakeJob({
        id: 'evt-4',
        sourceSchema: 'catalog',
        aggregateType: 'product_shadow_draft',
        aggregateId: 'draft-4',
        eventType: 'catalog.draft_cancelled',
        payload: {
          draftId: 'draft-4',
          productId: 'prod-4',
          reason: 'Product deleted by admin',
        },
        createdAt: '2026-11-11T12:00:00.000Z',
      });

      const result = await processor(job);

      expect(result.handled).toBe(true);
      expect(result.action).toBe('draft_cancelled_telemetry_recorded');
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          draftId: 'draft-4',
          productId: 'prod-4',
          reason: 'Product deleted by admin',
        }),
        expect.stringContaining('Draft cancelled domain event consumed'),
      );
    });
  });

  describe('fallback default handler for other domain events', () => {
    it('records default telemetry for unhandled domain events (e.g. identity.account_registered)', async () => {
      const processor = processDomainEventJob(mockPrisma, mockLogger);

      const job = fakeJob({
        id: 'evt-5',
        sourceSchema: 'identity',
        aggregateType: 'account',
        aggregateId: 'acc-1',
        eventType: 'identity.account_registered',
        payload: {
          email: 'buyer@example.com',
          plane: 'marketplace',
        },
        createdAt: '2026-11-11T12:00:00.000Z',
      });

      const result = await processor(job);

      expect(result.handled).toBe(true);
      expect(result.action).toBe('default_telemetry_recorded');
      expect(mockLogger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          eventId: 'evt-5',
          sourceSchema: 'identity',
          eventType: 'identity.account_registered',
        }),
        expect.stringContaining('Domain event consumed (default telemetry sink)'),
      );
    });
  });

  describe('order confirmation', () => {
    const payload = {
      orderId: 'o',
      orderNumber: 'SN-1',
      accountId: 'a',
      email: 'b@x.test',
      itemsSubtotalMinor: 3998,
      shippingTotalMinor: 998,
      taxTotalMinor: 412,
      grandTotalMinor: 5408,
      shippingAddress: {
        fullName: 'B',
        line1: '1 St',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
        country: 'US',
      },
      lines: [],
    };
    const text = async (extra: object): Promise<string> => {
      const add = vi.fn();
      await processDomainEventJob(mockPrisma, mockLogger, { add } as never)(
        fakeJob({
          id: 'evt-1',
          sourceSchema: 'orders',
          aggregateType: 'order',
          aggregateId: 'o',
          eventType: 'order.placed',
          payload: { ...payload, ...extra },
          createdAt: '2026-11-25T12:00:00.000Z',
        }),
      );
      const call: unknown = add.mock.calls[0]?.[1];
      return JSON.stringify(call);
    };

    it('cash on delivery: the amount of each parcel', async () => {
      const mail = await text({
        paymentMethodType: 'cod',
        parcels: [
          { sellerName: 'Retail', totalMinor: 2704 },
          { sellerName: 'Apex', totalMinor: 2704 },
        ],
      });
      expect(mail).toContain('Cash on delivery');
      expect(mail).toContain('- Retail: $27.04');
      expect(mail).toContain('- Apex: $27.04');
    });

    it('card, and events from before: no word about cash', async () => {
      expect(await text({})).toContain('Order Total: $54.08');
      expect(await text({})).not.toContain('Cash');
    });

    it('wallet (plan/47 RT4): the wallet part and what the card or cash covers', async () => {
      const split = await text({ walletPaidMinor: 1000 });
      expect(split).toContain('Paid with Shopnetic wallet: -$10.00');
      expect(split).toContain('Paid by card: $44.08');
      const all = await text({ walletPaidMinor: 5408 });
      expect(all).toContain('Paid with Shopnetic wallet: -$54.08');
      expect(all).not.toContain('Paid by card');
      const cod = await text({
        paymentMethodType: 'cod',
        walletPaidMinor: 704,
        parcels: [
          { sellerName: 'Retail', totalMinor: 2704, walletPaidMinor: 704 },
          { sellerName: 'Apex', totalMinor: 2704 },
        ],
      });
      expect(cod).toContain('To pay in cash: $47.04');
      expect(cod).toContain('- Retail: $20.00');
      expect(cod).toContain('- Apex: $27.04');
    });

    it('M2: buyer confirmation email shows spend tiers and code-only Discounts without double counting', async () => {
      const mail = await text({
        itemsSubtotalMinor: 13192,
        discountTotalMinor: 3039,
        shippingTotalMinor: 499,
        shippingDiscountTotalMinor: 499,
        taxTotalMinor: 837,
        grandTotalMinor: 10990,
        spendTiers: [
          { name: 'Apex bundle', ownerType: 'seller', discountMinor: 600 },
          { name: 'Spend more, save more', ownerType: 'platform', discountMinor: 1500 },
        ],
      });
      expect(mail).toContain('Items Subtotal: $131.92');
      expect(mail).toContain('Apex bundle: -$6.00');
      expect(mail).toContain('Spend more, save more: -$15.00');
      expect(mail).toContain('Discounts: -$9.39');
      expect(mail).not.toContain('Discounts: -$30.39');
      expect(mail).toContain('Order Total: $109.90');
    });

    it('C4: deal rows sit above tier rows and Discounts stays code only', async () => {
      // Items $131.92; deal $12.99 + tier $15.00 + code $9.39 = $37.38 off.
      const mail = await text({
        itemsSubtotalMinor: 13192,
        discountTotalMinor: 3738,
        shippingTotalMinor: 499,
        shippingDiscountTotalMinor: 499,
        taxTotalMinor: 837,
        grandTotalMinor: 10291,
        spendTiers: [{ name: 'Spend more, save more', ownerType: 'platform', discountMinor: 1500 }],
        deals: [
          {
            name: 'Apex 3 for 2',
            ownerType: 'seller',
            buyQty: 2,
            getQty: 1,
            rewardKind: 'free',
            percentBps: null,
            amountMinor: null,
            sets: 1,
            discountMinor: 1299,
          },
        ],
      });
      expect(mail).toContain('Apex 3 for 2 (Buy 2, get 1 free): -$12.99');
      expect(mail).toContain('Discounts: -$9.39');
      expect(mail.indexOf('Apex 3 for 2')).toBeLessThan(mail.indexOf('Spend more, save more'));
      expect(mail).toContain('Order Total: $102.91');
    });
  });
});
