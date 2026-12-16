import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { resolveZone, zonePrice } from '@shopnetic/contracts';
import { getPrismaClient, Prisma, type ParcelStatus, type SubOrderStatus } from '@shopnetic/db';
import { calculateShipping } from './shipping-price.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

type Tx = Prisma.TransactionClient;
class Rollback extends Error {}

/** Every test runs in a transaction that is undone, so it leaves no rows in the database. */
async function undone(run: (tx: Tx) => Promise<void>): Promise<void> {
  await getPrismaClient()
    .$transaction(async (tx) => {
      await run(tx);
      throw new Rollback();
    })
    .catch((err: unknown) => {
      if (!(err instanceof Rollback)) throw err;
    });
}

/** The deferred check normally runs at commit. */
const checkNow = (tx: Tx) => tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
const fill = (tx: Tx) => tx.$executeRaw`SELECT "orders"."fill_boxes_from_sub_orders"()`;

interface Taken {
  stockId: string;
  qty: number;
  status?: 'held' | 'committed' | 'released';
}

/** An offer with stock in two warehouses. */
async function shop(tx: Tx) {
  const sellerId = randomUUID();
  const offer = await tx.offer.create({
    data: {
      sellerId,
      variantId: randomUUID(),
      priceMinor: 2500n,
      currency: 'USD',
    },
  });
  const places = [];
  for (const name of ['Dallas', 'Reno']) {
    const warehouse = await tx.warehouse.create({
      data: { sellerId, name, isDefault: name === 'Dallas', address: {} },
    });
    const stock = await tx.stock.create({
      data: { offerId: offer.id, warehouseId: warehouse.id, onHand: 10 },
    });
    places.push({ warehouseId: warehouse.id, stockId: stock.id });
  }
  const [dallas, reno] = places;
  if (!dallas || !reno) throw new Error('no warehouses');
  return { sellerId, offerId: offer.id, dallas, reno };
}

type Shop = Awaited<ReturnType<typeof shop>>;

async function part(
  tx: Tx,
  s: Shop,
  o: { qty: number; taken?: Taken[]; status?: SubOrderStatus; box?: boolean },
) {
  const sessionId = randomUUID();
  const at = new Date('2026-12-01T10:00:00.000Z');
  const order = await tx.order.create({
    data: {
      orderNumber: `SH0-${randomUUID().slice(0, 20)}`,
      accountId: randomUUID(),
      checkoutSessionId: sessionId,
      idempotencyKey: randomUUID(),
      itemsSubtotalMinor: 2500n,
      shippingTotalMinor: 0n,
      taxTotalMinor: 0n,
      grandTotalMinor: 2500n,
      shippingAddress: {},
    },
  });
  const sub = await tx.subOrder.create({
    data: {
      orderId: order.id,
      sellerId: s.sellerId,
      sellerNameSnapshot: 'SH0',
      status: o.status ?? 'packed',
      itemsSubtotalMinor: 2500n,
      shippingMinor: 0n,
      taxMinor: 0n,
      totalMinor: 2500n,
      shipBy: at,
      packedAt: at,
    },
  });
  const line = await tx.orderLine.create({
    data: {
      subOrderId: sub.id,
      offerId: s.offerId,
      variantId: randomUUID(),
      productId: randomUUID(),
      titleSnapshot: { en: 'SH0' },
      qty: o.qty,
      unitPriceMinor: 2500n,
      lineTotalMinor: 2500n,
      taxMinor: 0n,
    },
  });
  for (const t of o.taken ?? []) {
    await tx.stockReservation.create({
      data: {
        sessionId,
        offerId: s.offerId,
        stockId: t.stockId,
        qty: t.qty,
        status: t.status ?? 'committed',
        expiresAt: at,
      },
    });
  }
  if (o.box !== false) await tx.parcel.create({ data: { subOrderId: sub.id } });
  return { subOrderId: sub.id, lineId: line.id, at };
}

async function box(tx: Tx, subOrderId: string) {
  const parcel = await tx.parcel.findUniqueOrThrow({
    where: { subOrderId },
    include: { lines: { orderBy: { qty: 'desc' }, select: { qty: true, stockId: true } } },
  });
  return parcel;
}

