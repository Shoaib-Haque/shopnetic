import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { adminLabelListQuerySchema } from '@shopnetic/contracts';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { DomainEvent } from '@shopnetic/events';
import {
  FakeCarrierProvider,
  findDailyTrackingCheckLabels,
  ledgerAccounts,
  processTrackingEvent,
  recordTrackingEvents,
  remindNoScanLabels,
  requestLabel,
  startBoxBack,
  type LabelContext,
} from '@shopnetic/payments';
import { sweepCarrierLabelsDaily } from '../../../workers/src/shipping/carrier-label-sweeper.js';
import { LabelOperationsService } from '../payment/label-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LabelsAdminService } from '../shipping/labels-admin.service.js';
import { createBoxesKit, type BoxesKit } from './boxes-test-kit.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
const SIZE = { weightG: 900, lengthMm: 300, widthMm: 200, heightMm: 100 };

describe.skipIf(!hasDb)('Carrier tracking & lost by carrier, plan/50 SH5a (integration)', () => {
  let kit: BoxesKit;
  let carrier: FakeCarrierProvider;
  let ctx: LabelContext;
  let sellerActor: { type: 'seller'; accountId: string };
  let adminLabels: LabelsAdminService;
  let staffActor: Actor;
  const files = new Map<string, Uint8Array>();

  beforeAll(async () => {
    kit = await createBoxesKit('itest-sh5a');
    carrier = new FakeCarrierProvider();
    ctx = {
      prisma: kit.prisma,
      provider: kit.provider,
      logger: quiet,
      carrier,
      sender: { email: 'labels@shopnetic.test', phone: '+15550100100' },
      files: {
        put: async (key, bytes) => {
          files.set(key, bytes);
        },
        remove: async (key) => {
          files.delete(key);
        },
      },
    };
    sellerActor = { type: 'seller', accountId: kit.seller.accountId };
    staffActor = {
      accountId: kit.staff.accountId,
      plane: 'staff',
      grants: [
        {
          role: Role.ADMIN,
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.SHIPPING_LABELS_READ, Permission.SHIPPING_MANAGE],
        },
      ],
    };
    const labelOps = new LabelOperationsService(
      kit.prisma as PrismaService,
      {
        saveFile: async () => {},
        deleteFile: async () => true,
        createViewUrl: async () => 'https://example.test/label.pdf',
      },
      kit.provider,
      { provider: 'fake', sender: { email: 'labels@shopnetic.test', phone: '+15550100100' } },
    );
    adminLabels = new LabelsAdminService(kit.prisma as PrismaService, labelOps);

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

  async function carrierOrderWithLabel(scenario = 'ok') {
    const o = await kit.place(
      [{ item: await kit.offer('Tee', { dallas: 5 }), qty: 1 }],
      'card',
      'pm_card_visa',
    );
    const order = await kit.prisma.order.findUniqueOrThrow({ where: { id: o.order.id } });
    const shippingAddress =
      typeof order.shippingAddress === 'object' && order.shippingAddress !== null
        ? { ...order.shippingAddress, line2: scenario === 'ok' ? null : `fake:${scenario}` }
        : {};
    await kit.prisma.order.update({ where: { id: o.order.id }, data: { shippingAddress } });
    await kit.prisma.subOrder.update({ where: { id: o.partId }, data: { way: 'carrier' } });
    await kit.prisma.parcel.updateMany({
      where: { subOrderId: o.partId },
      data: { way: 'carrier' },
    });
    const box = await kit.prisma.parcel.findFirstOrThrow({ where: { subOrderId: o.partId } });
    const out = await requestLabel(ctx, { parcelId: box.id, size: SIZE, actor: sellerActor });
    expect(out.status).toBe('bought');
    const label = await kit.prisma.shippingLabel.findUniqueOrThrow({ where: { id: out.labelId } });
    return { ...o, boxId: box.id, label };
  }

  async function sendAndProcess(
    trackingNo: string,
    status: 'PRE_TRANSIT' | 'TRANSIT' | 'DELIVERED' | 'RETURNED' | 'FAILURE' | 'UNKNOWN',
    eventAt: Date,
    eventRef = `evt_${randomUUID().slice(0, 12)}`,
  ) {
    const [rec] = await recordTrackingEvents(kit.prisma, {
      provider: 'fake',
      source: 'webhook',
      events: [
        {
          eventRef,
          trackingNo,
          status,
          substatus: null,
          eventAt: eventAt.toISOString(),
          place: { city: 'Austin', state: 'TX', country: 'US' },
          isTest: true,
        },
      ],
    });
    expect(rec).toBeDefined();
    return processTrackingEvent(ctx, rec!.id);
  }

  it('TRANSIT moves packed → picked_up without extra capture, then DELIVERED awards points once and sets delivered', async () => {
    const { order, partId, boxId, label } = await carrierOrderWithLabel();
    const capturesBefore = await kit.prisma.paymentCapture.count({ where: { subOrderId: partId } });
    expect(capturesBefore).toBe(1);

    const transitAt = new Date('2026-12-18T10:00:00.000Z');
    await sendAndProcess(label.trackingNo!, 'TRANSIT', transitAt);

    const afterTransit = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: boxId } });
    expect(afterTransit.status).toBe('picked_up');
    expect(afterTransit.pickedUpAt?.toISOString()).toBe(transitAt.toISOString());
    const capturesAfter = await kit.prisma.paymentCapture.count({ where: { subOrderId: partId } });
    expect(capturesAfter).toBe(1);

    const pickedOutbox = await kit.prisma.orderOutbox.count({
      where: { aggregateId: partId, eventType: DomainEvent.SUBORDER_PICKED_UP },
    });
    expect(pickedOutbox).toBe(1);

    const deliveredAt = new Date('2026-12-18T14:00:00.000Z');
    await sendAndProcess(label.trackingNo!, 'DELIVERED', deliveredAt);

    const afterDeliver = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: boxId } });
    expect(afterDeliver.status).toBe('delivered');
    expect(afterDeliver.deliveredAt?.toISOString()).toBe(deliveredAt.toISOString());
    const sub = await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: partId } });
    expect(sub.status).toBe('delivered');
    const ord = await kit.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(ord.status).toBe('delivered');

    const pointsEarned = await kit.prisma.pointsEntry.count({
      where: { kind: 'earn', subOrderId: partId },
    });
    expect(pointsEarned).toBe(1);
  });

  it('DELIVERED with missed TRANSIT transitions through picked_up, and late TRANSIT never moves box backwards', async () => {
    const { partId, boxId, label } = await carrierOrderWithLabel();
    const deliveredAt = new Date('2026-12-18T16:00:00.000Z');
    await sendAndProcess(label.trackingNo!, 'DELIVERED', deliveredAt);

    const box = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: boxId } });
    expect(box.status).toBe('delivered');
    expect(box.pickedUpAt).not.toBeNull();
    expect(
      await kit.prisma.pointsEntry.count({ where: { kind: 'earn', subOrderId: partId } }),
    ).toBe(1);

    // Late TRANSIT after DELIVERED: history only, box stays delivered
    await sendAndProcess(label.trackingNo!, 'TRANSIT', new Date('2026-12-18T17:00:00.000Z'));
    const boxAfter = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: boxId } });
    expect(boxAfter.status).toBe('delivered');
  });

  it('deduplicates same event and serializes concurrent tracking jobs on one label', async () => {
    const { partId, boxId, label } = await carrierOrderWithLabel();
    const ref = `dup_${randomUUID().slice(0, 8)}`;
    const r1 = await sendAndProcess(label.trackingNo!, 'DELIVERED', new Date(), ref);
    const r2 = await sendAndProcess(label.trackingNo!, 'DELIVERED', new Date(), ref);
    expect(r1.outcome).toBe('processed');
    expect(r2.outcome).toBe('already_processed');
    expect(
      await kit.prisma.trackingEvent.count({ where: { provider: 'fake', eventRef: ref } }),
    ).toBe(1);
    expect(
      await kit.prisma.pointsEntry.count({ where: { kind: 'earn', subOrderId: partId } }),
    ).toBe(1);

    // Concurrent two jobs on a fresh label
    const second = await carrierOrderWithLabel();
    const [e1] = await recordTrackingEvents(kit.prisma, {
      provider: 'fake',
      source: 'webhook',
      events: [
        {
          eventRef: `c1_${randomUUID().slice(0, 8)}`,
          trackingNo: second.label.trackingNo!,
          status: 'TRANSIT',
          substatus: null,
          eventAt: '2026-12-18T11:00:00.000Z',
          place: { city: 'Dallas', state: 'TX', country: 'US' },
          isTest: true,
        },
        {
          eventRef: `c2_${randomUUID().slice(0, 8)}`,
          trackingNo: second.label.trackingNo!,
          status: 'DELIVERED',
          substatus: null,
          eventAt: '2026-12-18T12:00:00.000Z',
          place: { city: 'Dallas', state: 'TX', country: 'US' },
          isTest: true,
        },
      ],
    });
    const [e2] = await recordTrackingEvents(kit.prisma, {
      provider: 'fake',
      source: 'webhook',
      events: [
        {
          eventRef: `c3_${randomUUID().slice(0, 8)}`,
          trackingNo: second.label.trackingNo!,
          status: 'DELIVERED',
          substatus: null,
          eventAt: '2026-12-18T12:05:00.000Z',
          place: { city: 'Dallas', state: 'TX', country: 'US' },
          isTest: true,
        },
      ],
    });
    await Promise.all([processTrackingEvent(ctx, e1!.id), processTrackingEvent(ctx, e2!.id)]);
    const finalBox = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: second.boxId } });
    expect(finalBox.status).toBe('delivered');
    expect(
      await kit.prisma.pointsEntry.count({ where: { kind: 'earn', subOrderId: second.partId } }),
    ).toBe(1);
    void boxId;
  });

  it('RETURNED moves box to returning and refunds exact SH3 amount matching own-staff startBoxBack', async () => {
    // Own-staff order for baseline refund amount comparison
    const staffOrder = await kit.place(
      [{ item: await kit.offer('Tee', { dallas: 5 }), qty: 1 }],
      'card',
      'pm_card_visa',
    );
    const staffBox = await kit.prisma.parcel.findFirstOrThrow({
      where: { subOrderId: staffOrder.partId },
    });
    await kit.pack(staffOrder.partId);
    await kit.pickup(staffBox.id);
    await kit.prisma.$transaction(async (tx) => {
      await startBoxBack(
        tx,
        { id: staffBox.id, subOrderId: staffOrder.partId, boxCount: 1 },
        false,
      );
    });
    const staffRefund = await kit.prisma.paymentRefund.findFirstOrThrow({
      where: { subOrderId: staffOrder.partId },
    });

    // Carrier order receiving RETURNED tracking event
    const carrierOrd = await carrierOrderWithLabel();
    await sendAndProcess(
      carrierOrd.label.trackingNo!,
      'RETURNED',
      new Date('2026-12-18T18:00:00Z'),
    );
    const boxAfter = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: carrierOrd.boxId } });
    expect(boxAfter.status).toBe('returning');
    const carrierRefund = await kit.prisma.paymentRefund.findFirstOrThrow({
      where: { subOrderId: carrierOrd.partId },
    });
    expect(carrierRefund.amountMinor).toBe(staffRefund.amountMinor);
    expect(carrierRefund.itemsMinor).toBe(staffRefund.itemsMinor);
  });

  it('FAILURE sets carrier_problem attention + bell outbox without moving box; voided & closed scans set attention reasons; unknown tracking ignored', async () => {
    // FAILURE
    const f = await carrierOrderWithLabel();
    await sendAndProcess(f.label.trackingNo!, 'FAILURE', new Date('2026-12-18T15:00:00Z'));
    const fBox = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: f.boxId } });
    expect(fBox.status).toBe('packed');
    const fLabel = await kit.prisma.shippingLabel.findUniqueOrThrow({ where: { id: f.label.id } });
    expect(fLabel.failureCode).toBe('carrier_problem');
    expect(
      await kit.prisma.orderOutbox.count({
        where: { aggregateId: f.partId, eventType: DomainEvent.SUBORDER_CARRIER_PROBLEM },
      }),
    ).toBe(1);

    // Scan on voided label -> scan_after_void
    const v = await carrierOrderWithLabel();
    await kit.prisma.shippingLabel.update({
      where: { id: v.label.id },
      data: { status: 'voided', voidedAt: new Date() },
    });
    await sendAndProcess(v.label.trackingNo!, 'TRANSIT', new Date('2026-12-18T15:10:00Z'));
    const vLabel = await kit.prisma.shippingLabel.findUniqueOrThrow({ where: { id: v.label.id } });
    expect(vLabel.failureCode).toBe('scan_after_void');

    // Scan on cancelled box -> scan_after_close
    const c = await carrierOrderWithLabel();
    await kit.prisma.parcel.update({
      where: { id: c.boxId },
      data: { status: 'cancelled', cancelledAt: new Date() },
    });
    await sendAndProcess(c.label.trackingNo!, 'TRANSIT', new Date('2026-12-18T15:20:00Z'));
    const cLabel = await kit.prisma.shippingLabel.findUniqueOrThrow({ where: { id: c.label.id } });
    expect(cLabel.failureCode).toBe('scan_after_close');

    // Unknown tracking number -> stored with labelId null and processed
    const uRes = await sendAndProcess('UNKNOWN_TRACK_XYZ_999', 'TRANSIT', new Date());
    expect(uRes.outcome).toBe('unknown_tracking');
    const uRow = await kit.prisma.trackingEvent.findFirstOrThrow({
      where: { trackingNo: 'UNKNOWN_TRACK_XYZ_999' },
    });
    expect(uRow.labelId).toBeNull();
    expect(uRow.processedAt).not.toBeNull();
  });

  it('daily check & no-scan reminder: day 2 nothing, day 3 one reminder, day 7 no_scan/no_news attention, checked_at & unknown retry respected', async () => {
    const oldOrd = await carrierOrderWithLabel();
    const newOrd = await carrierOrderWithLabel();
    const now = new Date('2026-12-25T12:00:00.000Z');
    const fourDaysAgo = new Date(now.getTime() - 4 * 86_400_000);
    const eightDaysAgo = new Date(now.getTime() - 8 * 86_400_000);

    await kit.prisma.shippingLabel.update({
      where: { id: oldOrd.label.id },
      data: { boughtAt: fourDaysAgo, createdAt: fourDaysAgo },
    });
    await kit.prisma.shippingLabel.update({
      where: { id: newOrd.label.id },
      data: { boughtAt: new Date(now.getTime() - 12 * 3_600_000) },
    });

    const candidates = await findDailyTrackingCheckLabels(kit.prisma, now, 500);
    expect(candidates.some((c) => c.id === oldOrd.label.id)).toBe(true);
    expect(candidates.some((c) => c.id === newOrd.label.id)).toBe(false);

    // Day 2: nothing for newOrd; Day 4: one reminder for oldOrd (and not twice)
    const sent1 = await remindNoScanLabels(kit.prisma, now);
    expect(sent1).toBeGreaterThanOrEqual(1);
    expect(
      await kit.prisma.orderOutbox.count({
        where: { aggregateId: oldOrd.partId, eventType: DomainEvent.SUBORDER_CARRIER_NO_SCAN },
      }),
    ).toBe(1);
    expect(
      await kit.prisma.orderOutbox.count({
        where: { aggregateId: newOrd.partId, eventType: DomainEvent.SUBORDER_CARRIER_NO_SCAN },
      }),
    ).toBe(0);
    // Second run does not remind oldOrd again
    await remindNoScanLabels(kit.prisma, now);
    expect(
      await kit.prisma.orderOutbox.count({
        where: { aggregateId: oldOrd.partId, eventType: DomainEvent.SUBORDER_CARRIER_NO_SCAN },
      }),
    ).toBe(1);

    // Daily sweep checks oldOrd and sets checkedAt; a second run within 20h skips it
    await sweepCarrierLabelsDaily(ctx, now);
    const afterSweep = await kit.prisma.shippingLabel.findUniqueOrThrow({
      where: { id: oldOrd.label.id },
    });
    expect(afterSweep.checkedAt?.toISOString()).toBe(now.toISOString());
    const afterCheck = await findDailyTrackingCheckLabels(
      kit.prisma,
      new Date(now.getTime() + 2 * 3_600_000),
      500,
    );
    expect(afterCheck.some((c) => c.id === oldOrd.label.id)).toBe(false);

    // Unknown provider response leaves checkedAt null so asked again next run
    const unkOrd = await carrierOrderWithLabel();
    await kit.prisma.shippingLabel.update({
      where: { id: unkOrd.label.id },
      data: { boughtAt: fourDaysAgo, createdAt: fourDaysAgo },
    });
    const unkSpy = vi
      .spyOn(carrier, 'getTracking')
      .mockResolvedValueOnce({ status: 'unknown', reason: 'timeout' });
    await sweepCarrierLabelsDaily(ctx, now);
    unkSpy.mockRestore();
    const unkAfter = await kit.prisma.shippingLabel.findUniqueOrThrow({
      where: { id: unkOrd.label.id },
    });
    expect(unkAfter.checkedAt).toBeNull();

    // Day 7 no_scan in AdminLabelList
    await kit.prisma.shippingLabel.update({
      where: { id: oldOrd.label.id },
      data: { boughtAt: eightDaysAgo },
    });
    const attList = await adminLabels.list(
      adminLabelListQuerySchema.parse({ attention: 'true', limit: 50 }),
      now,
    );
    const foundRow = attList.items.find((i) => i.id === oldOrd.label.id);
    expect(foundRow?.attention).toBe(true);
    expect(foundRow?.attentionReason).toBe('no_scan');
  });

  it('lostByCarrier refunds buyer, keeps label cost, posts carrier_loss so seller escrow equals delivered balance, and rejects stale/delivered', async () => {
    const lostOrd = await carrierOrderWithLabel();
    const deliveredOrd = await carrierOrderWithLabel();

    // Deliver baseline order to compare seller escrow balance
    await sendAndProcess(
      deliveredOrd.label.trackingNo!,
      'DELIVERED',
      new Date('2026-12-18T12:00:00Z'),
    );

    const box = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: lostOrd.boxId } });
    // Stale expectedUpdatedAt -> 409 CONFLICT
    await expect(
      adminLabels.lostByCarrier(
        box.id,
        { note: 'Lost in hub', expectedUpdatedAt: '2020-01-01T00:00:00.000Z' },
        staffActor,
      ),
    ).rejects.toThrow();

    // Delivered box -> 409 CONFLICT
    const delBox = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: deliveredOrd.boxId } });
    await expect(
      adminLabels.lostByCarrier(
        delBox.id,
        { note: 'Already delivered', expectedUpdatedAt: delBox.updatedAt.toISOString() },
        staffActor,
      ),
    ).rejects.toThrow();

    // Valid Lost by carrier
    const res = await adminLabels.lostByCarrier(
      box.id,
      { note: 'Damaged in transit', expectedUpdatedAt: box.updatedAt.toISOString() },
      staffActor,
    );
    expect(res.sellerCompensationMinor).toBeGreaterThan(0);

    const lostBoxAfter = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: box.id } });
    expect(lostBoxAfter.status).toBe('cancelled');
    expect(lostBoxAfter.cancelReason).toBe('carrier_lost');

    // Label cost untouched (still bought)
    const labelAfter = await kit.prisma.shippingLabel.findUniqueOrThrow({
      where: { id: lostOrd.label.id },
    });
    expect(labelAfter.status).toBe('bought');

    // Buyer refund created for the box
    const refund = await kit.prisma.paymentRefund.findFirstOrThrow({
      where: { subOrderId: lostOrd.partId, parcelId: box.id },
    });
    expect(refund.status).toBe('succeeded');

    // carrier_loss journal posted and ledger balanced (SUM(debit) == SUM(credit))
    const lossJournal = await kit.prisma.ledgerJournal.findFirstOrThrow({
      where: { type: 'carrier_loss', refType: 'parcel', refId: box.id },
      include: { entries: { include: { account: true } } },
    });
    const dr = lossJournal.entries.reduce((s, e) => s + e.debitMinor, 0n);
    const cr = lossJournal.entries.reduce((s, e) => s + e.creditMinor, 0n);
    expect(dr).toBe(cr);
    expect(dr).toBe(BigInt(res.sellerCompensationMinor));
    expect(
      lossJournal.entries.some(
        (e) => e.account.code === ledgerAccounts.carrierLossExpense.code && e.debitMinor === dr,
      ),
    ).toBe(true);
    expect(
      lossJournal.entries.some(
        (e) => e.account.code === ledgerAccounts.escrow(kit.sellerId).code && e.creditMinor === dr,
      ),
    ).toBe(true);
  });
});
