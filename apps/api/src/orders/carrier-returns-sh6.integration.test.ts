import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, type Actor } from '@shopnetic/auth';
import { adminLabelListQuerySchema } from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import {
  accountBalance,
  cancelUnsentReturns,
  ensureReturnLabel,
  FakeCarrierProvider,
  findDailyTrackingCheckLabels,
  findReturnsWantingLabel,
  lookUpBuyingLabel,
  processTrackingEvent,
  recordTrackingEvents,
  remindSendBackNoScan,
  remindUnsentReturnLabels,
  requestLabel,
  returnWayOf,
  type LabelContext,
} from '@shopnetic/payments';
import { LabelOperationsService } from '../payment/label-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { sweepCarrierLabelsDaily } from '../../../workers/src/shipping/carrier-label-sweeper.js';
import { LabelsAdminService } from '../shipping/labels-admin.service.js';
import { ShippingCostsService } from '../shipping/shipping-costs.service.js';
import { createBoxesKit, type BoxesKit } from './boxes-test-kit.js';
import type { ReturnsService } from './returns.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
const SIZE = { weightG: 900, lengthMm: 300, widthMm: 200, heightMm: 100 };
const SENDER = { email: 'labels@shopnetic.test', phone: '+15550100100' };
const meta = {};

describe.skipIf(!hasDb)('Carrier return labels, plan/50 SH6a (integration)', () => {
  let kit: BoxesKit;
  let ctx: LabelContext;
  let returns: ReturnsService;
  let sellerActor: { type: 'seller'; accountId: string };
  let shopActor: Actor;
  let admin: Actor;
  let adminLabels: LabelsAdminService;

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
    adminLabels = new LabelsAdminService(kit.prisma as PrismaService, labels);
    shopActor = {
      ...kit.seller,
      grants: kit.seller.grants.map((g) => ({
        ...g,
        permissions: [...g.permissions, Permission.SELLER_RETURNS_MANAGE],
      })),
    };
    admin = { accountId: kit.staff.accountId, plane: 'staff', grants: [] };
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

  type ScanStatus = 'PRE_TRANSIT' | 'TRANSIT' | 'DELIVERED' | 'RETURNED' | 'FAILURE';
  async function scan(trackingNo: string, status: ScanStatus, at: Date) {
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
    // Left open it would sit in the shared driver pool of other tests.
    await returns.cancelBuyerReturn(o.buyerId, created.returnNumber);

    const carrierBox = await deliveredByCarrier();
    expect(await returnWayOf(kit.prisma, [carrierBox.lineId], false)).toBe('own_staff');
    expect(await returnWayOf(kit.prisma, [carrierBox.lineId, line.id], true)).toBe('own_staff');
    expect(await returnWayOf(kit.prisma, [carrierBox.lineId], true)).toBe('carrier');
  });

  it('a failed first try is left to the label job, which buys it once the problem is gone', async () => {
    const o = await deliveredByCarrier('no_rates');
    const created = await ask(o);
    const in11Min = new Date(Date.now() + 11 * 60_000);
    expect(await findReturnsWantingLabel(kit.prisma, new Date(), 500)).not.toContain(created.id);
    expect(await findReturnsWantingLabel(kit.prisma, in11Min, 500)).toContain(created.id);
    await expect(ensureReturnLabel(ctx, created.id)).rejects.toMatchObject({
      code: 'LABEL_NO_RATE',
    });
    // One row for all refused quotes: it puts the return on the admin list (SH-T81).
    const refused = await kit.prisma.shippingLabel.findMany({ where: { returnId: created.id } });
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({ status: 'failed', failureCode: 'no_rate', costMinor: 0n });
    const reasonAt = async (at: Date) =>
      (
        await adminLabels.list(
          adminLabelListQuerySchema.parse({ attention: 'true', limit: 50 }),
          at,
        )
      ).items.find((i) => i.id === refused[0]!.id)?.attentionReason;
    expect(await reasonAt(new Date(Date.now() + 23 * 3_600_000))).toBeUndefined();
    expect(await reasonAt(new Date(Date.now() + 25 * 3_600_000))).toBe('return_label_failed');

    await setScenario(o.order.id, 'ok');
    const out = await ensureReturnLabel(ctx, created.id);
    expect(out?.status).toBe('bought');
    expect(await reasonAt(new Date(Date.now() + 25 * 3_600_000))).toBeUndefined();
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
      where: { returnId: created.id, status: 'buying' },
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

  // ─── Step 6: scans move the return (SH-T79) and book the label at first use (SH-T76) ───

  async function carrierReturn() {
    const o = await deliveredByCarrier();
    const created = await ask(o);
    const label = await kit.prisma.shippingLabel.findFirstOrThrow({
      where: { returnId: created.id, kind: 'return' },
    });
    return { ...o, ret: created, label };
  }
  const journals = (labelId: string) =>
    kit.prisma.ledgerJournal.findMany({ where: { refType: 'label', refId: labelId } });
  const outboxOf = (returnId: string, eventType: string) =>
    kit.prisma.orderOutbox.count({ where: { aggregateId: returnId, eventType } });
  const retOf = (id: string) => kit.prisma.returnRequest.findUniqueOrThrow({ where: { id } });
  const labelOf = (id: string) => kit.prisma.shippingLabel.findUniqueOrThrow({ where: { id } });

  it('drop-off scan → in transit and the label is booked once; delivered → received with the 2-day clock', async () => {
    const { ret, label, boxId } = await carrierReturn();
    const t0 = Date.now();
    await scan(label.trackingNo!, 'PRE_TRANSIT', new Date(t0 - 50 * 60_000));
    expect((await retOf(ret.id)).status).toBe('approved');
    expect(await journals(label.id)).toHaveLength(0);

    await scan(label.trackingNo!, 'TRANSIT', new Date(t0 - 40 * 60_000));
    const moving = await retOf(ret.id);
    expect(moving.status).toBe('in_transit');
    expect(moving.pickedUpAt?.getTime()).toBe(t0 - 40 * 60_000);
    const booked = await journals(label.id);
    expect(booked).toHaveLength(1);
    expect(booked[0]!.type).toBe('carrier_label');
    expect(await outboxOf(ret.id, DomainEvent.RETURN_PICKED_UP)).toBe(1);

    await scan(label.trackingNo!, 'TRANSIT', new Date(t0 - 30 * 60_000));
    expect(await journals(label.id)).toHaveLength(1);
    expect(await outboxOf(ret.id, DomainEvent.RETURN_PICKED_UP)).toBe(1);

    await scan(label.trackingNo!, 'DELIVERED', new Date(t0 - 20 * 60_000));
    const arrived = await retOf(ret.id);
    expect(arrived.status).toBe('received');
    const clock = arrived.sellerDeadlineAt!.getTime() - arrived.receivedAt!.getTime();
    expect(clock).toBe(2 * 86_400_000);
    expect(await outboxOf(ret.id, DomainEvent.RETURN_RECEIVED)).toBe(1);
    expect(await outboxOf(ret.id, DomainEvent.RETURN_TRACKING_UPDATED)).toBe(4);
    expect(await kit.prisma.returnEvent.count({ where: { returnId: ret.id } })).toBeGreaterThan(3);
    // The original box is not touched by the return label.
    expect((await kit.prisma.parcel.findUniqueOrThrow({ where: { id: boxId } })).status).toBe(
      'delivered',
    );
    // A late scan never moves it back.
    await scan(label.trackingNo!, 'TRANSIT', new Date(t0 - 35 * 60_000));
    expect((await retOf(ret.id)).status).toBe('received');
    expect((await labelOf(label.id)).failureCode).toBeNull();
    const daily = await findDailyTrackingCheckLabels(
      kit.prisma,
      new Date(t0 + 3 * 86_400_000),
      5000,
    );
    expect(daily.map((l) => l.id)).not.toContain(label.id);
  });

  it('a missed drop-off scan still goes through in transit; problems only flag the label', async () => {
    const a = await carrierReturn();
    await scan(a.label.trackingNo!, 'DELIVERED', new Date(Date.now() - 60_000));
    const ra = await retOf(a.ret.id);
    expect(ra.status).toBe('received');
    expect(ra.pickedUpAt).not.toBeNull();
    expect(await journals(a.label.id)).toHaveLength(1);

    const b = await carrierReturn();
    const daily = await findDailyTrackingCheckLabels(
      kit.prisma,
      new Date(Date.now() + 3 * 86_400_000),
      5000,
    );
    expect(daily.map((l) => l.id)).toContain(b.label.id);
    await scan(b.label.trackingNo!, 'FAILURE', new Date(Date.now() - 30 * 60_000));
    expect((await retOf(b.ret.id)).status).toBe('approved');
    expect((await labelOf(b.label.id)).failureCode).toBe('carrier_problem');
    await scan(b.label.trackingNo!, 'TRANSIT', new Date(Date.now() - 20 * 60_000));
    expect((await retOf(b.ret.id)).status).toBe('in_transit');
    expect((await labelOf(b.label.id)).failureCode).toBeNull();
    await scan(b.label.trackingNo!, 'RETURNED', new Date(Date.now() - 10 * 60_000));
    expect((await retOf(b.ret.id)).status).toBe('in_transit');
    expect((await labelOf(b.label.id)).failureCode).toBe('carrier_problem');
  });

  it('a label used after the buyer cancelled is booked and flagged, the return stays cancelled', async () => {
    const { ret, label, buyerId } = await carrierReturn();
    await returns.cancelBuyerReturn(buyerId, ret.returnNumber);
    await scan(label.trackingNo!, 'TRANSIT', new Date(Date.now() - 60_000));
    expect((await retOf(ret.id)).status).toBe('cancelled');
    expect((await labelOf(label.id)).failureCode).toBe('scan_after_close');
    expect(await journals(label.id)).toHaveLength(1);
  });

  it('a send-back label: first scan = left the seller, delivered = closed (send-back is paid at buy)', async () => {
    const { ret, label } = await carrierReturn();
    await scan(label.trackingNo!, 'DELIVERED', new Date(Date.now() - 3_600_000));
    await kit.prisma.returnLine.updateMany({
      where: { returnId: ret.id },
      data: { inspection: 'rejected' },
    });
    await kit.prisma.returnRequest.update({
      where: { id: ret.id },
      data: { status: 'sending_back' },
    });
    const back = await kit.prisma.shippingLabel.create({
      data: {
        kind: 'send_back',
        returnId: ret.id,
        subOrderId: label.subOrderId,
        sellerId: label.sellerId,
        status: 'bought',
        provider: 'fake',
        rateRef: `fake_rate.ok.USPS.${randomUUID().slice(0, 8)}`,
        transactionRef: `fake_tx.${randomUUID()}`,
        trackingNo: `SB${randomUUID().slice(0, 12)}`,
        carrier: 'USPS',
        service: 'Ground Advantage',
        costMinor: 677n,
        weightG: 900,
        lengthMm: 300,
        widthMm: 200,
        heightMm: 100,
        boughtAt: new Date(),
      },
    });
    const daily = await findDailyTrackingCheckLabels(
      kit.prisma,
      new Date(Date.now() + 3 * 86_400_000),
      5000,
    );
    expect(daily.map((l) => l.id)).toContain(back.id);
    await scan(back.trackingNo!, 'TRANSIT', new Date(Date.now() - 30 * 60_000));
    const left = await retOf(ret.id);
    expect(left.status).toBe('sending_back');
    expect(left.sendBackPickedUpAt).not.toBeNull();
    await scan(back.trackingNo!, 'DELIVERED', new Date(Date.now() - 10 * 60_000));
    const closed = await retOf(ret.id);
    expect(closed.status).toBe('closed');
    expect(closed.closedAt).not.toBeNull();
    expect(await kit.prisma.returnLine.count({ where: { returnId: ret.id, isOpen: true } })).toBe(
      0,
    );
    expect(await outboxOf(ret.id, DomainEvent.RETURN_SENT_BACK)).toBe(1);
    // Send-back labels are booked when bought, never again at the scan.
    expect(await journals(back.id)).toHaveLength(0);
  });

  // ─── Step 7: unused return labels and silent send-backs (SH-T80, SH-D9) ───

  const DAY = 86_400_000;

  it('unused label: reminder once on day 10 with the last day, cancelled as not sent on day 14', async () => {
    const { ret, label } = await carrierReturn();
    const bought = label.boughtAt!.getTime();
    const reminders = () =>
      kit.prisma.orderOutbox.findMany({
        where: { aggregateId: ret.id, eventType: DomainEvent.RETURN_LABEL_REMINDER },
      });

    await remindUnsentReturnLabels(kit.prisma, new Date(bought + 9.9 * DAY), 5000);
    expect(await reminders()).toHaveLength(0);
    await remindUnsentReturnLabels(kit.prisma, new Date(bought + 10 * DAY + 60_000), 5000);
    const sent = await reminders();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload).toMatchObject({
      returnId: ret.id,
      returnNumber: ret.returnNumber,
      lastDay: new Date(bought + 14 * DAY).toISOString(),
    });
    await remindUnsentReturnLabels(kit.prisma, new Date(bought + 12 * DAY), 5000);
    expect(await reminders()).toHaveLength(1);

    await cancelUnsentReturns(kit.prisma, new Date(bought + 13.9 * DAY), 5000);
    expect((await retOf(ret.id)).status).toBe('approved');
    await cancelUnsentReturns(kit.prisma, new Date(bought + 14 * DAY + 60_000), 5000);
    const gone = await retOf(ret.id);
    expect(gone.status).toBe('cancelled');
    expect(await kit.prisma.returnLine.count({ where: { returnId: ret.id, isOpen: true } })).toBe(
      0,
    );
    const ev = await kit.prisma.returnEvent.findFirstOrThrow({
      where: { returnId: ret.id, type: 'return.cancelled' },
    });
    expect(ev.payload).toMatchObject({ reason: 'not_sent' });
    const out = await kit.prisma.orderOutbox.findFirstOrThrow({
      where: { aggregateId: ret.id, eventType: DomainEvent.RETURN_CANCELLED },
    });
    expect(out.payload).toMatchObject({ reason: 'not_sent' });
    // Nothing was charged for the unused label.
    expect(await journals(label.id)).toHaveLength(0);
  });

  it('a label that was used is never reminded or cancelled; past day 14 there is no late reminder', async () => {
    const used = await carrierReturn();
    await scan(used.label.trackingNo!, 'TRANSIT', new Date());
    const usedBought = used.label.boughtAt!.getTime();
    await remindUnsentReturnLabels(kit.prisma, new Date(usedBought + 11 * DAY), 5000);
    await cancelUnsentReturns(kit.prisma, new Date(usedBought + 15 * DAY), 5000);
    expect((await retOf(used.ret.id)).status).toBe('in_transit');
    expect((await retOf(used.ret.id)).labelRemindedAt).toBeNull();

    const late = await carrierReturn();
    await remindUnsentReturnLabels(
      kit.prisma,
      new Date(late.label.boughtAt!.getTime() + 15 * DAY),
      5000,
    );
    expect(
      await kit.prisma.orderOutbox.count({
        where: { aggregateId: late.ret.id, eventType: DomainEvent.RETURN_LABEL_REMINDER },
      }),
    ).toBe(0);
  });

  it('a send-back label without a scan for 7 days reminds the seller once', async () => {
    const { ret, label } = await carrierReturn();
    await kit.prisma.returnRequest.update({
      where: { id: ret.id },
      data: { status: 'sending_back' },
    });
    const boughtAt = new Date(Date.now() - 8 * DAY);
    const back = await kit.prisma.shippingLabel.create({
      data: {
        kind: 'send_back',
        returnId: ret.id,
        subOrderId: label.subOrderId,
        sellerId: label.sellerId,
        status: 'bought',
        provider: 'fake',
        rateRef: `fake_rate.ok.USPS.${randomUUID().slice(0, 8)}`,
        transactionRef: `fake_tx.${randomUUID()}`,
        trackingNo: `SB${randomUUID().slice(0, 12)}`,
        carrier: 'USPS',
        service: 'Ground Advantage',
        costMinor: 677n,
        weightG: 900,
        lengthMm: 300,
        widthMm: 200,
        heightMm: 100,
        boughtAt,
      },
    });
    const notices = () =>
      kit.prisma.orderOutbox.findMany({
        where: { aggregateId: ret.id, eventType: DomainEvent.RETURN_SEND_BACK_NO_SCAN },
      });
    await remindSendBackNoScan(kit.prisma, new Date(boughtAt.getTime() + 6.9 * DAY), 5000);
    expect(await notices()).toHaveLength(0);
    await remindSendBackNoScan(kit.prisma, new Date(), 5000);
    const sent = await notices();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload).toMatchObject({
      returnId: ret.id,
      labelId: back.id,
      sellerId: label.sellerId,
    });
    expect((await labelOf(back.id)).noScanRemindedAt).not.toBeNull();
    await remindSendBackNoScan(kit.prisma, new Date(), 5000);
    expect(await notices()).toHaveLength(1);
  });

  // ─── Steps 8 to 12: send-back, replacement, own staff, lost, files (SH-T72 to SH-T82) ───

  async function rejected() {
    const c = await carrierReturn();
    await scan(c.label.trackingNo!, 'DELIVERED', new Date(Date.now() - 3_600_000));
    await kit.prisma.returnLine.updateMany({
      where: { returnId: c.ret.id },
      data: { inspection: 'rejected' },
    });
    await kit.prisma.returnRequest.update({
      where: { id: c.ret.id },
      data: { status: 'sending_back' },
    });
    return c;
  }
  const seller = (n: string) => returns.getSellerReturn(shopActor, n);
  const costOf = async (labelId: string) => {
    const rows = await kit.prisma.ledgerJournal.findMany({
      where: { refType: 'label', refId: labelId },
      include: { entries: { include: { account: true } } },
    });
    return rows
      .flatMap((j) => j.entries)
      .filter((e) => e.account.code === 'carrier_cost_expense')
      .reduce((sum, e) => sum + e.debitMinor - e.creditMinor, 0n);
  };

  it('send-back: the seller buys one label, paid at once, can void it and buy another (SH-T73)', async () => {
    const early = await carrierReturn();
    const earlyView = await seller(early.ret.returnNumber);
    expect(earlyView.sendBackLabelNeeded).toBe(false);
    await expect(
      returns.sellerSendBackLabel(shopActor, early.ret.returnNumber, {
        ...SIZE,
        expectedUpdatedAt: earlyView.updatedAt,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const { ret } = await rejected();
    const view = await seller(ret.returnNumber);
    expect(view).toMatchObject({ way: 'carrier', sendBackLabelNeeded: true });
    await expect(
      returns.sellerSendBackLabel(shopActor, ret.returnNumber, {
        ...SIZE,
        expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
      }),
    ).rejects.toMatchObject({ status: 409 });
    const body = { ...SIZE, expectedUpdatedAt: view.updatedAt };
    const got = await returns.sellerSendBackLabel(shopActor, ret.returnNumber, body);
    const back = got.carrierLabels.find((l) => l.kind === 'send_back');
    expect(back).toMatchObject({ status: 'bought', hasFile: true, lastDay: null });
    expect(JSON.stringify(got.carrierLabels)).not.toMatch(/cost/i);
    expect(got.sendBackLabelNeeded).toBe(false);
    const row = await labelOf(back!.id);
    expect(await costOf(row.id)).toBe(row.costMinor);
    expect((await returns.sellerReturnLabelFile(shopActor, ret.returnNumber)).url).toContain(
      'http',
    );

    await returns.sellerSendBackLabel(shopActor, ret.returnNumber, body);
    expect(
      await kit.prisma.shippingLabel.count({ where: { returnId: ret.id, kind: 'send_back' } }),
    ).toBe(1);

    const voided = await returns.sellerVoidSendBackLabel(shopActor, ret.returnNumber, {
      expectedUpdatedAt: got.updatedAt,
    });
    expect(voided.sendBackLabelNeeded).toBe(true);
    expect(['void_pending', 'voided']).toContain((await labelOf(row.id)).status);
    const again = await returns.sellerSendBackLabel(shopActor, ret.returnNumber, {
      ...SIZE,
      expectedUpdatedAt: voided.updatedAt,
    });
    const second = again.carrierLabels.find((l) => l.kind === 'send_back')!;
    expect(second.id).not.toBe(row.id);
    await scan(second.trackingNo!, 'TRANSIT', new Date(Date.now() - 60_000));
    expect((await seller(ret.returnNumber)).sendBackLabelNeeded).toBe(false);
    await expect(
      returns.sellerVoidSendBackLabel(shopActor, ret.returnNumber, {
        expectedUpdatedAt: (await seller(ret.returnNumber)).updatedAt,
      }),
    ).rejects.toMatchObject({ code: 'LABEL_ALREADY_SCANNED' });
  });

  it('a send-back label with no scan for 7 days needs attention', async () => {
    const { ret } = await rejected();
    const got = await returns.sellerSendBackLabel(shopActor, ret.returnNumber, {
      ...SIZE,
      expectedUpdatedAt: (await seller(ret.returnNumber)).updatedAt,
    });
    const id = got.carrierLabels.find((l) => l.kind === 'send_back')!.id;
    const reasonAt = async (at: Date) =>
      (
        await adminLabels.list(
          adminLabelListQuerySchema.parse({ attention: 'true', limit: 50 }),
          at,
        )
      ).items.find((i) => i.id === id)?.attentionReason;
    expect(await reasonAt(new Date(Date.now() + 6 * DAY))).toBeUndefined();
    expect(await reasonAt(new Date(Date.now() + 7 * DAY + 60_000))).toBe('no_scan');
  });

  it('a replacement goes by carrier too; its label charges the buyer nothing (SH-T72)', async () => {
    const { ret, label, partId } = await carrierReturn();
    await kit.prisma.returnRequest.update({
      where: { id: ret.id },
      data: { resolution: 'replace', reasonKind: 'seller_fault' },
    });
    await scan(label.trackingNo!, 'DELIVERED', new Date(Date.now() - 60_000));
    const view = await seller(ret.returnNumber);
    await returns.inspectSellerReturn(shopActor, ret.returnNumber, {
      expectedUpdatedAt: view.updatedAt,
      lines: view.lines.map((l) => ({ returnLineId: l.id, inspection: 'resellable', photos: [] })),
    });
    const { replacementSubOrderId } = await retOf(ret.id);
    const part = await kit.prisma.subOrder.findUniqueOrThrow({
      where: { id: replacementSubOrderId! },
      include: { parcels: true },
    });
    const from = await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: partId } });
    expect(part).toMatchObject({ way: 'carrier', zoneId: from.zoneId, daysMax: from.daysMax });
    expect(part.parcels.map((b) => b.way)).toEqual(['carrier']);
    const captures = () => kit.prisma.paymentCapture.count({ where: { subOrderId: part.id } });
    const out = await requestLabel(ctx, {
      parcelId: part.parcels[0]!.id,
      size: SIZE,
      actor: sellerActor,
    });
    expect(out.status).toBe('bought');
    expect(await captures()).toBe(0);
    expect(await costOf(out.labelId)).toBe((await labelOf(out.labelId)).costMinor);
  });

  const switchBody = async (id: string) => ({
    expectedUpdatedAt: (await retOf(id)).updatedAt.toISOString(),
    note: 'buyer cannot reach a drop-off',
  });

  it('switch to own staff: pool, new code, the unused label is hidden from the buyer (SH-T77)', async () => {
    const { ret, label, buyerId } = await carrierReturn();
    expect((await returns.buyerReturnLabelFile(buyerId, ret.returnNumber)).url).toContain('http');
    expect((await returns.getAdminReturn(ret.returnNumber)).actions).toMatchObject({
      ownStaff: true,
      reassign: false,
    });
    const body = await switchBody(ret.id);
    const view = await returns.adminSwitchReturnToOwnStaff(admin, ret.returnNumber, body, meta);
    expect(view).toMatchObject({ way: 'own_staff', status: 'approved' });
    expect(view.actions?.ownStaff).toBe(false);
    const mine = await returns.getBuyerReturn(buyerId, ret.returnNumber);
    expect(mine.returnCode).toMatch(/^\d{6}$/);
    expect(mine.carrierLabels).toEqual([]);
    await expect(returns.buyerReturnLabelFile(buyerId, ret.returnNumber)).rejects.toMatchObject({
      status: 404,
    });
    // Unused and free: left alone, never booked.
    expect((await labelOf(label.id)).status).toBe('bought');
    expect(await journals(label.id)).toHaveLength(0);
    expect(
      await kit.prisma.auditEvent.count({
        where: { targetId: ret.id, action: 'returns.own_staff' },
      }),
    ).toBe(1);
    const staffActor = { accountId: kit.staff.accountId, plane: 'staff' as const, grants: [] };
    await kit.deliveryReturns.take(staffActor, ret.id, meta);
    expect((await retOf(ret.id)).status).toBe('pickup_assigned');
    await expect(
      returns.adminSwitchReturnToOwnStaff(admin, ret.returnNumber, await switchBody(ret.id), meta),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('switch of a send-back voids its label; a scanned return cannot be switched', async () => {
    const { ret } = await rejected();
    const got = await returns.sellerSendBackLabel(shopActor, ret.returnNumber, {
      ...SIZE,
      expectedUpdatedAt: (await seller(ret.returnNumber)).updatedAt,
    });
    const back = got.carrierLabels.find((l) => l.kind === 'send_back')!;
    await returns.adminSwitchReturnToOwnStaff(
      admin,
      ret.returnNumber,
      await switchBody(ret.id),
      meta,
    );
    expect(await retOf(ret.id)).toMatchObject({ way: 'own_staff', status: 'sending_back' });
    expect((await labelOf(back.id)).status).toBe('void_pending');
    expect((await seller(ret.returnNumber)).sendBackLabelNeeded).toBe(false);
    // A driver can take the trip now (and it leaves the pool the other tests share).
    const staffActor = { accountId: kit.staff.accountId, plane: 'staff' as const, grants: [] };
    await kit.deliveryReturns.take(staffActor, ret.id, meta);
    expect((await retOf(ret.id)).assignedTo).toBe(kit.staff.accountId);

    const moving = await carrierReturn();
    await scan(moving.label.trackingNo!, 'TRANSIT', new Date());
    await expect(
      returns.adminSwitchReturnToOwnStaff(
        admin,
        moving.ret.returnNumber,
        await switchBody(moving.ret.id),
        meta,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('lost on the way: full refund, no pickup fee, and the seller is paid back exactly (SH-D8)', async () => {
    const { ret, label } = await carrierReturn();
    expect((await retOf(ret.id)).pickupFeeMinor).toBeGreaterThan(0n);
    await scan(label.trackingNo!, 'TRANSIT', new Date(Date.now() - 60_000));
    const net = async () => {
      let sum = 0n;
      for (const name of ['escrow', 'seller_available', 'seller_receivable']) {
        const b = await accountBalance(kit.prisma, `${name}:${kit.sellerId}`);
        sum += b.creditMinor - b.debitMinor;
      }
      return sum;
    };
    const before = await net();
    const view = await returns.adminForceAcceptReturn(
      admin,
      ret.returnNumber,
      { expectedUpdatedAt: (await retOf(ret.id)).updatedAt.toISOString(), note: 'carrier lost it' },
      meta,
    );
    expect(view.status).toBe('refunded');
    const refund = await kit.prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
    expect(refund.status).toBe('succeeded');
    expect(refund.pickupFeeMinor).toBe(0n);
    expect(refund.itemsMinor).toBeGreaterThan(0n);
    const loss = await kit.prisma.ledgerJournal.findMany({
      where: { type: 'carrier_loss', refId: ret.id },
      include: { entries: true },
    });
    expect(loss).toHaveLength(1);
    const paid = loss[0]!.entries.reduce((s, e) => s + e.creditMinor, 0n);
    expect(paid).toBeGreaterThan(0n);
    expect(paid).toBe(
      refund.itemsMinor + refund.platformDiscountMinor - refund.commissionBackMinor,
    );
    // The seller ends where they were before the return was lost.
    expect(await net()).toBe(before);
  });

  it('label files: return 30 days after arrival, send-back 30 days after the return closed (SH-T78)', async () => {
    const { ret, label } = await rejected();
    const got = await returns.sellerSendBackLabel(shopActor, ret.returnNumber, {
      ...SIZE,
      expectedUpdatedAt: (await seller(ret.returnNumber)).updatedAt,
    });
    const back = got.carrierLabels.find((l) => l.kind === 'send_back')!.id;
    const long = new Date(Date.now() - 31 * DAY);
    const set = (data: { receivedAt?: Date; closedAt?: Date }) =>
      kit.prisma.returnRequest.update({ where: { id: ret.id }, data });
    const noCarrier = { ...ctx, carrier: null };
    await sweepCarrierLabelsDaily(noCarrier, new Date());
    expect((await labelOf(label.id)).fileDeletedAt).toBeNull();
    await set({ receivedAt: long });
    await sweepCarrierLabelsDaily(noCarrier, new Date());
    expect((await labelOf(label.id)).fileDeletedAt).not.toBeNull();
    expect((await labelOf(back)).fileDeletedAt).toBeNull();
    await set({ closedAt: long });
    await sweepCarrierLabelsDaily(noCarrier, new Date());
    expect((await labelOf(back)).fileDeletedAt).not.toBeNull();
  });

  // ─── SH6b: what the screens read ───

  it('a failed send-back label says why to the seller; the admin list names the return', async () => {
    const { ret, order } = await rejected();
    await setScenario(order.id, 'no_rates');
    const early = await seller(ret.returnNumber);
    await expect(
      returns.sellerSendBackLabel(shopActor, ret.returnNumber, {
        ...SIZE,
        expectedUpdatedAt: early.updatedAt,
      }),
    ).rejects.toMatchObject({ code: 'LABEL_NO_RATE' });

    const o = await deliveredByCarrier('no_rates');
    const created = await ask(o);
    const failed = await kit.prisma.shippingLabel.findFirstOrThrow({
      where: { returnId: created.id },
    });
    const toBuyer = await returns.getBuyerReturn(o.buyerId, created.returnNumber);
    expect(toBuyer.carrierLabels[0]).toMatchObject({ status: 'failed', failureCode: null });
    const toSeller = await seller(created.returnNumber);
    expect(toSeller.carrierLabels[0]).toMatchObject({ status: 'failed', failureCode: 'no_rate' });

    const rows = (await adminLabels.list(adminLabelListQuerySchema.parse({ limit: 50 }))).items;
    expect(rows.find((r) => r.id === failed.id)).toMatchObject({
      kind: 'return',
      returnNumber: created.returnNumber,
      boxNo: null,
    });
    expect(rows.find((r) => r.kind === 'outbound')?.returnNumber).toBeNull();
  });

  it('shipping costs by zone add up to the ledger, by the day a label was bought (SH-T83)', async () => {
    const costs = new ShippingCostsService(kit.prisma as PrismaService);
    const today = new Date().toISOString().slice(0, 10);
    const day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
    const carrierZone = await kit.prisma.shippingZone.create({
      data: {
        name: `Costs ${randomUUID().slice(0, 8)}`,
        states: ['HI'],
        way: 'carrier',
        baseFeeMinor: 500n,
        daysMin: 1,
        daysMax: 3,
        archivedAt: new Date(),
      },
    });
    const rowOf = async (zoneId: string, from = today, to = today) =>
      (await costs.report({ from, to })).rows.find((r) => r.zoneId === zoneId);
    const intoZone = (partId: string, zoneId: string, zoneName: string) =>
      kit.prisma.subOrder.update({ where: { id: partId }, data: { zoneId, zoneName } });

    // Paid shipping, a changed-mind return with its fee, both labels, and a weight correction.
    const { ret, label, partId, boxId } = await carrierReturn();
    await intoZone(partId, carrierZone.id, 'Old name');
    const part = await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: partId } });
    const out = await kit.prisma.shippingLabel.findFirstOrThrow({ where: { parcelId: boxId } });
    expect(part.shippingMinor).toBeGreaterThan(0n);
    // An unused return label costs nothing and is not counted.
    expect(await rowOf(carrierZone.id)).toMatchObject({
      zoneName: carrierZone.name,
      way: 'carrier',
      outboundFeesMinor: String(part.shippingMinor),
      returnFeesMinor: '0',
      labelCostMinor: String(out.costMinor),
      labels: 1,
      marginMinor: String(part.shippingMinor - out.costMinor),
    });

    await scan(label.trackingNo!, 'TRANSIT', new Date(Date.now() - 120_000));
    await scan(label.trackingNo!, 'DELIVERED', new Date(Date.now() - 60_000));
    const arrived = await seller(ret.returnNumber);
    await returns.inspectSellerReturn(shopActor, ret.returnNumber, {
      expectedUpdatedAt: arrived.updatedAt,
      lines: arrived.lines.map((l) => ({
        returnLineId: l.id,
        inspection: 'resellable',
        note: null,
        photos: [],
      })),
    });
    const refund = await kit.prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
    expect(refund.status).toBe('succeeded');
    expect(refund.pickupFeeMinor).toBeGreaterThan(0n);
    await adminLabels.correction(out.id, { amountMinor: 75, reference: 'W1', note: '' }, admin);
    const all = await rowOf(carrierZone.id);
    const cost = out.costMinor + label.costMinor + 75n;
    expect(all).toMatchObject({
      outboundFeesMinor: String(part.shippingMinor),
      returnFeesMinor: String(refund.pickupFeeMinor),
      labelCostMinor: String(cost),
      labels: 2,
      marginMinor: String(part.shippingMinor + refund.pickupFeeMinor - cost),
    });

    // The label belongs to the day it was bought, with its later correction; the fee stays today.
    await kit.prisma.shippingLabel.update({
      where: { id: out.id },
      data: { boughtAt: new Date(Date.now() - 2 * DAY) },
    });
    expect(await rowOf(carrierZone.id)).toMatchObject({
      outboundFeesMinor: String(part.shippingMinor),
      labelCostMinor: String(label.costMinor),
      labels: 1,
    });
    expect(await rowOf(carrierZone.id, day(-2), day(-1))).toMatchObject({
      outboundFeesMinor: '0',
      labelCostMinor: String(out.costMinor + 75n),
      labels: 1,
    });

    // Our own staff: fees only.
    const own = await kit.place([{ item: await kit.offer('Cup', { dallas: 5 }), qty: 1 }]);
    const [box] = await kit.boxesOf(own.partId);
    const ownZone = randomUUID();
    await intoZone(own.partId, ownZone, 'Texas');
    await kit.pack(own.partId);
    await kit.pickup(box!.id);
    await kit.deliver(own, box!.id);
    expect(await rowOf(ownZone)).toMatchObject({
      zoneName: 'Texas',
      labelCostMinor: null,
      labels: null,
      marginMinor: null,
    });

    // Every movement of the two ledger accounts is in the report.
    const moved = async (code: string) => {
      const [row] = await kit.prisma.$queryRaw<{ minor: bigint }[]>`
        SELECT coalesce(sum(e."debit_minor" - e."credit_minor"), 0)::bigint AS "minor"
        FROM "ledger"."entry" e JOIN "ledger"."account" a ON a."id" = e."account_id"
        WHERE a."code" = ${code}`;
      return row!.minor;
    };
    // Other tests of this database date some labels in the future.
    const year = await costs.report({ from: day(-335), to: day(30) });
    const { total } = year;
    expect(BigInt(total.outboundFeesMinor) + BigInt(total.returnFeesMinor)).toBe(
      -(await moved('shipping_revenue')),
    );
    expect(BigInt(total.labelCostMinor)).toBe(await moved('carrier_cost_expense'));
    const sum = (pick: (r: (typeof year.rows)[number]) => string | null) =>
      year.rows.reduce((s, r) => s + BigInt(pick(r) ?? 0), 0n);
    expect(sum((r) => r.outboundFeesMinor)).toBe(BigInt(total.outboundFeesMinor));
    expect(sum((r) => r.labelCostMinor)).toBe(BigInt(total.labelCostMinor));

    const csv = (await costs.csv({ from: today, to: today })).split('\r\n');
    expect(csv[0]).toBe('zone,way,outboundFees,returnFees,labelCost,labels,feesMinusCost');
    expect(csv.find((l) => l.startsWith('Texas,'))).toMatch(/^Texas,,\d+\.\d{2},0\.00,,,$/);
    expect(csv.at(-2)).toMatch(/^Total,,/);
  });
});
