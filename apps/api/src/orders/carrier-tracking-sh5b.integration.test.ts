import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, Role, type Actor } from '@shopnetic/auth';
import { adminLabelListQuerySchema } from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import {
  FakeCarrierProvider,
  processTrackingEvent,
  recordTrackingEvents,
  requestLabel,
  type LabelContext,
} from '@shopnetic/payments';
import { LabelOperationsService } from '../payment/label-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LabelsAdminService } from '../shipping/labels-admin.service.js';
import { createBoxesKit, type BoxesKit } from './boxes-test-kit.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
const SIZE = { weightG: 900, lengthMm: 300, widthMm: 200, heightMm: 100 };
type Status = 'PRE_TRANSIT' | 'TRANSIT' | 'DELIVERED' | 'RETURNED' | 'FAILURE' | 'UNKNOWN';

describe.skipIf(!hasDb)('carrier tracking on the order pages, plan/50 SH5b (integration)', () => {
  let kit: BoxesKit;
  let ctx: LabelContext;
  let staffActor: Actor;
  let adminLabels: LabelsAdminService;

  beforeAll(async () => {
    kit = await createBoxesKit('itest-sh5b');
    ctx = {
      prisma: kit.prisma,
      provider: kit.provider,
      logger: quiet,
      carrier: new FakeCarrierProvider(),
      sender: { email: 'labels@shopnetic.test', phone: '+15550100100' },
      files: { put: async () => undefined, remove: async () => undefined },
    };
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

  async function carrierOrderWithLabel() {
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
    const out = await requestLabel(ctx, {
      parcelId: box.id,
      size: SIZE,
      actor: { type: 'seller', accountId: kit.seller.accountId },
    });
    expect(out.status).toBe('bought');
    const label = await kit.prisma.shippingLabel.findUniqueOrThrow({ where: { id: out.labelId } });
    return { ...o, boxId: box.id, label };
  }

  async function scan(
    trackingNo: string,
    status: Status,
    eventAt: Date,
    city: string | null = null,
  ): Promise<void> {
    const [rec] = await recordTrackingEvents(kit.prisma, {
      provider: 'fake',
      source: 'webhook',
      events: [
        {
          eventRef: `evt_${randomUUID()}`,
          trackingNo,
          status,
          substatus: status === 'FAILURE' ? 'Damaged' : null,
          eventAt: eventAt.toISOString(),
          place: { city, state: city ? 'TX' : null, country: city ? 'US' : null },
          isTest: true,
        },
      ],
    });
    if (!rec) throw new Error('event not stored');
    await processTrackingEvent(ctx, rec.id, eventAt);
  }

  const adminBox = async (orderId: string) =>
    (await kit.adminOrders.get(orderId)).parcels[0]?.boxes[0];

  it('buyer, seller and admin answers list the scans newest first with the six fields only', async () => {
    const o = await carrierOrderWithLabel();
    const trackingNo = o.label.trackingNo ?? '';
    const t0 = Date.now() - 6 * 3_600_000;
    await scan(trackingNo, 'PRE_TRANSIT', new Date(t0));
    await scan(trackingNo, 'TRANSIT', new Date(t0 + 3_600_000), 'Austin');
    await scan(trackingNo, 'FAILURE', new Date(t0 + 2 * 3_600_000), 'Dallas');

    const buyer = await kit.buyerOrders.getMyOrderByNumber(o.buyerId, o.order.orderNumber);
    const events = buyer.subOrders[0]?.boxes[0]?.trackingEvents ?? [];
    expect(events.map((e) => e.status)).toEqual(['FAILURE', 'TRANSIT', 'PRE_TRANSIT']);
    expect(events[1]).toMatchObject({ city: 'Austin', state: 'TX', country: 'US' });
    expect(events[2]).toMatchObject({ city: null, state: null, country: null });
    for (const ev of events) {
      expect(Object.keys(ev).sort()).toEqual([
        'city',
        'country',
        'state',
        'status',
        'substatus',
        'time',
      ]);
    }
    // No street, name, phone or raw reference reaches the page.
    expect(JSON.stringify(events)).not.toMatch(/line1|1 Main|phone|eventRef|evt_|\+1555/);

    const seller = await kit.sellerOrders.get(kit.seller, o.partId);
    expect(seller.boxes[0]?.trackingEvents.map((e) => e.status)).toEqual([
      'FAILURE',
      'TRANSIT',
      'PRE_TRANSIT',
    ]);
    const box = await adminBox(o.order.id);
    expect(box?.trackingEvents.length).toBe(3);
    expect(box?.attentionReason).toBe('carrier_problem');
    expect(box?.canMarkLost).toBe(true);
  });

  it('every worked scan writes a live re-read event, also when the box status does not change', async () => {
    const o = await carrierOrderWithLabel();
    const count = () =>
      kit.prisma.orderOutbox.count({
        where: { aggregateId: o.partId, eventType: DomainEvent.SUBORDER_TRACKING_UPDATED },
      });
    expect(await count()).toBe(0);
    await scan(o.label.trackingNo ?? '', 'PRE_TRANSIT', new Date(Date.now() - 60_000));
    expect(await kit.statusOf(o.partId)).not.toBe('picked_up');
    expect(await count()).toBe(1);
    const row = await kit.prisma.orderOutbox.findFirstOrThrow({
      where: { aggregateId: o.partId, eventType: DomainEvent.SUBORDER_TRACKING_UPDATED },
    });
    expect(row.payload).toEqual({ subOrderId: o.partId, parcelId: o.boxId });
  });

  it('the tracking link is shown only when it is https', async () => {
    const o = await carrierOrderWithLabel();
    const link = async () =>
      (await kit.buyerOrders.getMyOrderByNumber(o.buyerId, o.order.orderNumber)).subOrders[0]
        ?.boxes[0]?.trackingUrl;
    for (const [url, shown] of [
      ['https://track.example.com/1Z', 'https://track.example.com/1Z'],
      ['http://track.example.com/1Z', null],
      ['javascript:alert(1)', null],
      ['not a url', null],
    ] as const) {
      await kit.prisma.shippingLabel.update({
        where: { id: o.label.id },
        data: { trackingUrl: url },
      });
      expect(await link()).toBe(shown);
    }
  });

  it('the reason filter, Mark as checked and Lost by carrier change what the admin order page shows', async () => {
    const problem = await carrierOrderWithLabel();
    await scan(problem.label.trackingNo ?? '', 'FAILURE', new Date(Date.now() - 60_000));
    const idle = await carrierOrderWithLabel();
    await kit.prisma.shippingLabel.update({
      where: { id: idle.label.id },
      data: { boughtAt: new Date(Date.now() - 8 * 86_400_000) },
    });

    const filtered = await adminLabels.list(
      adminLabelListQuerySchema.parse({ attentionReason: 'carrier_problem' }),
    );
    const ids = filtered.items.map((r) => r.id);
    expect(ids).toContain(problem.label.id);
    expect(ids).not.toContain(idle.label.id);
    expect(filtered.items.every((r) => r.attentionReason === 'carrier_problem')).toBe(true);
    const noScan = await adminLabels.list(
      adminLabelListQuerySchema.parse({ attentionReason: 'no_scan' }),
    );
    expect(noScan.items.map((r) => r.id)).toContain(idle.label.id);

    await adminLabels.markChecked(problem.label.id, { note: 'checked with carrier' }, staffActor);
    expect((await adminBox(problem.order.id))?.attentionReason).toBeNull();

    const before = await adminBox(problem.order.id);
    await expect(
      adminLabels.lostByCarrier(
        problem.boxId,
        { note: 'lost', expectedUpdatedAt: '2020-01-01T00:00:00.000Z' },
        staffActor,
      ),
    ).rejects.toMatchObject({ status: 409 });
    await adminLabels.lostByCarrier(
      problem.boxId,
      { note: 'lost in transit', expectedUpdatedAt: before?.updatedAt ?? '' },
      staffActor,
    );
    const after = await adminBox(problem.order.id);
    expect(after?.status).toBe('cancelled');
    expect(after?.canMarkLost).toBe(false);
  });
});
