import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { adminParcelListQuerySchema } from '@shopnetic/contracts';
import {
  DEFAULT_PLATFORM_LEGAL,
  FakePaymentProvider,
  accountBalance,
  computeDayRollup,
  issueDocument,
  runRefund,
} from '@shopnetic/payments';
import type { Actor } from '@shopnetic/auth';
import { sweepOrderDeadlines } from '../../../workers/src/orders/order-deadline-sweeper.js';
import { LedgerReadService } from '../ledger/ledger-read.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { createBoxesKit, type BoxesKit } from './boxes-test-kit.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const meta = {};
const DAY_MS = 86_400_000;
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

/**
 * One box cancelled, sent back, refunded or split (plan/50 SH3). Tee and Mug cost $20.00 each,
 * commission is 10 %, tax 8.25 %.
 */
describe.skipIf(!hasDb)('Boxes, plan/50 SH3 (integration)', () => {
  let kit: BoxesKit;
  let refundProvider: FakePaymentProvider;

  beforeAll(async () => {
    kit = await createBoxesKit('itest-sh3');
    refundProvider = new FakePaymentProvider();
  });
  afterAll(() => kit.close());

  type Placed = Awaited<ReturnType<BoxesKit['two']>>;

  async function boxIds(partId: string): Promise<[string, string]> {
    const [a, b] = await kit.boxesOf(partId);
    if (!a || !b) throw new Error('two boxes expected');
    return [a.id, b.id];
  }
  /** Two boxes, the first one with delivery. */
  async function firstLeft() {
    const o = await kit.two();
    const [first, second] = await boxIds(o.partId);
    await kit.pack(o.partId, first);
    await kit.pickup(first);
    return { o, first, second };
  }
  async function firstDelivered() {
    const made = await firstLeft();
    await kit.deliver(made.o, made.first);
    return made;
  }
  const stampOf = async (partId: string) =>
    (await kit.sellerOrders.get(kit.seller, partId)).updatedAt;
  const sellerCancel = async (partId: string, boxId: string, reason: 'damaged' | 'cannot_fulfil') =>
    kit.sellerOrders.cancel(
      kit.seller,
      partId,
      { expectedUpdatedAt: await stampOf(partId), reason, boxId },
      meta,
    );
  const buyerOf = (o: Placed): Actor => ({
    accountId: o.buyerId,
    plane: 'marketplace',
    grants: [],
  });
  const buyerView = async (o: Placed) => {
    const part = (await kit.buyerOrders.getMyOrderByNumber(o.buyerId, o.order.orderNumber))
      .subOrders[0];
    if (!part) throw new Error('no seller part');
    return part;
  };
  /** The API does not wait for the bank; the test does. */
  async function settled(boxId: string) {
    for (let i = 0; i < 50; i++) {
      const row = await kit.prisma.paymentRefund.findUnique({
        where: { parcelId: boxId },
        include: { lines: true },
      });
      if (row?.status === 'succeeded') return row;
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error(`refund of box ${boxId} not done`);
  }
  const onHand = async (boxId: string) => {
    const lines = await kit.prisma.parcelLine.findMany({ where: { parcelId: boxId } });
    const stocks = await kit.prisma.stock.findMany({
      where: { id: { in: lines.flatMap((l) => l.stockId ?? []) } },
      orderBy: { id: 'asc' },
    });
    return stocks.map((s) => s.onHand);
  };
  const fail = async (boxId: string, attemptNo: number, reason: 'refused' | 'nobody_home') => {
    // Between two visits there are four hours.
    await kit.prisma.deliveryAttempt.updateMany({
      where: { parcelId: boxId },
      data: { createdAt: new Date(Date.now() - DAY_MS) },
    });
    await kit.delivery.attemptFailed(kit.staff, boxId, { attemptNo, reason }, meta);
  };

  it('before the first box left there is no cancel of one box', async () => {
    const o = await kit.two();
    const [first] = await boxIds(o.partId);
    expect((await buyerView(o)).boxes.map((b) => b.canCancel)).toEqual([false, false]);
    await expect(sellerCancel(o.partId, first, 'cannot_fulfil')).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
      status: 409,
    });
    expect(await kit.prisma.paymentRefund.count({ where: { subOrderId: o.partId } })).toBe(0);
  });

  it('C3: the second box cancelled after the first arrived: only its items, whole commission back', async () => {
    const { o, second } = await firstDelivered();
    const before = await onHand(second);
    const view = await sellerCancel(o.partId, second, 'cannot_fulfil');
    expect(view.status).toBe('delivered');
    expect(view.boxes[1]).toMatchObject({ status: 'cancelled', cancelReason: 'cannot_fulfil' });
    const refund = await settled(second);
    // One mug: $20.00 + 8.25 % tax; shipping stays.
    expect(refund).toMatchObject({
      reason: 'box',
      amountMinor: 2165n,
      itemsMinor: 2000n,
      itemTaxMinor: 165n,
      shippingMinor: 0n,
      commissionBackMinor: 200n,
    });
    expect(refund.lines.map((l) => [l.qty, l.itemsMinor, l.taxMinor])).toEqual([[1, 2000n, 165n]]);
    expect(await onHand(second)).toEqual(before.map((n) => n + 1));
    expect(await kit.statusOf(o.partId)).toEqual(['delivered', 'delivered']);
    // Points for the two tees that arrived: $40.
    const points = await kit.prisma.pointsEntry.findMany({
      where: { subOrderId: o.partId, kind: 'earn' },
    });
    expect(points.map((p) => p.points)).toEqual([40]);
    const part = await buyerView(o);
    expect(part.refund).toBeNull();
    expect(part.boxes[1]?.refund).toEqual({ amountMinor: 2165, done: true, walletMinor: 0 });
    const events = await kit.prisma.orderOutbox.findMany({ where: { aggregateId: o.partId } });
    expect(events.map((e) => e.eventType)).toContain('suborder.box_cancelled');
    expect(events.map((e) => e.eventType)).not.toContain('suborder.cancelled');
    // Twice is refused, and nothing more goes back.
    await expect(sellerCancel(o.partId, second, 'cannot_fulfil')).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
  });

  it('a damaged box does not go back to stock', async () => {
    const { o, second } = await firstLeft();
    const before = await onHand(second);
    await sellerCancel(o.partId, second, 'damaged');
    expect(await onHand(second)).toEqual(before);
    expect(await kit.statusOf(o.partId)).toEqual(['shipped', 'picked_up']);
  });

  it('C4: the buyer can cancel just the box that is late', async () => {
    const { o, second } = await firstDelivered();
    const cancel = async () =>
      kit.buyerOrders.cancelMySubOrder(
        buyerOf(o),
        o.order.orderNumber,
        o.partId,
        { expectedUpdatedAt: (await buyerView(o)).updatedAt, reason: 'late', boxId: second },
        meta,
      );
    expect((await buyerView(o)).boxes[1]).toMatchObject({ canCancel: false, late: false });
    await expect(cancel()).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    await kit.prisma.parcel.update({
      where: { id: second },
      data: { packBy: new Date(Date.now() - 1000) },
    });
    expect((await buyerView(o)).boxes[1]).toMatchObject({ canCancel: true, late: true });
    await cancel();
    expect((await settled(second)).amountMinor).toBe(2165n);
    expect((await buyerView(o)).boxes[1]).toMatchObject({ cancelledBy: 'buyer' });
  });

  it('C5: a box that fails three times goes back: only its items; stock after "received"', async () => {
    const { o, second } = await firstDelivered();
    await kit.pack(o.partId, second);
    await kit.pickup(second);
    for (const n of [1, 2, 3]) await fail(second, n, 'nobody_home');
    expect((await settled(second)).amountMinor).toBe(2165n);
    // What arrived is done; the box itself is still to be received by the seller.
    expect(await kit.statusOf(o.partId)).toEqual(['delivered', 'delivered']);
    const before = await onHand(second);
    const back = await kit.sellerOrders.receivedBack(
      kit.seller,
      o.partId,
      { expectedUpdatedAt: await stampOf(o.partId), condition: 'ok', boxId: second },
      meta,
    );
    expect(back.boxes[1]?.status).toBe('returned');
    expect(back.status).toBe('delivered');
    expect(await onHand(second)).toEqual(before.map((n) => n + 1));
  });

  it('no box arrived: the last one takes the shipping fee back too, and all adds up', async () => {
    const { o, first, second } = await firstLeft();
    await sellerCancel(o.partId, second, 'cannot_fulfil');
    const one = await settled(second);
    for (const n of [1, 2, 3]) await fail(first, n, 'nobody_home');
    const two = await settled(first);
    const part = await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: o.partId } });
    expect(one.shippingMinor).toBe(0n);
    expect(two.shippingMinor).toBe(part.shippingMinor);
    expect(one.amountMinor + two.amountMinor).toBe(part.totalMinor);
    expect(one.commissionBackMinor + two.commissionBackMinor).toBe(part.commissionMinor);
    expect(await kit.statusOf(o.partId)).toEqual(['shipped', 'returning']);
    expect(
      await kit.prisma.pointsEntry.count({ where: { subOrderId: o.partId, kind: 'earn' } }),
    ).toBe(0);
  });

  it('a refused box keeps the shipping fee, also when no other box arrived', async () => {
    const { o, first, second } = await firstLeft();
    await fail(first, 1, 'refused');
    await sellerCancel(o.partId, second, 'cannot_fulfil');
    const refunds = [await settled(first), await settled(second)];
    expect(refunds.map((r) => r.shippingMinor)).toEqual([0n, 0n]);
  });

  it('an admin sends both boxes back: one refund each, together the whole price', async () => {
    const o = await kit.two();
    const [first, second] = await boxIds(o.partId);
    await kit.pack(o.partId);
    await kit.pickup(first);
    await kit.pickup(second);
    await kit.adminOrders.sendBack(
      kit.staff,
      o.partId,
      { expectedUpdatedAt: await stampOf(o.partId), reason: 'other', note: 'van broke' },
      meta,
    );
    const sum = (await settled(first)).amountMinor + (await settled(second)).amountMinor;
    const part = await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: o.partId } });
    expect(sum).toBe(part.totalMinor);
    expect(part.status).toBe('returning');
  });

  it('the ledger: escrow keeps what the seller earned for what arrived', async () => {
    const escrow = async () => {
      const b = await accountBalance(kit.prisma, `escrow:${kit.sellerId}`);
      return b.creditMinor - b.debitMinor;
    };
    const before = await escrow();
    const { o, second } = await firstDelivered();
    await sellerCancel(o.partId, second, 'cannot_fulfil');
    await settled(second);
    // Two tees less 10 %.
    expect((await escrow()) - before).toBe(3600n);
    const unequal = await kit.prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM (
        SELECT "journal_id" FROM "ledger"."entry" GROUP BY "journal_id"
        HAVING sum("debit_minor") <> sum("credit_minor")
      ) x`;
    expect(Number(unequal[0]?.n)).toBe(0);
  });

  describe('send the rest later', () => {
    const split = async (partId: string, boxId: string, items: { lineId: string; qty: number }[]) =>
      kit.sellerOrders.split(
        kit.seller,
        partId,
        { expectedUpdatedAt: await stampOf(partId), boxId, items },
        meta,
      );
    const three = async () => {
      const o = await kit.place([{ item: await kit.offer('Tee', { dallas: 5 }), qty: 3 }]);
      const [box] = await kit.boxesOf(o.partId);
      const lineId = box?.lines[0]?.orderLineId;
      if (!box || !lineId) throw new Error('one box expected');
      return { o, boxId: box.id, lineId, packBy: box.packBy };
    };

    it('C1: one of three units gets a box of its own, five days later', async () => {
      const { o, boxId, lineId, packBy } = await three();
      const view = await split(o.partId, boxId, [{ lineId, qty: 1 }]);
      expect(view.boxes.map((b) => [b.boxNo, b.status, b.items[0]?.qty, b.canSplit])).toEqual([
        [1, 'waiting', 2, true],
        [2, 'waiting', 1, false],
      ]);
      expect(view.boxes[1]?.packBy).toBe(
        new Date((packBy?.getTime() ?? 0) + 5 * DAY_MS).toISOString(),
      );
      const later = await kit.prisma.orderOutbox.findMany({
        where: { aggregateId: o.partId, eventType: 'suborder.box_split' },
      });
      expect(later).toHaveLength(1);
      // The seller is asked for the first box first.
      expect(view.shipBy).toBe(packBy?.toISOString());
      await kit.pack(o.partId, boxId);
      await kit.pickup(boxId);
      expect((await kit.sellerOrders.get(kit.seller, o.partId)).shipBy).toBe(view.boxes[1]?.packBy);
    });

    it('not all units, not more than there are, not twice, not an old screen', async () => {
      const { o, boxId, lineId } = await three();
      for (const qty of [3, 4]) {
        await expect(split(o.partId, boxId, [{ lineId, qty }])).rejects.toMatchObject({
          status: 422,
        });
      }
      const old = await stampOf(o.partId);
      const view = await split(o.partId, boxId, [{ lineId, qty: 2 }]);
      await expect(
        split(o.partId, view.boxes[1]?.id ?? '', [{ lineId, qty: 1 }]),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
      await expect(
        kit.sellerOrders.split(
          kit.seller,
          o.partId,
          { expectedUpdatedAt: old, boxId, items: [{ lineId, qty: 1 }] },
          meta,
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('C2: not for cash on delivery and not for a packed box', async () => {
      const cod = await kit.place([{ item: await kit.offer('Tee', { dallas: 5 }), qty: 3 }], 'cod');
      const codView = await kit.sellerOrders.get(kit.seller, cod.partId);
      expect(codView.boxes[0]?.canSplit).toBe(false);
      const { o, boxId, lineId } = await three();
      await kit.pack(o.partId);
      await expect(split(o.partId, boxId, [{ lineId, qty: 1 }])).rejects.toMatchObject({
        code: 'INVALID_TRANSITION',
      });
    });

    it('without the shipments permission it is refused', async () => {
      const { o, boxId, lineId } = await three();
      const [grant] = kit.seller.grants;
      if (!grant) throw new Error('no grant');
      const actor: Actor = {
        ...kit.seller,
        grants: [{ ...grant, permissions: grant.permissions.slice(0, 1) }],
      };
      await expect(
        kit.sellerOrders.split(
          actor,
          o.partId,
          {
            expectedUpdatedAt: await stampOf(o.partId),
            boxId,
            items: [{ lineId, qty: 1 }],
          },
          meta,
        ),
      ).rejects.toThrow();
    });
  });

  it('SH-P7: a box never packed is cancelled and refunded by the job, with its own reminder', async () => {
    const { o, second } = await firstDelivered();
    const sweep = (now: Date) =>
      sweepOrderDeadlines({
        prisma: kit.prisma,
        provider: refundProvider,
        logger: quiet,
        startAt: null,
        now,
      });
    const reminders = () =>
      kit.prisma.orderOutbox.findMany({
        where: { aggregateId: o.partId, eventType: 'suborder.ship_by_reminder' },
      });
    const packBy = new Date('2030-03-10T12:00:00Z');
    await kit.prisma.parcel.update({ where: { id: second }, data: { packBy } });
    await sweep(new Date('2030-03-10T08:00:00Z'));
    await sweep(new Date('2030-03-10T09:00:00Z'));
    expect((await reminders()).map((r) => r.payload)).toEqual([
      expect.objectContaining({ kind: 'today', parcelId: second }),
    ]);
    await sweep(new Date('2030-03-16T12:00:00Z'));
    expect((await kit.boxesOf(o.partId))[1]?.status).toBe('waiting');
    await sweep(new Date('2030-03-17T12:30:00Z'));
    expect((await kit.boxesOf(o.partId))[1]).toMatchObject({
      status: 'cancelled',
      cancelledBy: 'system',
      cancelReason: 'late',
    });
    expect((await settled(second)).amountMinor).toBe(2165n);
  });

  it('a refund the bank refuses: the admin sees the box and asks again', async () => {
    const items = [
      { item: await kit.offer('Tee', { dallas: 5 }), qty: 2 },
      { item: await kit.offer('Mug', { reno: 5 }), qty: 1 },
    ];
    const o = await kit.place(items, 'card', 'pm_card_refundFail');
    const [first, second] = await boxIds(o.partId);
    await kit.pack(o.partId, first);
    await kit.pickup(first);
    await sellerCancel(o.partId, second, 'damaged');
    const row = () => kit.prisma.paymentRefund.findUniqueOrThrow({ where: { parcelId: second } });
    for (let i = 0; i < 50 && (await row()).status === 'pending'; i++) {
      await new Promise((r) => setTimeout(r, 40));
    }
    expect((await row()).status).toBe('failed');
    // For the buyer it is still on its way.
    expect((await buyerView(o)).boxes[1]?.refund).toMatchObject({ done: false });
    const list = await kit.adminDeliveries.list(
      adminParcelListQuerySchema.parse({ view: 'attention', limit: 50 }),
    );
    expect(list.data.map((d) => d.id)).toContain(second);
    const box = (await kit.adminOrders.get(o.order.id)).parcels[0]?.boxes[1];
    expect(box?.refundFailed).toBe(true);
    const { idempotencyKey } = await row();
    // A retry that never starts leaves no audit row (RV-63).
    const retried = (targetId: string, action: string) =>
      kit.prisma.auditEvent.count({ where: { targetId, action } });
    vi.spyOn(kit.payments, 'boxRefund').mockRejectedValueOnce(new Error('refund is pending'));
    await expect(kit.adminDeliveries.retryRefund(kit.staff, second, meta)).rejects.toThrow();
    expect(await retried(o.partId, 'orders.refund_retried')).toBe(0);
    await kit.adminDeliveries.retryRefund(kit.staff, second, meta);
    const again = await row();
    expect(again.tryNo).toBe(2);
    expect(again.idempotencyKey).not.toBe(idempotencyKey);
    expect(again.amountMinor).toBe(2165n);
    expect(await retried(o.partId, 'orders.refund_retried')).toBe(1);

    // The same for the refund of a return.
    await kit.deliver(o, first);
    const [line] = (await kit.boxesOf(o.partId))[0]?.lines ?? [];
    const ret = await kit.returns.createBuyerReturn(o.buyerId, o.order.orderNumber, o.partId, {
      subOrderId: o.partId,
      resolution: 'refund',
      lines: [
        { orderLineId: line?.orderLineId ?? '', qty: 1, reason: 'no_longer_needed', photos: [] },
      ],
    });
    await kit.prisma.paymentRefund.update({ where: { id: again.id }, data: { status: 'failed' } });
    await kit.prisma.returnRequest.update({
      where: { id: ret.id },
      data: { refundId: again.id },
    });
    const start = vi.spyOn(kit.payments, 'returnRefund');
    start.mockRejectedValueOnce(new Error('refund is pending'));
    const ask = () => kit.returns.retryAdminReturnRefund(kit.staff, ret.returnNumber);
    await expect(ask()).rejects.toThrow();
    expect(await retried(ret.id, 'returns.refund_retried')).toBe(0);
    start.mockImplementationOnce(async (_id, _by, onNewTry) => {
      await kit.prisma.$transaction(async (tx) => onNewTry?.(tx));
      return { status: 'pending' };
    });
    await ask();
    expect(await retried(ret.id, 'returns.refund_retried')).toBe(1);
  });

  it('C6: an item of the box that arrived can go back while the other one is on its way', async () => {
    const { o, second } = await firstDelivered();
    const [tee, mug] = (await kit.boxesOf(o.partId)).map((b) => b.lines[0]?.orderLineId ?? '');
    const ask = (orderLineId: string, qty: number) =>
      kit.returns.createBuyerReturn(o.buyerId, o.order.orderNumber, o.partId, {
        subOrderId: o.partId,
        resolution: 'refund',
        lines: [{ orderLineId, qty, reason: 'no_longer_needed', photos: [] }],
      });
    const before = await buyerView(o);
    expect([before.canReturn, before.returnWindowEndsAt]).toEqual([true, null]);
    await expect(ask(mug ?? '', 1)).rejects.toMatchObject({
      status: 409,
      extra: { reason: 'not_delivered' },
    });
    await expect(ask(tee ?? '', 3)).rejects.toMatchObject({ status: 422 });
    expect((await ask(tee ?? '', 1)).status).toBe('approved');
    // The other box is cancelled: the window starts now.
    await sellerCancel(o.partId, second, 'cannot_fulfil');
    expect((await buyerView(o)).returnWindowEndsAt).not.toBeNull();
  });

  it('the credit note, the report and the ledger page show only the box', async () => {
    const { o, second } = await firstDelivered();
    await sellerCancel(o.partId, second, 'cannot_fulfil');
    const refund = await settled(second);
    const made = await issueDocument(
      {
        prisma: kit.prisma,
        store: { saveFile: async () => true },
        renderPdf: async () => Buffer.from('pdf'),
        platform: DEFAULT_PLATFORM_LEGAL,
        logger: quiet,
      },
      { kind: 'credit_note', refundId: refund.id },
    );
    expect(made.status).toBe('issued');
    const note = await kit.prisma.document.findFirstOrThrow({
      where: { refundId: refund.id },
    });
    expect(note.snapshot).toMatchObject({
      lines: [{ qty: 1, netMinor: -2000, taxMinor: -165 }],
      shipping: { netMinor: 0, taxMinor: 0 },
      totals: { totalMinor: -2165 },
      creditNote: { reason: 'box_not_delivered' },
    });
    const day = await computeDayRollup(kit.prisma, refund.succeededAt ?? new Date());
    const [line] = refund.lines;
    const { variantId } = await kit.prisma.orderLine.findUniqueOrThrow({
      where: { id: line?.orderLineId ?? '' },
    });
    expect(day.products.find((p) => p.variantId === variantId)).toMatchObject({
      refundedUnits: 1,
      refundedItemMinor: 2000n,
    });
    const entries = await new LedgerReadService(kit.prisma as PrismaService).sellerEntries(
      { ...kit.seller },
      { bucket: 'escrow', limit: 50 },
    );
    const back = entries.data.filter((e) => e.refId === refund.id);
    expect(back.length).toBeGreaterThan(0);
    expect(back.every((e) => e.orderNumber === o.order.orderNumber)).toBe(true);
  });

  it('a dispute the buyer wins after a box refund gives back exactly the rest', async () => {
    const { o, second } = await firstDelivered();
    await sellerCancel(o.partId, second, 'cannot_fulfil');
    const one = await settled(second);
    // The way a dispute decision does it.
    const refundRest = async () => {
      const call = await kit.prisma.$transaction((tx) =>
        kit.payments.beginRefund(tx, o.partId, 'full'),
      );
      if (call)
        await runRefund({ prisma: kit.prisma, provider: refundProvider, logger: quiet }, call);
    };
    await refundRest();
    const [first] = await boxIds(o.partId);
    const rest = await settled(first);
    const part = await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: o.partId } });
    expect(one.amountMinor + rest.amountMinor).toBe(part.totalMinor);
    expect(rest.shippingMinor).toBe(part.shippingMinor);
    await expect(refundRest()).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await kit.prisma.paymentRefund.count({ where: { subOrderId: o.partId } })).toBe(2);
  });
});