describe.skipIf(!hasDb)('Shipping SH0 tables (integration)', () => {
  it('the rest zone costs what checkout charges today, for any weight and amount', async () => {
    const prisma = getPrismaClient();
    const zones = await prisma.shippingZone.findMany({ where: { archivedAt: null } });
    const rest = resolveZone({ state: 'NY', postalCode: '10001' }, zones);
    const price = await prisma.platformShipping.findUniqueOrThrow({ where: { id: 1 } });
    expect(rest).toMatchObject({ isRest: true, delivers: true, way: 'own_staff' });
    expect(price.defaultWeightG).toBe(500);
    for (const items of [0n, 1n, 4999n, 5000n, 5001n, 1_000_000n]) {
      for (const weight of [0, 999, 1001, 50_000]) {
        expect(zonePrice(rest, weight, items).feeMinor).toBe(calculateShipping(price, items));
      }
    }
  });

  it.each([
    ['a second rest zone', { isRest: true }],
    ['a zone without an area', {}],
    ['a rest zone with a state', { isRest: true, states: ['TX'] }],
    ['a state in lower case', { states: ['tx'] }],
    ['a 2-digit ZIP beginning', { zipPrefixes: ['75'] }],
    ['days the wrong way round', { states: ['TX'], daysMin: 4, daysMax: 3 }],
  ])('the database refuses %s', async (_name, patch) => {
    await undone(async (tx) => {
      await expect(
        tx.shippingZone.create({
          data: { name: 'Z', baseFeeMinor: 1n, daysMin: 1, daysMax: 2, ...patch },
        }),
      ).rejects.toThrow();
    });
  });

  it('fills a box from one warehouse, with the dates of its seller part', async () => {
    await undone(async (tx) => {
      const s = await shop(tx);
      const p = await part(tx, s, { qty: 2, taken: [{ stockId: s.reno.stockId, qty: 2 }] });
      await fill(tx);
      await checkNow(tx);
      expect(await box(tx, p.subOrderId)).toMatchObject({
        boxNo: 1,
        status: 'packed',
        way: 'own_staff',
        warehouseId: s.reno.warehouseId,
        packBy: p.at,
        packedAt: p.at,
        pickedUpAt: null,
        lines: [{ qty: 2, stockId: s.reno.stockId }],
      });
    });
  });

  it('keeps both stock rows of a line from two warehouses, and then names no warehouse', async () => {
    await undone(async (tx) => {
      const s = await shop(tx);
      const p = await part(tx, s, {
        qty: 3,
        taken: [
          { stockId: s.dallas.stockId, qty: 1 },
          { stockId: s.reno.stockId, qty: 2 },
        ],
      });
      await fill(tx);
      await checkNow(tx);
      const b = await box(tx, p.subOrderId);
      expect(b.warehouseId).toBeNull();
      expect(b.lines).toEqual([
        { qty: 2, stockId: s.reno.stockId },
        { qty: 1, stockId: s.dallas.stockId },
      ]);
    });
  });

  it('ignores an expired hold of the same checkout, and reads released stock of a cancelled part', async () => {
    await undone(async (tx) => {
      const s = await shop(tx);
      const reheld = await part(tx, s, {
        qty: 2,
        taken: [
          { stockId: s.dallas.stockId, qty: 2, status: 'released' },
          { stockId: s.reno.stockId, qty: 2 },
        ],
      });
      const cancelled = await part(tx, s, {
        qty: 1,
        status: 'cancelled',
        taken: [{ stockId: s.dallas.stockId, qty: 1, status: 'released' }],
      });
      await fill(tx);
      await checkNow(tx);
      expect((await box(tx, reheld.subOrderId)).lines).toEqual([
        { qty: 2, stockId: s.reno.stockId },
      ]);
      expect(await box(tx, cancelled.subOrderId)).toMatchObject({
        status: 'cancelled',
        lines: [{ qty: 1, stockId: s.dallas.stockId }],
      });
    });
  });

  it('puts a line in whole, without a stock row, when its reservations do not add up', async () => {
    await undone(async (tx) => {
      const s = await shop(tx);
      const p = await part(tx, s, { qty: 3, taken: [{ stockId: s.dallas.stockId, qty: 2 }] });
      const none = await part(tx, s, { qty: 1 });
      await fill(tx);
      await checkNow(tx);
      for (const [id, qty] of [
        [p.subOrderId, 3],
        [none.subOrderId, 1],
      ] as const) {
        expect(await box(tx, id)).toMatchObject({
          warehouseId: null,
          lines: [{ qty, stockId: null }],
        });
      }
    });
  });

  it('can run again: the status follows the seller part and nothing is added twice', async () => {
    await undone(async (tx) => {
      const s = await shop(tx);
      const p = await part(tx, s, { qty: 1, taken: [{ stockId: s.dallas.stockId, qty: 1 }] });
      const open = await part(tx, s, { qty: 1, box: false, status: 'confirmed' });
      const steps: [SubOrderStatus, ParcelStatus][] = [
        ['packed', 'packed'],
        ['picked_up', 'picked_up'],
        ['returning', 'returning'],
        ['delivered', 'delivered'],
      ];
      for (const [status, expected] of steps) {
        await tx.subOrder.update({ where: { id: p.subOrderId }, data: { status } });
        await fill(tx);
        const b = await box(tx, p.subOrderId);
        expect([b.status, b.lines.length]).toEqual([expected, 1]);
      }
      await checkNow(tx);
      expect(await tx.parcel.count({ where: { subOrderId: open.subOrderId } })).toBe(0);
    });
  });

  it.each([
    ['too few units', 1],
    ['too many units', 3],
  ])('the check at commit refuses %s in the boxes', async (_name, qty) => {
    await undone(async (tx) => {
      const p = await part(tx, await shop(tx), { qty: 2 });
      const b = await box(tx, p.subOrderId);
      // The row itself is fine until the end of the transaction, so a split can move units.
      await tx.parcelLine.create({ data: { parcelId: b.id, orderLineId: p.lineId, qty } });
      await expect(checkNow(tx)).rejects.toThrow(/do not add up/);
    });
  });

  it('the check at commit refuses items in the box of another seller part', async () => {
    await undone(async (tx) => {
      const s = await shop(tx);
      const a = await part(tx, s, { qty: 1 });
      const other = await box(tx, (await part(tx, s, { qty: 1 })).subOrderId);
      await tx.parcelLine.create({ data: { parcelId: other.id, orderLineId: a.lineId, qty: 1 } });
      await expect(checkNow(tx)).rejects.toThrow(/another seller part/);
    });
  });

  it('the check runs by itself at commit, and an order with boxes can still be deleted', async () => {
    const prisma = getPrismaClient();
    const orderIds: string[] = [];
    try {
      const made = await prisma.$transaction(async (tx) => {
        const p = await part(tx, noShop, { qty: 2 });
        const { orderId } = await tx.subOrder.findUniqueOrThrow({ where: { id: p.subOrderId } });
        orderIds.push(orderId);
        return { ...p, orderId, parcelId: (await box(tx, p.subOrderId)).id };
      });
      const put = (qty: number) =>
        prisma.parcelLine.create({
          data: { parcelId: made.parcelId, orderLineId: made.lineId, qty },
        });
      await expect(put(1)).rejects.toThrow(/do not add up/);
      expect(await prisma.parcelLine.count({ where: { parcelId: made.parcelId } })).toBe(0);
      await put(2);
      await prisma.order.delete({ where: { id: made.orderId } });
      expect(await prisma.parcelLine.count({ where: { parcelId: made.parcelId } })).toBe(0);
    } finally {
      if (orderIds.length > 0) await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    }
  });
});

/** Orders keep ids only, so a committed test order needs no real seller or offer. */
const noShop: Shop = {
  sellerId: randomUUID(),
  offerId: randomUUID(),
  dallas: { warehouseId: randomUUID(), stockId: randomUUID() },
  reno: { warehouseId: randomUUID(), stockId: randomUUID() },
};
