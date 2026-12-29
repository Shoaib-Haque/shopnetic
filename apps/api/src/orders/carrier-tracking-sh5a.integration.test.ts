import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { adminLabelListQuerySchema } from '@shopnetic/contracts';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { DomainEvent } from '@shopnetic/events';
import {
  FakeCarrierProvider,
  accountBalance,
  findDailyTrackingCheckLabels,
  ledgerAccounts,
  processTrackingEvent,
  recordTrackingEvents,
  remindNoScanLabels,
  requestLabel,
  startBoxBack,
  type LabelContext,
} from '@shopnetic/payments';
import { sweepEscrowRelease } from '../../../workers/src/orders/escrow-release-sweeper.js';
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

  it('waits for the seller part before it takes the label, like every label change (RV-23)', async () => {
    const { partId, boxId, label } = await carrierOrderWithLabel();
    let job: Promise<unknown> = Promise.resolve();
    // Someone changes a label of this part (void, cancel, lost): part first, then its labels.
    await kit.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${partId}::uuid FOR UPDATE`;
      job = sendAndProcess(label.trackingNo!, 'TRANSIT', new Date('2026-12-18T10:00:00.000Z'));
      await new Promise((r) => setTimeout(r, 600));
      // The waiting job must not hold the label: that is the deadlock.
      await tx.$queryRaw`SELECT "id" FROM "shipping"."label" WHERE "sub_order_id" = ${partId}::uuid FOR UPDATE NOWAIT`;
    });
    await job;
    const box = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: boxId } });
    expect(box.status).toBe('picked_up');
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
        (e) =>
          e.account.code === ledgerAccounts.sellerAvailable(kit.sellerId).code &&
          e.creditMinor === dr,
      ),
    ).toBe(true);
  });

  it('H1: sellerAvailable gained from lostByCarrier equals delivered + released (1-box and 2-box)', async () => {
    const availCode = ledgerAccounts.sellerAvailable(kit.sellerId).code;
    const availBalance = async (): Promise<bigint> => {
      const b = await accountBalance(kit.prisma, availCode);
      return b.creditMinor - b.debitMinor;
    };

    // Parcels the tests above delivered are past their release day by now: not part of the gain.
    await sweepEscrowRelease({ prisma: kit.prisma, logger: quiet, now: new Date() });

    // 1-box control: delivered + escrow release vs lostByCarrier
    const offer1 = await kit.offer('Mug', { dallas: 10 });
    const ctrlOrd = await kit.place([{ item: offer1, qty: 1 }], 'card', 'pm_card_visa');
    await kit.prisma.subOrder.update({ where: { id: ctrlOrd.partId }, data: { way: 'carrier' } });
    await kit.prisma.parcel.updateMany({
      where: { subOrderId: ctrlOrd.partId },
      data: { way: 'carrier' },
    });
    const ctrlBox = await kit.prisma.parcel.findFirstOrThrow({
      where: { subOrderId: ctrlOrd.partId },
    });
    const ctrlLblOut = await requestLabel(ctx, {
      parcelId: ctrlBox.id,
      size: SIZE,
      actor: sellerActor,
    });
    const ctrlLbl = await kit.prisma.shippingLabel.findUniqueOrThrow({
      where: { id: ctrlLblOut.labelId },
    });
    const deliveredAt = new Date(Date.now() - 10 * 86_400_000);
    await sendAndProcess(ctrlLbl.trackingNo!, 'DELIVERED', deliveredAt);

    const beforeCtrlRelease = await availBalance();
    await sweepEscrowRelease({
      prisma: kit.prisma,
      logger: quiet,
      now: new Date(),
    });
    const afterCtrlRelease = await availBalance();
    const deliveredGain = afterCtrlRelease - beforeCtrlRelease;
    expect(deliveredGain).toBeGreaterThan(0n);

    // Identical 1-box lost order -> sellerAvailable increases by exact same deliveredGain
    const lostOrd = await kit.place([{ item: offer1, qty: 1 }], 'card', 'pm_card_visa');
    await kit.prisma.subOrder.update({ where: { id: lostOrd.partId }, data: { way: 'carrier' } });
    await kit.prisma.parcel.updateMany({
      where: { subOrderId: lostOrd.partId },
      data: { way: 'carrier' },
    });
    const lostBox = await kit.prisma.parcel.findFirstOrThrow({
      where: { subOrderId: lostOrd.partId },
    });
    await requestLabel(ctx, { parcelId: lostBox.id, size: SIZE, actor: sellerActor });
    const freshLostBox = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: lostBox.id } });

    const beforeLost = await availBalance();
    await adminLabels.lostByCarrier(
      freshLostBox.id,
      { note: 'Lost in transit', expectedUpdatedAt: freshLostBox.updatedAt.toISOString() },
      staffActor,
    );
    const afterLost = await availBalance();
    expect(afterLost - beforeLost).toBe(deliveredGain);

    // 2-box control: both delivered + released vs box 1 lost + box 2 delivered + released
    const dallasItem = await kit.offer('A', { dallas: 5 });
    const renoItem = await kit.offer('B', { reno: 5 });
    const twoBoxCtrl = await kit.place(
      [
        { item: dallasItem, qty: 1 },
        { item: renoItem, qty: 1 },
      ],
      'card',
      'pm_card_visa',
    );
    await kit.prisma.subOrder.update({
      where: { id: twoBoxCtrl.partId },
      data: { way: 'carrier' },
    });
    await kit.prisma.parcel.updateMany({
      where: { subOrderId: twoBoxCtrl.partId },
      data: { way: 'carrier' },
    });
    const ctrlBoxes = await kit.prisma.parcel.findMany({
      where: { subOrderId: twoBoxCtrl.partId },
      orderBy: { boxNo: 'asc' },
    });
    for (const b of ctrlBoxes) {
      const lOut = await requestLabel(ctx, { parcelId: b.id, size: SIZE, actor: sellerActor });
      const l = await kit.prisma.shippingLabel.findUniqueOrThrow({ where: { id: lOut.labelId } });
      await sendAndProcess(l.trackingNo!, 'DELIVERED', deliveredAt);
    }
    const beforeTwoCtrl = await availBalance();
    await sweepEscrowRelease({ prisma: kit.prisma, logger: quiet, now: new Date() });
    const twoBoxGain = (await availBalance()) - beforeTwoCtrl;

    // 2-box lost + delivered
    const twoBoxSplit = await kit.place(
      [
        { item: dallasItem, qty: 1 },
        { item: renoItem, qty: 1 },
      ],
      'card',
      'pm_card_visa',
    );
    await kit.prisma.subOrder.update({
      where: { id: twoBoxSplit.partId },
      data: { way: 'carrier' },
    });
    await kit.prisma.parcel.updateMany({
      where: { subOrderId: twoBoxSplit.partId },
      data: { way: 'carrier' },
    });
    const splitBoxes = await kit.prisma.parcel.findMany({
      where: { subOrderId: twoBoxSplit.partId },
      orderBy: { boxNo: 'asc' },
    });
    const b1 = splitBoxes[0]!;
    const b2 = splitBoxes[1]!;
    await requestLabel(ctx, { parcelId: b1.id, size: SIZE, actor: sellerActor });
    const b2LblOut = await requestLabel(ctx, { parcelId: b2.id, size: SIZE, actor: sellerActor });
    const b2Lbl = await kit.prisma.shippingLabel.findUniqueOrThrow({
      where: { id: b2LblOut.labelId },
    });

    const beforeSplit = await availBalance();
    const freshB1 = await kit.prisma.parcel.findUniqueOrThrow({ where: { id: b1.id } });
    await adminLabels.lostByCarrier(
      freshB1.id,
      { note: 'Box 1 lost', expectedUpdatedAt: freshB1.updatedAt.toISOString() },
      staffActor,
    );
    await sendAndProcess(b2Lbl.trackingNo!, 'DELIVERED', deliveredAt);
    await sweepEscrowRelease({ prisma: kit.prisma, logger: quiet, now: new Date() });
    const splitGain = (await availBalance()) - beforeSplit;
    expect(splitGain).toBe(twoBoxGain);
  });

  it('M1/M2/L1/L2/L3: late older event keeps DELIVERED, daily job re-queues stale unprocessed, markChecked clears reason, FAILURE after DELIVERED ignored', async () => {
    // M1: DELIVERED at 14:00 then older TRANSIT at 10:00 -> trackingStatus remains DELIVERED
    const m1 = await carrierOrderWithLabel();
    const t14 = new Date('2026-12-18T14:00:00.000Z');
    const t10 = new Date('2026-12-18T10:00:00.000Z');
    await sendAndProcess(m1.label.trackingNo!, 'DELIVERED', t14);
    await sendAndProcess(m1.label.trackingNo!, 'TRANSIT', t10);
    const m1Label = await kit.prisma.shippingLabel.findUniqueOrThrow({
      where: { id: m1.label.id },
    });
    expect(m1Label.trackingStatus).toBe('DELIVERED');
    expect(m1Label.lastEventAt?.toISOString()).toBe(t14.toISOString());

    // L3: FAILURE after DELIVERED must not flag the label or emit SUBORDER_CARRIER_PROBLEM
    await sendAndProcess(m1.label.trackingNo!, 'FAILURE', new Date('2026-12-18T15:00:00.000Z'));
    const m1AfterFail = await kit.prisma.shippingLabel.findUniqueOrThrow({
      where: { id: m1.label.id },
    });
    expect(m1AfterFail.failureCode).toBeNull();
    expect(
      await kit.prisma.orderOutbox.count({
        where: { aggregateId: m1.partId, eventType: DomainEvent.SUBORDER_CARRIER_PROBLEM },
      }),
    ).toBe(0);

    // M2: unprocessed tracking_event older than 10 minutes is re-queued by sweepCarrierLabelsDaily
    const staleRef = `stale_${randomUUID().slice(0, 8)}`;
    const staleEv = await kit.prisma.trackingEvent.create({
      data: {
        provider: 'fake',
        eventRef: staleRef,
        labelId: m1.label.id,
        trackingNo: m1.label.trackingNo!,
        status: 'PRE_TRANSIT',
        eventAt: t10,
        source: 'webhook',
        receivedAt: new Date(Date.now() - 15 * 60_000),
      },
    });
    const requeued: string[] = [];
    const dailyRes = await sweepCarrierLabelsDaily(ctx, new Date(), async (job) => {
      requeued.push(job.trackingEventId);
    });
    expect(dailyRes.trackingRequeued).toBeGreaterThanOrEqual(1);
    expect(requeued).toContain(staleEv.id);
    await kit.prisma.trackingEvent.update({
      where: { id: staleEv.id },
      data: { processedAt: new Date() },
    });

    // L1 + L2: FAILURE sets carrier_problem in single-source SQL list; markChecked clears it and audits
    const l1 = await carrierOrderWithLabel();
    await sendAndProcess(l1.label.trackingNo!, 'FAILURE', new Date('2026-12-18T15:00:00.000Z'));
    const beforeCheck = await adminLabels.list(
      adminLabelListQuerySchema.parse({ attention: 'true', limit: 50 }),
    );
    expect(beforeCheck.items.find((i) => i.id === l1.label.id)?.attentionReason).toBe(
      'carrier_problem',
    );
    const checked = await adminLabels.markChecked(
      l1.label.id,
      { note: 'Carrier confirmed false alarm' },
      staffActor,
    );
    expect(checked).toEqual({ labelId: l1.label.id, clearedReason: 'carrier_problem' });
    const afterCheck = await adminLabels.list(
      adminLabelListQuerySchema.parse({ attention: 'true', limit: 50 }),
    );
    expect(afterCheck.items.some((i) => i.id === l1.label.id)).toBe(false);
    const audit = await kit.prisma.auditEvent.findFirst({
      where: { action: 'shipping.label_checked', targetId: l1.label.id },
    });
    expect(audit).not.toBeNull();
  });
});
