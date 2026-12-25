import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import { FakePaymentProvider, ensureBoxes } from '@shopnetic/payments';
import {
  PARCEL_CODE_PATTERN,
  buyerCancelRequestSchema,
  sellerOrderCancelRequestSchema,
  sellerOrderDetailSchema,
  sellerOrdersListQuerySchema,
  type SellerOrderTab,
} from '@shopnetic/contracts';
import { AuditService } from '../audit/audit.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { StockService } from '../inventory/stock.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import type { ApiEnv } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DeliveryCodeService } from './delivery-code.service.js';
import { OrdersService } from './orders.service.js';
import { SellerOrdersService } from './seller-orders.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const meta = {};

describe.skipIf(!hasDb)('Seller orders (integration)', () => {
  let prisma: PrismaClient;
  let provider: FakePaymentProvider;
  let service: SellerOrdersService;
  let buyerOrders: OrdersService;
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const s = (x: string): string => `itest-so-${stamp}-${x}`;
  const orderIds: string[] = [];
  const subIds: string[] = [];

  interface TestSeller {
    id: string;
    accountId: string;
    actor: Actor;
    offerId: string;
    stockId: string;
  }
  let mine: TestSeller;
  let other: TestSeller;
  let categoryId: string;
  let productId: string;
  let variantId: string;

  async function createSeller(name: string): Promise<TestSeller> {
    const account = await prisma.account.create({
      data: { email: `${s(name)}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: account.id,
        legalName: s(name),
        type: 'business',
        country: 'US',
        status: 'approved',
        shop: { create: { slug: s(name), displayName: name } },
      },
    });
    const warehouse = await prisma.warehouse.create({
      data: { sellerId: seller.id, name: s(name), isDefault: true, address: { country: 'US' } },
    });
    const offer = await prisma.offer.create({
      data: {
        variantId,
        sellerId: seller.id,
        priceMinor: 1999n,
        currency: 'USD',
        condition: 'new',
        status: 'active',
        handlingDays: 1,
      },
    });
    const stock = await prisma.stock.create({
      data: { offerId: offer.id, warehouseId: warehouse.id, onHand: 7 },
    });
    return {
      id: seller.id,
      accountId: account.id,
      offerId: offer.id,
      stockId: stock.id,
      actor: {
        accountId: account.id,
        plane: 'marketplace',
        grants: [
          {
            role: 'SELLER',
            scopeType: 'seller',
            scopeId: seller.id,
            permissions: [Permission.SELLER_ORDER_FULFIL],
          },
        ],
      },
    };
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    const audit = new AuditService(pr);
    provider = new FakePaymentProvider();
    const payments = new PaymentOperationsService(pr, provider);
    const stock = new StockService(pr, audit, new BuyboxService(pr));
    service = new SellerOrdersService(pr, payments, stock);
    buyerOrders = new OrdersService(
      pr,
      new DeliveryCodeService(pr, new SecretBoxService({ NODE_ENV: 'test' } as ApiEnv)),
      payments,
      stock,
    );
    const category = await prisma.category.create({
      data: {
        nameI18n: { en: s('cat') },
        slug: s('cat'),
      },
    });
    categoryId = category.id;
    await prisma.$executeRaw`
      UPDATE catalog.category SET path = ${category.id.replaceAll('-', '')}::ltree
      WHERE id = ${category.id}::uuid`;
    const product = await prisma.product.create({
      data: { titleI18n: { en: s('p') }, slug: s('p'), categoryId, status: 'active' },
    });
    productId = product.id;
    const variant = await prisma.variant.create({
      data: { productId, skuCode: s('sku'), comboSignature: s('sig'), status: 'active' },
    });
    variantId = variant.id;
    mine = await createSeller('mine');
    other = await createSeller('other');
  });

  afterAll(async () => {
    await prisma.paymentAuthorization.deleteMany({ where: { subOrderId: { in: subIds } } });
    await prisma.orderOutbox.deleteMany({ where: { aggregateId: { in: subIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.stockReservation.deleteMany({
      where: { stockId: { in: [mine.stockId, other.stockId] } },
    });
    const offers = [mine.offerId, other.offerId];
    await prisma.inventoryOutbox.deleteMany({
      where: { aggregateId: { in: [...offers, mine.stockId, other.stockId] } },
    });
    await prisma.buybox.deleteMany({ where: { variantId } });
    await prisma.offer.deleteMany({ where: { id: { in: offers } } });
    await prisma.variant.deleteMany({ where: { id: variantId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.warehouse.deleteMany({ where: { sellerId: { in: [mine.id, other.id] } } });
    await prisma.seller.deleteMany({ where: { id: { in: [mine.id, other.id] } } });
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  interface OrderOptions {
    status?:
      | 'pending'
      | 'confirmed'
      | 'packed'
      | 'picked_up'
      | 'returning'
      | 'delivered'
      | 'cancelled';
    shipBy?: Date | null;
    cod?: boolean;
    withOther?: boolean;
    commissionMinor?: bigint | null;
    qty?: number;
    auth?: 'authorized' | 'none' | 'expired';
  }

  /** An order placed through checkout: committed reservation, stock already taken. */
  async function place(o: OrderOptions = {}) {
    const sessionId = randomUUID();
    const qty = o.qty ?? 2;
    const parts = o.withOther ? [mine, other] : [mine];
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-IT-${randomUUID().slice(0, 8).toUpperCase()}`,
        accountId: randomUUID(),
        checkoutSessionId: sessionId,
        idempotencyKey: randomUUID(),
        paymentMethodType: o.cod ? 'cod' : 'card',
        itemsSubtotalMinor: 1999n,
        shippingTotalMinor: 499n,
        taxTotalMinor: 206n,
        grandTotalMinor: 2704n,
        shippingAddress: {
          fullName: 'Jane Buyer',
          line1: '123 Secret Street',
          city: 'San Francisco',
          state: 'CA',
          postalCode: '94105',
          phone: '+14155552671',
        },
        events: { create: { type: 'placed', actorType: 'buyer', payload: {} } },
        subOrders: {
          create: parts.map((p) => ({
            sellerId: p.id,
            sellerNameSnapshot: 'itest',
            status: o.status ?? 'pending',
            itemsSubtotalMinor: 1999n,
            shippingMinor: 499n,
            taxMinor: 206n,
            totalMinor: 2704n,
            shipBy: o.shipBy === undefined ? new Date(Date.now() + 86_400_000) : o.shipBy,
            commissionBps: 1000,
            commissionMinor: o.commissionMinor === undefined ? 200n : o.commissionMinor,
            lines: {
              create: {
                offerId: p.offerId,
                variantId,
                productId,
                titleSnapshot: { en: 'Tee' },
                qty,
                unitPriceMinor: 999n,
                lineTotalMinor: 1998n,
                taxMinor: 206n,
              },
            },
          })),
        },
      },
      include: { subOrders: true },
    });
    orderIds.push(order.id);
    for (const sub of order.subOrders) {
      subIds.push(sub.id);
      const seller = sub.sellerId === mine.id ? mine : other;
      await prisma.stockReservation.create({
        data: {
          sessionId,
          stockId: seller.stockId,
          offerId: seller.offerId,
          qty,
          status: 'committed',
          expiresAt: new Date(),
        },
      });
      if (!o.cod && o.auth !== 'none') {
        await prisma.paymentAuthorization.create({
          data: {
            subOrderId: sub.id,
            provider: 'fake',
            providerRef: `fake_auth_${sub.id}`,
            amountMinor: 2704n,
            status: 'authorized',
            authExpiresAt: new Date(Date.now() + (o.auth === 'expired' ? -1000 : 86_400_000)),
          },
        });
      }
    }
    const sub = order.subOrders.find((x) => x.sellerId === mine.id);
    const otherSub = order.subOrders.find((x) => x.sellerId === other.id);
    if (!sub) throw new Error('no sub-order');
    return {
      orderId: order.id,
      buyerId: order.accountId,
      orderNumber: order.orderNumber,
      id: sub.id,
      stampOf: sub.updatedAt.toISOString(),
      otherId: otherSub?.id ?? '',
      otherStamp: otherSub?.updatedAt.toISOString() ?? '',
    };
  }

  const list = (tab: SellerOrderTab, extra: Record<string, unknown> = {}, actor = mine.actor) =>
    service.list(actor, sellerOrdersListQuerySchema.parse({ tab, limit: 50, ...extra }));
  const onHand = async () =>
    (await prisma.stock.findUniqueOrThrow({ where: { id: mine.stockId } })).onHand;
  const cancelBody = (expectedUpdatedAt: string, reason = 'cannot_fulfil', note?: string) =>
    sellerOrderCancelRequestSchema.parse({ expectedUpdatedAt, reason, ...(note ? { note } : {}) });
  const authStatus = async (id: string) =>
    (await prisma.paymentAuthorization.findUnique({ where: { subOrderId: id } }))?.status;

  describe('buyer cancels a parcel', () => {
    const past = new Date(Date.now() - 1000);
    // The audit event needs an account that exists.
    async function placed(o: OrderOptions = {}) {
      const order = await place(o);
      await prisma.order.update({
        where: { id: order.orderId },
        data: { accountId: other.accountId },
      });
      const buyer: Actor = { accountId: other.accountId, plane: 'marketplace', grants: [] };
      return { ...order, buyer };
    }
    const cancel = (
      o: Awaited<ReturnType<typeof placed>>,
      body: Record<string, unknown> = {},
      id = o.id,
      buyer = o.buyer,
    ) =>
      buyerOrders.cancelMySubOrder(
        buyer,
        o.orderNumber,
        id,
        buyerCancelRequestSchema.parse({
          expectedUpdatedAt: o.stampOf,
          reason: 'changed_mind',
          ...body,
        }),
        meta,
      );

    it.each(['pending', 'confirmed'] as const)(
      '%s: cancelled, hold and stock back',
      async (status) => {
        const before = await onHand();
        const o = await placed({ status, withOther: true });
        const view = await cancel(o, { note: ' wrong size ' });
        const sub = view.subOrders.find((x) => x.id === o.id);
        expect(sub).toMatchObject({
          status: 'cancelled',
          cancelledBy: 'buyer',
          cancelReason: 'changed_mind',
          canCancel: false,
        });
        // The other seller's parcel goes on.
        expect(view.status).toBe('placed');
        expect(view.subOrders.find((x) => x.id === o.otherId)).toMatchObject({
          status,
          canCancel: true,
        });
        expect(view.events.at(-1)).toMatchObject({ type: 'cancelled', actorType: 'buyer' });
        expect(await onHand()).toBe(before + 2);
        await vi.waitFor(async () => expect(await authStatus(o.id)).toBe('voided'));
        expect(
          await prisma.orderOutbox.count({
            where: { aggregateId: o.id, eventType: 'suborder.cancelled' },
          }),
        ).toBe(1);
        expect((await service.get(mine.actor, o.id)).cancelNote).toBe('wrong size');
      },
    );

    it('packed: only when late or when the card was declined', async () => {
      const normal = await placed({ status: 'packed' });
      const view = await buyerOrders.getMyOrderByNumber(other.accountId, normal.orderNumber);
      expect(view.subOrders[0]).toMatchObject({ canCancel: false, late: false });
      // plan/54 SR-P18: department on each line, and on the order in the list.
      expect(view.subOrders[0]?.lines[0]?.department).toMatchObject({ slug: s('cat') });
      const inList = (await buyerOrders.listMyOrders(other.accountId, 50)).data.find(
        (o) => o.orderNumber === normal.orderNumber,
      );
      expect(inList?.departments).toMatchObject([{ slug: s('cat') }]);
      await expect(cancel(normal)).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });

      const late = await placed({ status: 'packed', shipBy: past });
      expect((await cancel(late, { reason: 'late' })).status).toBe('cancelled');

      const declined = await placed({ status: 'packed' });
      await prisma.paymentCapture.create({
        data: {
          subOrderId: declined.id,
          amountMinor: 2704n,
          status: 'failed',
          idempotencyKey: `itest-${declined.id}`,
        },
      });
      const seen = await buyerOrders.getMyOrderByNumber(other.accountId, declined.orderNumber);
      expect(seen.subOrders[0]).toMatchObject({ paymentFailed: true, canCancel: true });
      expect((await cancel(declined)).status).toBe('cancelled');
      await prisma.paymentCapture.deleteMany({ where: { subOrderId: declined.id } });
    });

    it('never after pickup, and "late" has to be true', async () => {
      const gone = await placed({ status: 'picked_up', shipBy: past });
      await expect(cancel(gone)).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
      const notLate = await placed();
      await expect(cancel(notLate, { reason: 'late' })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    });

    it('stale, foreign and unknown parcels', async () => {
      const o = await placed({ withOther: true });
      await expect(
        cancel(o, { expectedUpdatedAt: new Date(0).toISOString() }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      const b = await placed();
      const stranger: Actor = { accountId: mine.accountId, plane: 'marketplace', grants: [] };
      await expect(cancel(o, {}, o.id, stranger)).rejects.toMatchObject({
        code: 'ORDER_NOT_FOUND',
      });
      // My own parcel, but of another order.
      await expect(cancel(o, {}, b.id)).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
      await expect(cancel(o, {}, randomUUID())).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
    });

    it('buyer and seller at the same time: exactly one wins', async () => {
      const before = await onHand();
      const o = await placed({ status: 'confirmed' });
      const results = await Promise.allSettled([
        cancel(o),
        service.pack(mine.actor, o.id, o.stampOf, meta),
        cancel(o),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const sub = await prisma.subOrder.findUniqueOrThrow({ where: { id: o.id } });
      expect(await onHand()).toBe(sub.status === 'cancelled' ? before + 2 : before);
    });

    it('a running capture refuses the cancel and nothing is kept', async () => {
      const o = await placed({ status: 'packed', shipBy: past });
      await prisma.paymentCapture.create({
        data: {
          subOrderId: o.id,
          amountMinor: 2704n,
          status: 'pending',
          idempotencyKey: `itest-${o.id}`,
        },
      });
      await expect(cancel(o)).rejects.toMatchObject({ code: 'PAYMENT_PENDING' });
      expect((await prisma.subOrder.findUniqueOrThrow({ where: { id: o.id } })).status).toBe(
        'packed',
      );
      await prisma.paymentCapture.deleteMany({ where: { subOrderId: o.id } });
    });
  });

  describe('list and detail', () => {
    it('puts each status in its tab, with counts', async () => {
      const a = await place();
      const b = await place({ status: 'confirmed' });
      const c = await place({ status: 'packed' });
      const d = await place({ status: 'picked_up' });
      for (const [tab, id] of [
        ['to_confirm', a.id],
        ['to_pack', b.id],
        ['waiting_pickup', c.id],
        ['with_delivery', d.id],
      ] as const) {
        const page = await list(tab);
        expect(page.data.map((o) => o.id)).toContain(id);
        expect(page.counts[tab]).toBe(page.data.length);
      }
      expect((await list('delivered')).data).toEqual([]);
    });

    it('shows name and city, never address, shipping, tax, payment or account', async () => {
      const o = await place();
      const detail = await service.get(mine.actor, o.id);
      expect(sellerOrderDetailSchema.strict().parse(detail)).toEqual(detail);
      expect(detail).toMatchObject({
        buyerName: 'Jane Buyer',
        buyerCity: 'San Francisco',
        itemCount: 2,
        firstItemTitle: 'Tee',
        itemsSubtotalMinor: 1999,
        commissionMinor: 200,
        late: false,
      });
      const text = JSON.stringify([detail, await list('to_confirm')]);
      for (const secret of [
        'Secret Street',
        '94105',
        '4155552671',
        'fake_auth',
        '2704',
        '"taxMinor"',
        'shippingMinor',
        'accountId',
      ]) {
        expect(text).not.toContain(secret);
      }
    });

    it('marks late only while it is not packed', async () => {
      const past = new Date(Date.now() - 1000);
      const late = await place({ shipBy: past });
      const packed = await place({ shipBy: past, status: 'packed' });
      const none = await place({ shipBy: null });
      for (const o of [late, packed, none]) {
        await prisma.$transaction((tx) => ensureBoxes(tx, o.id));
      }
      await prisma.parcel.updateMany({
        where: { subOrderId: packed.id },
        data: { status: 'packed' },
      });
      expect((await service.get(mine.actor, late.id)).late).toBe(true);
      expect((await service.get(mine.actor, packed.id)).late).toBe(false);
      expect((await service.get(mine.actor, none.id)).late).toBe(false);
    });

    it('foreign, unknown ids are 404', async () => {
      const o = await place({ withOther: true });
      for (const id of [o.otherId, randomUUID()]) {
        await expect(service.get(mine.actor, id)).rejects.toMatchObject({
          code: 'ORDER_NOT_FOUND',
          status: 404,
        });
        await expect(service.confirm(mine.actor, id, o.otherStamp, meta)).rejects.toMatchObject({
          status: 404,
        });
        await expect(service.pack(mine.actor, id, o.otherStamp, meta)).rejects.toMatchObject({
          status: 404,
        });
        await expect(
          service.cancel(mine.actor, id, cancelBody(o.otherStamp), meta),
        ).rejects.toMatchObject({ status: 404 });
      }
      expect((await list('to_confirm')).data.map((x) => x.id)).not.toContain(o.otherId);
    });

    it('does not show events of the other parcel or payment events', async () => {
      const o = await place({ withOther: true });
      await service.confirm(other.actor, o.otherId, o.otherStamp, meta);
      await prisma.orderEvent.create({
        data: { orderId: o.orderId, subOrderId: o.id, type: 'payment_captured', payload: {} },
      });
      expect((await service.get(mine.actor, o.id)).events.map((e) => e.type)).toEqual(['placed']);
    });

    it('searches by part of the order number; wildcards are plain text', async () => {
      const o = await place();
      const found = await list('to_confirm', { q: o.orderNumber.slice(-8).toLowerCase() });
      expect(found.data.map((x) => x.id)).toEqual([o.id]);
      expect(found.counts.to_confirm).toBe(1);
      for (const q of ['%', '_', '\\']) {
        expect((await list('to_confirm', { q })).data).toEqual([]);
      }
    });

    it('pages without losing or repeating a row, also when the last row left the tab', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) ids.push((await place()).id);
      const all = (await list('to_confirm')).data;
      const first = await list('to_confirm', { limit: 2 });
      expect(first.data).toEqual(all.slice(0, 2));
      const last = first.data[1];
      if (!last || !first.nextCursor) throw new Error('no second row');
      await service.confirm(mine.actor, last.id, last.updatedAt, meta);
      const second = await list('to_confirm', { limit: 2, cursor: first.nextCursor });
      expect(second.data.map((x) => x.id)).toEqual(all.slice(2, 4).map((x) => x.id));
    });

    it('the next page starts after the last row', async () => {
      for (let i = 0; i < 3; i++) await place({ status: 'cancelled' });
      for (const tab of ['to_confirm', 'cancelled'] as const) {
        for (let i = 0; i < 3 && tab === 'to_confirm'; i++) await place();
        const all = (await list(tab)).data.map((x) => x.id);
        const first = await list(tab, { limit: 2 });
        const next = await list(tab, { limit: 2, cursor: first.nextCursor });
        expect([...first.data, ...next.data].map((x) => x.id)).toEqual(all.slice(0, 4));
      }
    });

    it('open tabs are oldest first, finished ones newest first', async () => {
      const a = await place({ status: 'cancelled' });
      const b = await place({ status: 'cancelled' });
      const c = await place();
      const d = await place();
      const cancelled = (await list('cancelled')).data.map((x) => x.id);
      expect(cancelled.indexOf(b.id)).toBeLessThan(cancelled.indexOf(a.id));
      const open = (await list('to_confirm')).data.map((x) => x.id);
      expect(open.indexOf(c.id)).toBeLessThan(open.indexOf(d.id));
    });

    it('needs a seller, and the permission while approved', async () => {
      const nobody: Actor = { accountId: randomUUID(), plane: 'marketplace', grants: [] };
      await expect(list('to_confirm', {}, nobody)).rejects.toMatchObject({
        code: 'SELLER_NOT_FOUND',
      });
      await expect(list('to_confirm', {}, { ...mine.actor, grants: [] })).rejects.toThrow(
        /not authorized/,
      );
    });
  });

  it.each(['draft', 'in_review'] as const)('a %s seller has no access', async (status) => {
    const { id: sellerId, actor } = other;
    await prisma.seller.update({ where: { id: sellerId }, data: { status } });
    try {
      const refused = { code: 'SELLER_NOT_APPROVED', status: 403 };
      await expect(list('to_confirm', {}, actor)).rejects.toMatchObject(refused);
      await expect(service.getSettings(actor)).rejects.toMatchObject(refused);
      await expect(
        service.updateSettings(actor, { autoAcceptOrders: true }, meta),
      ).rejects.toMatchObject(refused);
    } finally {
      await prisma.seller.update({ where: { id: sellerId }, data: { status: 'approved' } });
    }
  });

  describe('confirm and pack', () => {
    it('confirm writes status, event, outbox and audit', async () => {
      const o = await place();
      const detail = await service.confirm(mine.actor, o.id, o.stampOf, meta);
      expect(detail.status).toBe('confirmed');
      expect(detail.parcelCode).toBeNull();
      expect(detail.events.map((e) => e.type)).toEqual(['placed', 'confirmed']);
      const row = await prisma.subOrder.findUniqueOrThrow({ where: { id: o.id } });
      expect(row.confirmedAt).not.toBeNull();
      const outbox = await prisma.orderOutbox.findMany({ where: { aggregateId: o.id } });
      expect(outbox.map((e) => e.eventType)).toEqual(['suborder.confirmed']);
      const audit = await prisma.auditEvent.findFirstOrThrow({ where: { targetId: o.id } });
      expect(audit).toMatchObject({
        action: 'orders.suborder_confirmed',
        actorAccountId: mine.accountId,
      });
      expect(await authStatus(o.id)).toBe('authorized');
    });

    it('pack creates one parcel code', async () => {
      const o = await place({ status: 'confirmed' });
      const detail = await service.pack(mine.actor, o.id, o.stampOf, meta);
      expect(detail.status).toBe('packed');
      expect(detail.parcelCode).toMatch(PARCEL_CODE_PATTERN);
      expect(await prisma.parcel.count({ where: { subOrderId: o.id } })).toBe(1);
      const row = await prisma.subOrder.findUniqueOrThrow({ where: { id: o.id } });
      expect(row.packedAt).not.toBeNull();
    });

    it('not in the wrong order', async () => {
      const a = await place();
      await expect(service.pack(mine.actor, a.id, a.stampOf, meta)).rejects.toMatchObject({
        code: 'INVALID_TRANSITION',
        status: 409,
      });
      expect(await prisma.parcel.count({ where: { subOrderId: a.id } })).toBe(0);
      for (const status of [
        'confirmed',
        'packed',
        'picked_up',
        'delivered',
        'cancelled',
      ] as const) {
        const o = await place({ status });
        await expect(service.confirm(mine.actor, o.id, o.stampOf, meta)).rejects.toMatchObject({
          code: 'INVALID_TRANSITION',
        });
      }
    });

    it('stale version is 409 and changes nothing', async () => {
      const o = await place();
      await service.confirm(mine.actor, o.id, o.stampOf, meta);
      await expect(service.pack(mine.actor, o.id, o.stampOf, meta)).rejects.toMatchObject({
        code: 'CONFLICT',
        status: 409,
      });
      expect((await service.get(mine.actor, o.id)).status).toBe('confirmed');
    });

    it('two clicks at once: one wins', async () => {
      const o = await place();
      const r = await Promise.allSettled([
        service.confirm(mine.actor, o.id, o.stampOf, meta),
        service.confirm(mine.actor, o.id, o.stampOf, meta),
      ]);
      expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      expect(
        await prisma.orderEvent.count({ where: { subOrderId: o.id, type: 'confirmed' } }),
      ).toBe(1);
    });

    it('a suspended seller can still confirm, pack and cancel (no grant left)', async () => {
      const suspended: Actor = { ...mine.actor, grants: [] };
      await prisma.seller.update({ where: { id: mine.id }, data: { status: 'suspended' } });
      try {
        const o = await place();
        const c = await service.confirm(suspended, o.id, o.stampOf, meta);
        const p = await service.pack(suspended, o.id, c.updatedAt, meta);
        const x = await service.cancel(suspended, o.id, cancelBody(p.updatedAt), meta);
        expect(x.status).toBe('cancelled');
      } finally {
        await prisma.seller.update({ where: { id: mine.id }, data: { status: 'approved' } });
      }
    });
  });

  describe('cancel', () => {
    it('cancels at once, restocks, releases the hold', async () => {
      const o = await place();
      const before = await onHand();
      const detail = await service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta);
      expect(detail).toMatchObject({
        status: 'cancelled',
        cancelReason: 'cannot_fulfil',
        cancelledBy: 'seller',
        cancelNote: null,
      });
      expect(await onHand()).toBe(before + 2);
      await vi.waitFor(async () => expect(await authStatus(o.id)).toBe('voided'));
      expect(provider.voidedRefs.has(`fake_auth_${o.id}`)).toBe(true);
      const order = await prisma.order.findUniqueOrThrow({ where: { id: o.orderId } });
      expect(order.status).toBe('cancelled');
      const reservations = await prisma.stockReservation.findMany({
        where: { sessionId: order.checkoutSessionId },
      });
      expect(reservations.map((r) => r.status)).toEqual(['released']);
      const audits = await prisma.auditEvent.findMany({ where: { targetId: o.id } });
      expect(audits.map((x) => x.action)).toContain('orders.suborder_cancelled');
      const outbox = await prisma.orderOutbox.findMany({ where: { aggregateId: o.id } });
      expect(outbox.map((e) => e.eventType)).toContain('suborder.cancelled');
    });

    it.each(['out_of_stock', 'damaged'])('%s does not go back to stock', async (reason) => {
      const o = await place();
      const before = await onHand();
      await service.cancel(mine.actor, o.id, cancelBody(o.stampOf, reason), meta);
      expect(await onHand()).toBe(before);
    });

    it('the answer does not wait for the bank, and an unknown one stays for the settle job', async () => {
      const o = await place();
      vi.spyOn(provider, 'void').mockImplementation(() => new Promise(() => {}));
      const started = Date.now();
      const detail = await service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta);
      expect(Date.now() - started).toBeLessThan(3000);
      expect(detail.status).toBe('cancelled');
      expect(await authStatus(o.id)).toBe('void_pending');
    });

    it('a bank that refuses for good does not bring the order back', async () => {
      const o = await place();
      vi.spyOn(provider, 'void').mockResolvedValue({ status: 'failed', code: 'no' });
      await service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta);
      await vi.waitFor(async () => expect(await authStatus(o.id)).toBe('authorized'));
      expect((await service.get(mine.actor, o.id)).status).toBe('cancelled');
    });

    it.each([
      ['COD', { cod: true }],
      ['a hold that ran out', { auth: 'expired' }],
      ['an old order without a hold', { auth: 'none', commissionMinor: null }],
    ] as const)('%s: cancelled without a provider call', async (_name, options) => {
      const o = await place(options);
      const spy = vi.spyOn(provider, 'void');
      const detail = await service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta);
      expect(detail.status).toBe('cancelled');
      expect(spy).not.toHaveBeenCalled();
    });

    it('refused while a capture is running; nothing changes', async () => {
      const o = await place({ status: 'packed' });
      const before = await onHand();
      const auth = await prisma.paymentAuthorization.findUniqueOrThrow({
        where: { subOrderId: o.id },
      });
      await prisma.paymentCapture.create({
        data: {
          subOrderId: o.id,
          authorizationId: auth.id,
          amountMinor: 2704n,
          idempotencyKey: `capture:${o.id}:1`,
          nextAttemptAt: new Date(Date.now() + 3_600_000),
        },
      });
      try {
        await expect(
          service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta),
        ).rejects.toMatchObject({ code: 'PAYMENT_PENDING', status: 409 });
        expect((await service.get(mine.actor, o.id)).status).toBe('packed');
        expect(await onHand()).toBe(before);
      } finally {
        await prisma.paymentCapture.deleteMany({ where: { subOrderId: o.id } });
      }
    });

    it.each(['picked_up', 'delivered', 'cancelled'] as const)('not when %s', async (status) => {
      const o = await place({ status });
      const before = await onHand();
      await expect(
        service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
      expect(await onHand()).toBe(before);
    });

    it('twice at once: stock comes back once', async () => {
      const o = await place();
      const before = await onHand();
      await Promise.allSettled([
        service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta),
        service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta),
      ]);
      expect(await onHand()).toBe(before + 2);
    });

    it('an out-of-stock offer is active again when units come back', async () => {
      const o = await place();
      await prisma.stock.update({ where: { id: mine.stockId }, data: { onHand: 0 } });
      await prisma.offer.update({ where: { id: mine.offerId }, data: { status: 'out_of_stock' } });
      await service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta);
      const offer = await prisma.offer.findUniqueOrThrow({ where: { id: mine.offerId } });
      expect(offer.status).toBe('active');
      const box = await prisma.buybox.findUnique({ where: { variantId } });
      expect(box).not.toBeNull();
    });

    it('a paused offer stays paused', async () => {
      const o = await place();
      await prisma.offer.update({ where: { id: mine.offerId }, data: { status: 'paused' } });
      try {
        await service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta);
        const offer = await prisma.offer.findUniqueOrThrow({ where: { id: mine.offerId } });
        expect(offer.status).toBe('paused');
      } finally {
        await prisma.offer.update({ where: { id: mine.offerId }, data: { status: 'active' } });
      }
    });

    it('a deleted offer is not put back on sale, the units still return', async () => {
      const o = await place();
      const before = await onHand();
      const at = { status: 'out_of_stock' as const, deletedAt: new Date() };
      await prisma.offer.update({ where: { id: mine.offerId }, data: at });
      try {
        await service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta);
        const offer = await prisma.offer.findUniqueOrThrow({ where: { id: mine.offerId } });
        expect(offer.status).toBe('out_of_stock');
        expect(await onHand()).toBe(before + 2);
      } finally {
        await prisma.offer.update({
          where: { id: mine.offerId },
          data: { status: 'active', deletedAt: null },
        });
      }
    });

    it('one of two parcels: the other parcel, its stock and hold are untouched', async () => {
      const o = await place({ withOther: true });
      const otherBefore = (await prisma.stock.findUniqueOrThrow({ where: { id: other.stockId } }))
        .onHand;
      await service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta);
      const otherSub = await prisma.subOrder.findUniqueOrThrow({ where: { id: o.otherId } });
      expect(otherSub).toMatchObject({ status: 'pending', totalMinor: 2704n, taxMinor: 206n });
      expect(await authStatus(o.otherId)).toBe('authorized');
      expect((await prisma.stock.findUniqueOrThrow({ where: { id: other.stockId } })).onHand).toBe(
        otherBefore,
      );
      const order = await prisma.order.findUniqueOrThrow({ where: { id: o.orderId } });
      expect(order.status).toBe('placed');
    });

    it('both parcels at the same time: the order ends cancelled (10 rounds)', async () => {
      for (let i = 0; i < 10; i++) {
        const o = await place({ withOther: true });
        await Promise.all([
          service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta),
          service.cancel(other.actor, o.otherId, cancelBody(o.otherStamp), meta),
        ]);
        const order = await prisma.order.findUniqueOrThrow({ where: { id: o.orderId } });
        expect(order.status).toBe('cancelled');
      }
    });

    it('waits for a change of the other parcel before it works out the order status', async () => {
      const o = await place({ withOther: true });
      let open = () => {};
      const gate = new Promise<void>((r) => (open = r));
      let entered = () => {};
      const reached = new Promise<void>((r) => (entered = r));
      const change = prisma.$transaction(
        async (tx) => {
          await tx.order.update({ where: { id: o.orderId }, data: { status: 'placed' } });
          await tx.subOrder.update({ where: { id: o.otherId }, data: { status: 'cancelled' } });
          entered();
          await gate;
        },
        { timeout: 10_000 },
      );
      await reached;
      const cancelled = service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta);
      await new Promise((r) => setTimeout(r, 300));
      open();
      await Promise.all([change, cancelled]);
      const order = await prisma.order.findUniqueOrThrow({ where: { id: o.orderId } });
      expect(order.status).toBe('cancelled');
    });

    it('units that were already given back are not given back again', async () => {
      const o = await place();
      const order = await prisma.order.findUniqueOrThrow({ where: { id: o.orderId } });
      await prisma.stockReservation.updateMany({
        where: { sessionId: order.checkoutSessionId },
        data: { status: 'released' },
      });
      const before = await onHand();
      await service.cancel(mine.actor, o.id, cancelBody(o.stampOf), meta);
      expect(await onHand()).toBe(before);
    });

    it('the buyer event carries the reason but not the note', async () => {
      const o = await place();
      const detail = await service.cancel(
        mine.actor,
        o.id,
        cancelBody(o.stampOf, 'other', 'internal remark'),
        meta,
      );
      expect(detail.cancelNote).toBe('internal remark');
      const event = await prisma.orderEvent.findFirstOrThrow({
        where: { subOrderId: o.id, type: 'cancelled' },
      });
      expect(event.payload).toEqual({ reason: 'other' });
    });
  });

  describe('request rules', () => {
    const at = '2026-11-25T00:00:00.000Z';
    it.each([
      [{ reason: 'other' }, false],
      [{ reason: 'other', note: '   ' }, false],
      [{ reason: 'other', note: 'x' }, true],
      [{ reason: 'damaged' }, true],
      [{ reason: 'damaged', note: 'n'.repeat(500) }, true],
      [{ reason: 'damaged', note: 'n'.repeat(501) }, false],
      [{ reason: 'late' }, false],
      [{ reason: 'hold_expired' }, false],
      [{}, false],
      [{ reason: 'damaged', status: 'x' }, false],
    ])('%j -> %s', (body, valid) => {
      const r = sellerOrderCancelRequestSchema.safeParse({ expectedUpdatedAt: at, ...body });
      expect(r.success).toBe(valid);
    });
  });

  describe('auto-accept', () => {
    it('is saved and audited once, and does not touch waiting orders', async () => {
      const o = await place();
      expect(await service.getSettings(mine.actor)).toEqual({ autoAcceptOrders: false });
      for (let i = 0; i < 2; i++) {
        expect(await service.updateSettings(mine.actor, { autoAcceptOrders: true }, meta)).toEqual({
          autoAcceptOrders: true,
        });
      }
      expect(
        await prisma.auditEvent.count({
          where: { targetId: mine.id, action: 'seller.order_settings_updated' },
        }),
      ).toBe(1);
      expect((await service.get(mine.actor, o.id)).status).toBe('pending');
      expect(await service.getSettings(other.actor)).toEqual({ autoAcceptOrders: false });
      await service.updateSettings(mine.actor, { autoAcceptOrders: false }, meta);
    });
  });

  it('a packed parcel whose card can no longer be charged is marked', async () => {
    const good = await place({ status: 'packed' });
    const bad = await place({ status: 'packed', auth: 'expired' });
    const pending = await place({ status: 'pending', auth: 'expired' });
    const rows = (await list('waiting_pickup')).data;
    expect(rows.find((r) => r.id === good.id)?.paymentFailed).toBe(false);
    expect(rows.find((r) => r.id === bad.id)?.paymentFailed).toBe(true);
    expect((await service.get(mine.actor, bad.id)).paymentFailed).toBe(true);
    expect((await service.get(mine.actor, pending.id)).paymentFailed).toBe(false);
  });

  describe('received back', () => {
    const back = (id: string, stampOf: string, condition: 'ok' | 'damaged', actor = mine.actor) =>
      service.receivedBack(actor, id, { expectedUpdatedAt: stampOf, condition }, meta);

    /** The part with its one box on the way back. */
    const comingBack = async () => {
      const o = await place({ status: 'returning' });
      await prisma.$transaction(async (tx) => {
        await ensureBoxes(tx, o.id);
        await tx.parcel.updateMany({
          where: { subOrderId: o.id },
          data: { status: 'returning' },
        });
      });
      return o;
    };

    it('ok: the units go back once, the order is returned', async () => {
      const o = await comingBack();
      const before = await onHand();
      const after = await back(o.id, o.stampOf, 'ok');
      expect(after.status).toBe('returned');
      expect(await onHand()).toBe(before + 2);
      await expect(back(o.id, o.stampOf, 'ok')).rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(back(o.id, after.updatedAt, 'ok')).rejects.toMatchObject({
        code: 'INVALID_TRANSITION',
      });
      expect(await onHand()).toBe(before + 2);
      const order = await prisma.order.findUniqueOrThrow({ where: { id: o.orderId } });
      expect(order.status).toBe('returned');
    });

    it('two clicks at once: the units go back once', async () => {
      const o = await comingBack();
      const before = await onHand();
      const results = await Promise.allSettled([
        back(o.id, o.stampOf, 'ok'),
        back(o.id, o.stampOf, 'ok'),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await onHand()).toBe(before + 2);
    });

    it('damaged: returned, no units back', async () => {
      const o = await place({ status: 'returning' });
      await prisma.parcel.create({ data: { subOrderId: o.id, status: 'returning' } });
      const before = await onHand();
      expect((await back(o.id, o.stampOf, 'damaged')).status).toBe('returned');
      expect(await onHand()).toBe(before);
    });

    it('not before it goes back, not for another seller', async () => {
      const o = await place({ status: 'picked_up', withOther: true });
      await expect(back(o.id, o.stampOf, 'ok')).rejects.toMatchObject({
        code: 'INVALID_TRANSITION',
      });
      await expect(back(o.id, o.stampOf, 'ok', other.actor)).rejects.toMatchObject({
        status: 404,
      });
    });

    it('says why it comes back', async () => {
      const o = await place({ status: 'returning' });
      await prisma.parcel.create({
        data: {
          subOrderId: o.id,
          status: 'returning',
          attempts: {
            create: {
              attemptNo: 1,
              staffAccountId: randomUUID(),
              outcome: 'refused',
              reason: 'refused',
              note: 'staff only',
            },
          },
        },
      });
      const detail = await service.get(mine.actor, o.id);
      expect(detail.returnReason).toBe('refused');
      expect(JSON.stringify(detail)).not.toContain('staff only');
    });
  });
});
