import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@shopnetic/db';
import { FakePaymentProvider, type PaymentContext } from '@shopnetic/payments';
import { processCarrierTrackingJob } from './carrier-tracking-processor.js';

describe('processCarrierTrackingJob', () => {
  it('increments tries and records truncated error message before rethrowing on failure', async () => {
    const prisma = new PrismaClient();
    const update = vi.spyOn(prisma.trackingEvent, 'update').mockResolvedValue({
      id: 'evt-1',
      provider: 'fake',
      eventRef: 'ref-1',
      labelId: 'lbl-1',
      trackingNo: 'TRK',
      status: 'TRANSIT',
      substatus: null,
      eventAt: new Date(),
      city: null,
      state: null,
      country: null,
      source: 'webhook',
      receivedAt: new Date(),
      processedAt: null,
      error: 'db connection lost',
      tries: 1,
    });
    const ctx: PaymentContext = {
      prisma,
      provider: new FakePaymentProvider(),
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    };

    await expect(
      processCarrierTrackingJob(
        ctx,
        { trackingEventId: 'evt-1', eventRef: 'ref-1', labelId: 'lbl-1' },
        new Date(),
        async () => {
          throw new Error('db connection lost');
        },
      ),
    ).rejects.toThrow('db connection lost');

    expect(update).toHaveBeenCalledWith({
      where: { id: 'evt-1' },
      data: {
        tries: { increment: 1 },
        error: 'db connection lost',
      },
    });
  });
});
