import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  adminParcelListQuerySchema,
  deliveryListQuerySchema,
  sellerOrdersListQuerySchema,
} from '@shopnetic/contracts';
import { sweepEscrowRelease } from '../../../workers/src/orders/escrow-release-sweeper.js';
import { createBoxesKit, type BoxesKit } from './boxes-test-kit.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const meta = {};

describe.skipIf(!hasDb)('Boxes, plan/50 SH2 (integration)', () => {
  let kit: BoxesKit;
  let prisma: BoxesKit['prisma'];
  let checkout: BoxesKit['checkout'];
  let sellerOrders: BoxesKit['sellerOrders'];
  let delivery: BoxesKit['delivery'];
  let adminDeliveries: BoxesKit['adminDeliveries'];
  let adminOrders: BoxesKit['adminOrders'];
  let buyerOrders: BoxesKit['buyerOrders'];
  let seller: BoxesKit['seller'];
  let staff: BoxesKit['staff'];
  let dallas: BoxesKit['dallas'];
  let reno: BoxesKit['reno'];
  let offer: BoxesKit['offer'];
  let openCheckout: BoxesKit['openCheckout'];
  let place: BoxesKit['place'];
  let boxesOf: BoxesKit['boxesOf'];
  let statusOf: BoxesKit['statusOf'];
  let pack: BoxesKit['pack'];
  let pickup: BoxesKit['pickup'];
  let deliver: BoxesKit['deliver'];
  let two: BoxesKit['two'];

  beforeAll(async () => {
    kit = await createBoxesKit('itest-sh2');
    ({
      prisma,
      checkout,
      sellerOrders,
      delivery,
      adminDeliveries,
      adminOrders,
      buyerOrders,
      seller,
      staff,
      dallas,
      reno,
      offer,
      openCheckout,
      place,
      boxesOf,
      statusOf,
      pack,
      pickup,
      deliver,
      two,
    } = kit);
  });

  afterAll(() => kit.close());

  it('one warehouse with everything is one box, also when the other has some (SH-P5)', async () => {
    const o = await place([
      { item: await offer('Tee', { dallas: 5, reno: 5 }), qty: 2 },
      { item: await offer('Mug', { reno: 5 }), qty: 1 },
    ]);
    expect(o.view.groups[0]?.boxCount).toBe(1);
    const boxes = await boxesOf(o.partId);
    expect(boxes.map((b) => [b.boxNo, b.warehouseId, b.status, b.lines.length])).toEqual([
      [1, reno, 'waiting', 2],
    ]);
  });

  it('two warehouses are two boxes with one shipping fee, the same before and after the hold', async () => {
    const tee = await offer('Tee', { dallas: 1, reno: 0 });
    const mug = await offer('Mug', { reno: 1 });
    const { buyerId, view } = await openCheckout([
      { item: tee, qty: 1 },
      { item: mug, qty: 1 },
    ]);
    const [before] = view.groups;
    expect(before?.boxCount).toBe(2);
    // The last units: after the hold nothing is free, and it is still two boxes.
    await checkout.holdStock(buyerId, view.id);
    const [after] = (await checkout.getSession(buyerId, view.id)).groups;
    expect([after?.boxCount, after?.shippingMinor]).toEqual([2, before?.shippingMinor]);
  });

  it('a line that no warehouse has whole goes in two boxes, and the units add up', async () => {
    const o = await place([{ item: await offer('Tee', { dallas: 2, reno: 2 }), qty: 3 }]);
    const boxes = await boxesOf(o.partId);
    expect(boxes.map((b) => b.warehouseId)).toEqual([dallas, reno]);
    expect(boxes.flatMap((b) => b.lines).reduce((sum, l) => sum + l.qty, 0)).toBe(3);
  });

  it('too few units anywhere: the checkout says what is left', async () => {
    const { buyerId, view } = await openCheckout([
      { item: await offer('Tee', { dallas: 1, reno: 1 }), qty: 3 },
    ]);
    await expect(checkout.holdStock(buyerId, view.id)).rejects.toMatchObject({
      code: 'STOCK_UNAVAILABLE',
    });
  });

  it('cash on delivery is refused when it takes two boxes (SH-P9)', async () => {
    const { buyerId, view } = await openCheckout([
      { item: await offer('Tee', { dallas: 5 }), qty: 1 },
      { item: await offer('Mug', { reno: 5 }), qty: 1 },
    ]);
    expect(view.cod).toBe('several_boxes');
    await checkout.holdStock(buyerId, view.id);
    const { cod, grandTotalMinor } = await checkout.getSession(buyerId, view.id);
    expect(cod).toBe('several_boxes');
    await expect(
      checkout.placeOrder(buyerId, view.id, randomUUID(), {
        paymentMethodType: 'cod',
        expectedGrandTotalMinor: grandTotalMinor,
      }),
    ).rejects.toMatchObject({ code: 'COD_NOT_AVAILABLE', extra: { cod: 'several_boxes' } });
  });

  it('the whole way of two boxes: one charge, own codes, delivered with the last (B2 to B6)', async () => {
    const o = await two();
    const [first, second] = await boxesOf(o.partId);
    if (!first || !second) throw new Error('two boxes expected');

    // The seller packs one; only that one is for delivery staff.
    const packed = await pack(o.partId, first.id);
    expect(packed.boxes.map((b) => [b.boxNo, b.status, b.warehouseName, b.items.length])).toEqual([
      [1, 'packed', 'Dallas', 1],
      [2, 'waiting', 'Reno', 1],
    ]);
    expect(packed.events.find((e) => e.type === 'packed')?.boxNo).toBe(1);
    expect(await statusOf(o.partId)).toEqual(['placed', 'confirmed']);
    await expect(delivery.get(staff, second.id)).rejects.toMatchObject({ status: 404 });
    expect(await delivery.get(staff, first.id)).toMatchObject({ boxNo: 1, boxCount: 2 });

    // The first pickup charges the card for everything.
    expect((await pickup(first.id)).status).toBe('picked_up');
    const captures = () => prisma.paymentCapture.findMany({ where: { subOrderId: o.partId } });
    expect(await captures()).toMatchObject([{ status: 'succeeded', parcelId: first.id }]);
    expect(await statusOf(o.partId)).toEqual(['partially_shipped', 'picked_up']);

    // It is still work for the seller, and the second box can be packed now.
    const list = await sellerOrders.list(
      seller,
      sellerOrdersListQuerySchema.parse({ tab: 'to_pack', limit: 50 }),
    );
    expect(list.data.map((s) => s.id)).toContain(o.partId);
    await pack(o.partId);
    const places = (await delivery.get(staff, second.id)).pickupPlaces;
    expect(places.map((p) => p.name)).toEqual(['Reno']);

    const journals = () => prisma.ledgerJournal.count({ where: { refId: o.partId } });
    const charged = await journals();
    await pickup(second.id);
    expect(await captures()).toHaveLength(1);
    expect(await journals()).toBe(charged);
    expect(await statusOf(o.partId)).toEqual(['shipped', 'picked_up']);

    // Each box has its own code; the code of the other box does not open it.
    const code1 = await deliver(o, first.id);
    expect(await statusOf(o.partId)).toEqual(['partially_delivered', 'picked_up']);
    const earned = () =>
      prisma.pointsEntry.count({ where: { subOrderId: o.partId, kind: 'earn' } });
    expect(await earned()).toBe(0);
    const view = await buyerOrders.getMyOrderByNumber(o.buyerId, o.order.orderNumber);
    const code2 = view.subOrders[0]?.boxes[1]?.deliveryCode;
    expect(view.subOrders[0]?.boxes[0]?.deliveryCode).toBeNull();
    expect(code2).toMatch(/^\d{6}$/);
    if (code1 !== code2) {
      await expect(
        delivery.deliver(staff, second.id, { receivedBy: 'Jane', code: code1 }, meta),
      ).rejects.toMatchObject({ code: 'CODE_INVALID' });
    }

    // Seven days later the money still waits for the open box (SH-T31).
    const week = new Date(Date.now() + 8 * 86_400_000);
    const logger = { info: () => {}, warn: () => {}, error: () => {} };
    await sweepEscrowRelease({ prisma, logger, now: week });
    const released = () =>
      prisma.ledgerJournal.count({ where: { refId: o.partId, type: 'release' } });
    expect(await released()).toBe(0);

    await deliver(o, second.id);
    expect(await statusOf(o.partId)).toEqual(['delivered', 'delivered']);
    expect(await earned()).toBe(1);
    const part = await prisma.subOrder.findUniqueOrThrow({ where: { id: o.partId } });
    const [, last] = await boxesOf(o.partId);
    expect(part.deliveredAt).toEqual(last?.deliveredAt);
    await sweepEscrowRelease({ prisma, logger, now: week });
    expect(await released()).toBe(1);
  });

  it('two pickups at the same moment charge the card once (SH-T31)', async () => {
    const o = await two();
    await pack(o.partId);
    const [first, second] = await boxesOf(o.partId);
    if (!first || !second) throw new Error('two boxes expected');
    await delivery.take(staff, first.id, meta);
    await delivery.take(staff, second.id, meta);
    const answers = await Promise.allSettled(
      [first, second].map(async (b) => {
        const { parcelCode } = await prisma.parcel.findUniqueOrThrow({ where: { id: b.id } });
        return delivery.pickup(staff, b.id, parcelCode ?? '');
      }),
    );
    // The slower one may be told to wait for the payment, then it works.
    for (const [i, a] of answers.entries()) {
      if (a.status === 'fulfilled') continue;
      expect(a.reason).toMatchObject({ code: 'PAYMENT_PENDING' });
      const box = (await boxesOf(o.partId))[i];
      await delivery.pickup(staff, box?.id ?? '', box?.parcelCode ?? '');
    }
    expect((await boxesOf(o.partId)).map((b) => b.status)).toEqual(['picked_up', 'picked_up']);
    expect(await prisma.paymentCapture.count({ where: { subOrderId: o.partId } })).toBe(1);
    expect(await prisma.ledgerJournal.count({ where: { refId: o.partId, type: 'sale' } })).toBe(1);
  });

  it('a failed try that comes again is fine', async () => {
    const o = await two();
    await pack(o.partId);
    const [first] = await boxesOf(o.partId);
    if (!first) throw new Error('a box expected');
    await pickup(first.id);
    await delivery.attemptFailed(staff, first.id, { attemptNo: 1, reason: 'nobody_home' }, meta);
    expect(await statusOf(o.partId)).toEqual(['partially_shipped', 'picked_up']);
  });

  it('a packed box stops the buyer; before that a cancel closes every box', async () => {
    const o = await two();
    const cancel = async () => {
      const view = await buyerOrders.getMyOrderByNumber(o.buyerId, o.order.orderNumber);
      const part = view.subOrders[0];
      return {
        canCancel: part?.canCancel,
        run: () =>
          buyerOrders.cancelMySubOrder(
            { accountId: o.buyerId, plane: 'marketplace', grants: [] },
            o.order.orderNumber,
            o.partId,
            { expectedUpdatedAt: part?.updatedAt ?? '', reason: 'changed_mind' },
            meta,
          ),
      };
    };
    const other = await two();
    const [box] = await boxesOf(other.partId);
    await pack(other.partId, box?.id);
    const blocked = await buyerOrders.getMyOrderByNumber(other.buyerId, other.order.orderNumber);
    expect(blocked.subOrders[0]).toMatchObject({ status: 'confirmed', canCancel: false });

    const c = await cancel();
    expect(c.canCancel).toBe(true);
    await c.run();
    expect((await boxesOf(o.partId)).map((b) => b.status)).toEqual(['cancelled', 'cancelled']);
    await expect(pack(o.partId)).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('staff lists count boxes; admin sees both with their items', async () => {
    const o = await two();
    await pack(o.partId);
    const ids = (await boxesOf(o.partId)).map((b) => b.id);
    const shown: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await delivery.list(
        staff,
        deliveryListQuerySchema.parse({ view: 'pickup', limit: 50, cursor }),
      );
      shown.push(...page.data.map((p) => p.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(shown).toEqual(expect.arrayContaining(ids));
    expect(new Set(shown).size).toBe(shown.length);

    const waiting: string[] = [];
    do {
      const page = await adminDeliveries.list(
        adminParcelListQuerySchema.parse({ view: 'waiting_pickup', limit: 10, cursor }),
      );
      waiting.push(...page.data.map((p) => p.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(waiting.filter((id) => ids.includes(id)).sort()).toEqual([...ids].sort());
    expect(new Set(waiting).size).toBe(waiting.length);

    const detail = await adminOrders.get(o.order.id);
    expect(detail.parcels[0]?.boxes.map((b) => b.items.map((i) => i.title))).toEqual([
      ['Tee'],
      ['Mug'],
    ]);
  });

  it('one box is given to somebody else without moving the other', async () => {
    const o = await two();
    await pack(o.partId);
    const [first, second] = await boxesOf(o.partId);
    if (!first || !second) throw new Error('two boxes expected');
    await delivery.take(staff, first.id, meta);
    expect((await boxesOf(o.partId)).map((b) => b.assignedTo)).toEqual([staff.accountId, null]);
    await delivery.release(staff, first.id, meta);
    expect((await boxesOf(o.partId)).map((b) => b.assignedTo)).toEqual([null, null]);
  });
});
