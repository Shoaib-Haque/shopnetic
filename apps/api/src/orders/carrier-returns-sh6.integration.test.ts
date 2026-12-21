import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DomainEvent } from '@shopnetic/events';
import {
  ensureReturnLabel,
  FakeCarrierProvider,
  findReturnsWantingLabel,
  lookUpBuyingLabel,
  processTrackingEvent,
  recordTrackingEvents,
  requestLabel,
  returnWayOf,
  type LabelContext,
} from '@shopnetic/payments';
import { LabelOperationsService } from '../payment/label-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { createBoxesKit, type BoxesKit } from './boxes-test-kit.js';
import type { ReturnsService } from './returns.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
const SIZE = { weightG: 900, lengthMm: 300, widthMm: 200, heightMm: 100 };
const SENDER = { email: 'labels@shopnetic.test', phone: '+15550100100' };
const meta = {};

describe.skipIf(!hasDb)('Carrier return labels, plan/50 SH6a steps 4-5 (integration)', () => {
  let kit: BoxesKit;
  let ctx: LabelContext;
  let returns: ReturnsService;
  let sellerActor: { type: 'seller'; accountId: string };

  beforeAll(async () => {
    kit = await createBoxesKit('itest-sh6');
    ctx = {
      prisma: kit.prisma,
      provider: kit.provider,
      logger: quiet,
      carrier: new FakeCarrierProvider(),
      sender: SENDER,
      files: { put: async () => undefined, remove: async () => undefined },
    };
    const labels = new LabelOperationsService(
      kit.prisma as PrismaService,
      {
        saveFile: async () => {},
        deleteFile: async () => true,
        createViewUrl: async () => 'https://example.test/label.pdf',
      },
      kit.provider,
      { provider: 'fake', sender: SENDER },
    );
    returns = kit.returnsWithCarrier(labels);
    sellerActor = { type: 'seller', accountId: kit.seller.accountId };
    await kit.prisma.warehouse.updateMany({
      where: { id: { in: [kit.dallas, kit.reno] } },
      data: {
        address: {
          line1: '1 Main',
          city: 'Dallas',
          state: 'TX',
          postalCode: '75001',
          country: 'US',
        },
      },
    });
  });

  afterAll(() => kit.close());

  async function scan(trackingNo: string, status: 'TRANSIT' | 'DELIVERED', at: Date) {
    const [rec] = await recordTrackingEvents(kit.prisma, {
      provider: 'fake',
      source: 'webhook',
      events: [
        {
          eventRef: `evt_${randomUUID().slice(0, 12)}`,
          trackingNo,
          status,
          substatus: null,
          eventAt: at.toISOString(),
          place: { city: 'Austin', state: 'TX', country: 'US' },
          isTest: true,
        },
      ],
    });
    await processTrackingEvent(ctx, rec!.id);
  }

  /** A carrier order whose box was delivered by the carrier; `scenario` goes on the buyer's line 2. */
  async function deliveredByCarrier(scenario = 'ok') {
    const o = await kit.place(
      [{ item: await kit.offer('Tee', { dallas: 5 }), qty: 1 }],
      'card',
      'pm_card_visa',
    );
    await kit.prisma.subOrder.update({ where: { id: o.partId }, data: { way: 'carrier' } });
    await kit.prisma.parcel.updateMany({
      where: { subOrderId: o.partId },
      data: { way: 'carrier' },
    });
    const box = await kit.prisma.parcel.findFirstOrThrow({ where: { subOrderId: o.partId } });
    const out = await requestLabel(ctx, { parcelId: box.id, size: SIZE, actor: sellerActor });
    expect(out.status).toBe('bought');
    const label = await kit.prisma.shippingLabel.findUniqueOrThrow({ where: { id: out.labelId } });
    await scan(label.trackingNo!, 'TRANSIT', new Date(Date.now() - 2 * 3_600_000));
    await scan(label.trackingNo!, 'DELIVERED', new Date(Date.now() - 3_600_000));
    expect((await kit.prisma.parcel.findUniqueOrThrow({ where: { id: box.id } })).status).toBe(
      'delivered',
    );
    await setScenario(o.order.id, scenario);
    const line = await kit.prisma.orderLine.findFirstOrThrow({ where: { subOrderId: o.partId } });
    return { ...o, boxId: box.id, lineId: line.id };
  }

  async function setScenario(orderId: string, scenario: string) {
    const order = await kit.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const shippingAddress =
      typeof order.shippingAddress === 'object' && order.shippingAddress !== null
        ? { ...order.shippingAddress, line2: scenario === 'ok' ? null : `fake:${scenario}` }
        : {};
    await kit.prisma.order.update({ where: { id: orderId }, data: { shippingAddress } });
  }

  const ask = (o: Awaited<ReturnType<typeof deliveredByCarrier>>) =>
    returns.createBuyerReturn(o.buyerId, o.order.orderNumber, o.partId, {
      subOrderId: o.partId,
      resolution: 'refund',
      lines: [{ orderLineId: o.lineId, qty: 1, reason: 'no_longer_needed', photos: [] }],
    });

  it('a return of a carrier box gets a pay-on-use return label at once and no driver task', async () => {
    const o = await deliveredByCarrier();
    const created = await ask(o);
    expect(created.returnCode).toBeNull();
    const ret = await kit.prisma.returnRequest.findUniqueOrThrow({ where: { id: created.id } });
    expect(ret.way).toBe('carrier');
    expect(ret.status).toBe('approved');
    expect(ret.returnCodeHash).toBeNull();

    const labels = await kit.prisma.shippingLabel.findMany({ where: { returnId: created.id } });
    expect(labels).toHaveLength(1);
    const label = labels[0]!;
    expect(label).toMatchObject({
      kind: 'return',
      status: 'bought',
      parcelId: null,
      subOrderId: o.partId,
      carrier: 'USPS',
      ...SIZE,
    });
    expect(label.costMinor).toBeGreaterThan(0n);
    // SH-T76: nothing is booked until the first scan.
    expect(
      await kit.prisma.ledgerJournal.count({ where: { refType: 'label', refId: label.id } }),
    ).toBe(0);
    expect(
      await kit.prisma.returnEvent.count({
        where: { returnId: created.id, type: 'return.label_ready' },
      }),
    ).toBe(1);
    const outbox = await kit.prisma.orderOutbox.findMany({
      where: { aggregateId: created.id, eventType: DomainEvent.RETURN_LABEL_READY },
    });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.payload).toMatchObject({ returnId: created.id, kind: 'return' });

    // Never in the driver pool, and cannot be taken.
    const staffActor = { accountId: kit.staff.accountId, plane: 'staff' as const, grants: [] };
    const pool = await kit.deliveryReturns.list(staffActor, { view: 'pool', limit: 100 });
    expect(pool.data.map((r) => r.id)).not.toContain(created.id);
    await expect(kit.deliveryReturns.take(staffActor, created.id, meta)).rejects.toMatchObject({
      status: 409,
    });

    // Asking again goes on with the bought label: no second label.
    expect((await ensureReturnLabel(ctx, created.id))?.labelId).toBe(label.id);
    expect(await kit.prisma.shippingLabel.count({ where: { returnId: created.id } })).toBe(1);
    expect(await findReturnsWantingLabel(kit.prisma, new Date(), 500)).not.toContain(created.id);
  });

  it('own-staff boxes, or no carrier service, keep the return with a driver and a code', async () => {
    const o = await kit.place([{ item: await kit.offer('Mug', { dallas: 5 }), qty: 1 }]);
    const [box] = await kit.boxesOf(o.partId);
    await kit.pack(o.partId);
    await kit.pickup(box!.id);
    await kit.deliver(o, box!.id);
    const line = await kit.prisma.orderLine.findFirstOrThrow({ where: { subOrderId: o.partId } });
    expect(await returnWayOf(kit.prisma, [line.id], true)).toBe('own_staff');
    const created = await returns.createBuyerReturn(o.buyerId, o.order.orderNumber, o.partId, {
      subOrderId: o.partId,
      resolution: 'refund',
      lines: [{ orderLineId: line.id, qty: 1, reason: 'no_longer_needed', photos: [] }],
    });
    expect(created.returnCode).toMatch(/^\d{6}$/);
    expect(
      (await kit.prisma.returnRequest.findUniqueOrThrow({ where: { id: created.id } })).way,
    ).toBe('own_staff');
    expect(await kit.prisma.shippingLabel.count({ where: { returnId: created.id } })).toBe(0);

    const carrierBox = await deliveredByCarrier();
    expect(await returnWayOf(kit.prisma, [carrierBox.lineId], false)).toBe('own_staff');
    expect(await returnWayOf(kit.prisma, [carrierBox.lineId, line.id], true)).toBe('own_staff');
    expect(await returnWayOf(kit.prisma, [carrierBox.lineId], true)).toBe('carrier');
  });

  it('a failed first try is left to the label job, which buys it once the problem is gone', async () => {
    const o = await deliveredByCarrier('no_rates');
    const created = await ask(o);
    expect(await kit.prisma.shippingLabel.count({ where: { returnId: created.id } })).toBe(0);
    expect(await findReturnsWantingLabel(kit.prisma, new Date(), 500)).toContain(created.id);
    await expect(ensureReturnLabel(ctx, created.id)).rejects.toMatchObject({
      code: 'LABEL_NO_RATE',
    });

    await setScenario(o.order.id, 'ok');
    const out = await ensureReturnLabel(ctx, created.id);
    expect(out?.status).toBe('bought');
    expect(await findReturnsWantingLabel(kit.prisma, new Date(), 500)).not.toContain(created.id);

    // Too expensive: a failed row, and the job waits 10 minutes before asking again.
    const dear = await deliveredByCarrier();
    const before = await kit.prisma.platformShipping.findUniqueOrThrow({ where: { id: 1 } });
    await kit.prisma.platformShipping.update({ where: { id: 1 }, data: { labelMaxMinor: 100n } });
    const dearReturn = await ask(dear).finally(() =>
      kit.prisma.platformShipping.update({
        where: { id: 1 },
        data: { labelMaxMinor: before.labelMaxMinor },
      }),
    );
    const failed = await kit.prisma.shippingLabel.findFirstOrThrow({
      where: { returnId: dearReturn.id },
    });
    expect(failed).toMatchObject({ status: 'failed', failureCode: 'too_expensive' });
    expect(await findReturnsWantingLabel(kit.prisma, new Date(), 500)).not.toContain(dearReturn.id);
    expect(
      await findReturnsWantingLabel(kit.prisma, new Date(Date.now() + 11 * 60_000), 500),
    ).toContain(dearReturn.id);
  });

  it('a label bought after the buyer cancelled stays bought with nothing booked and no notice', async () => {
    // The API's first try finds no rate; the next try (this context's fake carrier) loses the
    // purchase answer, so the label waits in `buying` for the lookup.
    const o = await deliveredByCarrier('no_rates');
    const created = await ask(o);
    await setScenario(o.order.id, 'buy_unknown_bought');
    expect((await ensureReturnLabel(ctx, created.id))?.status).toBe('buying');
    const buying = await kit.prisma.shippingLabel.findFirstOrThrow({
      where: { returnId: created.id },
    });
    expect(buying.status).toBe('buying');
    await returns.cancelBuyerReturn(o.buyerId, created.returnNumber);

    await kit.prisma.shippingLabel.update({
      where: { id: buying.id },
      data: { nextTryAt: new Date(Date.now() - 60_000) },
    });
    const out = await lookUpBuyingLabel(ctx, buying.id);
    expect(out.status).toBe('bought');
    expect(
      await kit.prisma.ledgerJournal.count({ where: { refType: 'label', refId: buying.id } }),
    ).toBe(0);
    expect(
      await kit.prisma.orderOutbox.count({
        where: { aggregateId: created.id, eventType: DomainEvent.RETURN_LABEL_READY },
      }),
    ).toBe(0);
    expect(await ensureReturnLabel(ctx, created.id)).toBeNull();
  });
});
