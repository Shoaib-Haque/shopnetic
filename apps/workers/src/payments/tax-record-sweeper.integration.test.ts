import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { TAX_NOT_RECORDED } from '@shopnetic/payments';
import {
  TAX_RECORD_ATTEMPTS,
  sweepTaxRecords,
  taxRecordJobId,
  type TaxRecordQueue,
} from './tax-record-sweeper.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

describe.skipIf(!runDb)('Tax record sweep (plan/33 TX-T15, integration)', () => {
  const prisma = getPrismaClient();
  const logger = { info: vi.fn(), warn: vi.fn() };

  async function capturedParcel(capturedAt: Date): Promise<string> {
    const order = await prisma.order.create({
      data: {
        orderNumber: `IT-${randomUUID().slice(0, 18)}`,
        accountId: randomUUID(),
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: 'card',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 83n,
        grandTotalMinor: 1083n,
        shippingAddress: {},
        subOrders: {
          create: {
            sellerId: randomUUID(),
            sellerNameSnapshot: 'itest',
            status: 'picked_up',
            itemsSubtotalMinor: 1000n,
            shippingMinor: 0n,
            taxMinor: 83n,
            totalMinor: 1083n,
            taxCalculationRef: `taxcalc_it_${randomUUID()}`,
          },
        },
      },
      include: { subOrders: true },
    });
    const sub = order.subOrders[0]?.id ?? '';
    const auth = await prisma.paymentAuthorization.create({
      data: {
        subOrderId: sub,
        provider: 'fake',
        providerRef: `auth_${randomUUID()}`,
        amountMinor: 1083n,
        status: 'captured',
      },
    });
    await prisma.paymentCapture.create({
      data: {
        subOrderId: sub,
        authorizationId: auth.id,
        amountMinor: 1083n,
        idempotencyKey: `capture:${sub}:1`,
        status: 'succeeded',
        succeededAt: capturedAt,
      },
    });
    return sub;
  }

  function fakeQueue(
    existing: Map<string, { failed: boolean; finishedOn: number; removed?: boolean }> = new Map(),
  ) {
    const added: { data: { subOrderId: string }; opts: Parameters<TaxRecordQueue['add']>[2] }[] =
      [];
    const queue: TaxRecordQueue = {
      getJob: async (id) => {
        const j = existing.get(id);
        if (!j || j.removed) return undefined;
        return {
          finishedOn: j.finishedOn,
          isFailed: async () => j.failed,
          remove: async () => {
            j.removed = true;
          },
        };
      },
      add: async (_name, data, opts) => {
        added.push({ data, opts });
        return undefined;
      },
    };
    return { queue, added, existing };
  }

  it('a job that failed all tries over 1 h ago is removed, so the parcel is queued fresh', async () => {
    const now = new Date();
    const stuck = await capturedParcel(new Date(now.getTime() - 3 * 60 * 60_000));
    const recent = await capturedParcel(new Date(now.getTime() - 3 * 60 * 60_000));
    const existing = new Map<string, { failed: boolean; finishedOn: number; removed?: boolean }>([
      [taxRecordJobId(stuck), { failed: true, finishedOn: now.getTime() - 61 * 60_000 }],
      [taxRecordJobId(recent), { failed: true, finishedOn: now.getTime() - 10 * 60_000 }],
    ]);
    const { queue, added } = fakeQueue(existing);
    await sweepTaxRecords({ prisma, queue, logger, now });
    expect(existing.get(taxRecordJobId(stuck))?.removed).toBe(true);
    expect(existing.get(taxRecordJobId(recent))?.removed).toBeUndefined();
    expect(added.some((a) => a.data.subOrderId === stuck)).toBe(true);
  });

  it('queues each due parcel once per id; after 1 h it raises one issue', async () => {
    const now = new Date();
    const fresh = await capturedParcel(new Date(now.getTime() - 5 * 60_000));
    const old = await capturedParcel(new Date(now.getTime() - 2 * 60 * 60_000));
    const { queue, added } = fakeQueue();

    await sweepTaxRecords({ prisma, queue, logger, now });
    const forFresh = added.find((a) => a.data.subOrderId === fresh);
    expect(forFresh?.opts).toEqual({
      jobId: taxRecordJobId(fresh),
      attempts: TAX_RECORD_ATTEMPTS,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: true,
      removeOnFail: { age: 3600 },
    });
    expect(taxRecordJobId(fresh)).not.toContain(':');
    expect(added.some((a) => a.data.subOrderId === old)).toBe(true);

    expect(await prisma.reconciliationIssue.count({ where: { ourRef: fresh } })).toBe(0);
    const issues = await prisma.reconciliationIssue.findMany({ where: { ourRef: old } });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      kind: 'tax_not_recorded',
      expectedMinor: 83n,
      providerRef: null,
    });
    expect(issues[0]?.note).toMatch(new RegExp(`^${TAX_NOT_RECORDED}`));

    // The next sweep queues it again (same job id) but does not open a second issue, also not
    // after admin resolved it; the retries go on.
    await sweepTaxRecords({ prisma, queue, logger, now });
    expect(await prisma.reconciliationIssue.count({ where: { ourRef: old } })).toBe(1);
    await prisma.reconciliationIssue.update({
      where: { id: issues[0]!.id },
      data: { resolvedAt: new Date(), note: 'Looked at it' },
    });
    const afterResolve = fakeQueue();
    await sweepTaxRecords({ prisma, queue: afterResolve.queue, logger, now });
    expect(afterResolve.added.some((a) => a.data.subOrderId === old)).toBe(true);
    expect(await prisma.reconciliationIssue.count({ where: { ourRef: old } })).toBe(1);

    // Recorded → no longer queued.
    await prisma.taxTransaction.create({
      data: {
        subOrderId: old,
        kind: 'sale',
        stripeRef: `tax_it_${randomUUID()}`,
        reference: old,
        amountTaxMinor: 83n,
      },
    });
    const again = fakeQueue();
    await sweepTaxRecords({ prisma, queue: again.queue, logger, now });
    expect(again.added.some((a) => a.data.subOrderId === old)).toBe(false);
    expect(again.added.some((a) => a.data.subOrderId === fresh)).toBe(true);
  });
});
