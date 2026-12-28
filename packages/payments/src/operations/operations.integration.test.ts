import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { mayUseDatabase } from '../scratch-database.js';
import { ledgerAccounts } from '../ledger/accounts.js';
import { accountBalance, postJournal } from '../ledger/ledger.js';
import type { OperationParams, OperationResult, VoidParams } from '../provider/provider.js';
import { FakePaymentProvider } from '../provider/fake-provider.js';
import { requestCapture } from './capture.js';
import { backoffSeconds } from './common.js';
import { requestPickup } from './pickup.js';
import { beginRefund, requestRefund, runRefund } from './refund.js';
import { settlePending } from './settle.js';
import type { PaymentActor, PaymentContext } from './types.js';
import { requestVoid } from './void.js';

const hasDb = mayUseDatabase();
const staff: PaymentActor = { type: 'staff', accountId: null };

type Behaviour = 'ok' | 'throw' | 'hang' | { failed: string } | (() => Promise<void>);

/** Remembers what it did per key, like a real provider: the same key moves money once. */
class TestProvider extends FakePaymentProvider {
  calls: { op: string; key: string; amountMinor?: bigint }[] = [];
  moved = new Map<string, OperationResult>();
  next: Behaviour[] = [];
  afterMove: Behaviour = 'ok';

  private async act(op: string, key: string, amountMinor?: bigint): Promise<OperationResult> {
    this.calls.push({ op, key, ...(amountMinor !== undefined ? { amountMinor } : {}) });
    const b = this.next.shift() ?? 'ok';
    if (b === 'throw') throw new Error('network');
    if (b === 'hang') return new Promise(() => {});
    if (typeof b === 'function') await b();
    const done: OperationResult =
      this.moved.get(key) ??
      (typeof b === 'object'
        ? { status: 'failed', code: b.failed }
        : { status: 'succeeded', providerRef: `ref_${key}` });
    this.moved.set(key, done);
    if (this.afterMove === 'throw') {
      this.afterMove = 'ok';
      throw new Error('answer lost');
    }
    return done;
  }

  override capture(p: OperationParams) {
    return this.act('capture', p.idempotencyKey, p.amountMinor);
  }
  override refund(p: OperationParams) {
    return this.act('refund', p.idempotencyKey, p.amountMinor);
  }
  override void(p: VoidParams) {
    return this.act('void', p.idempotencyKey);
  }
  ops(op: string) {
    return this.calls.filter((c) => c.op === op);
  }
}

describe.skipIf(!hasDb)('Payment operations (integration)', () => {
  const prisma = getPrismaClient();
  let provider: TestProvider;
  let ctx: PaymentContext;
  let errors: string[];

  beforeEach(async () => {
    // Nothing left over from another test may be due for the sweeper.
    await prisma.paymentCapture.updateMany({
      where: { status: 'pending' },
      data: { status: 'failed' },
    });
    await prisma.paymentRefund.updateMany({
      where: { status: 'pending' },
      data: { status: 'failed' },
    });
    await prisma.paymentAuthorization.updateMany({
      where: { status: 'void_pending' },
      data: { status: 'voided' },
    });
    provider = new TestProvider();
    errors = [];
    ctx = {
      prisma,
      provider,
      timeoutMs: 400,
      logger: { info: () => {}, warn: () => {}, error: (_o, msg) => errors.push(msg) },
    };
  });

  afterAll(async () => {
    const sums = await prisma.ledgerEntry.aggregate({
      _sum: { debitMinor: true, creditMinor: true },
    });
    expect(sums._sum.debitMinor).toBe(sums._sum.creditMinor);
  });

  interface SeedOptions {
    commissionMinor?: bigint | null;
    paymentMethodType?: 'card' | 'cod';
    authExpiresAt?: Date;
    authAmount?: bigint;
    status?: 'packed' | 'cancelled';
    parcels?: number;
  }

  /** The plan/42 example parcel: items 19.99, shipping 4.99, tax 2.06. */
  async function seed(o: SeedOptions = {}): Promise<{ subs: string[]; seller: string }> {
    const seller = randomUUID();
    const n = o.parcels ?? 1;
    const order = await prisma.order.create({
      data: {
        orderNumber: `IT-${randomUUID().slice(0, 18)}`,
        accountId: randomUUID(),
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: o.paymentMethodType ?? 'card',
        itemsSubtotalMinor: 1999n,
        shippingTotalMinor: 499n,
        taxTotalMinor: 206n,
        grandTotalMinor: 2704n,
        shippingAddress: {},
        subOrders: {
          create: Array.from({ length: n }, () => ({
            sellerId: seller,
            sellerNameSnapshot: 'itest',
            status: o.status ?? 'confirmed',
            itemsSubtotalMinor: 1999n,
            shippingMinor: 499n,
            taxMinor: 206n,
            totalMinor: 2704n,
            commissionBps: 1000,
            commissionMinor: o.commissionMinor === undefined ? 200n : o.commissionMinor,
          })),
        },
      },
      include: { subOrders: true },
    });
    const subs = order.subOrders.map((s) => s.id);
    if (o.paymentMethodType !== 'cod') {
      await prisma.paymentAuthorization.createMany({
        data: subs.map((subOrderId) => ({
          subOrderId,
          provider: 'fake' as const,
          providerRef: `auth_${subOrderId}`,
          amountMinor: o.authAmount ?? 2704n,
          status: 'authorized' as const,
          authExpiresAt: o.authExpiresAt ?? new Date(Date.now() + 86_400_000),
        })),
      });
    }
    return { subs, seller };
  }

  async function one(o: SeedOptions = {}) {
    const { subs, seller } = await seed(o);
    return { sub: subs[0] ?? '', seller };
  }

  async function state(sub: string) {
    const [auth, capture, refunds, journals, events, outbox, audits] = await Promise.all([
      prisma.paymentAuthorization.findUnique({ where: { subOrderId: sub } }),
      prisma.paymentCapture.findUnique({ where: { subOrderId: sub } }),
      prisma.paymentRefund.findMany({ where: { subOrderId: sub } }),
      prisma.ledgerJournal.findMany({ where: { refId: sub }, orderBy: { type: 'asc' } }),
      prisma.orderEvent.findMany({ where: { subOrderId: sub }, orderBy: { id: 'asc' } }),
      prisma.orderOutbox.findMany({ where: { aggregateId: sub }, orderBy: { id: 'asc' } }),
      prisma.auditEvent.findMany({ where: { targetId: sub }, orderBy: { id: 'asc' } }),
    ]);
    return {
      auth: auth?.status,
      capture: capture?.status ?? null,
      captureRow: capture,
      refund: refunds.map((r) => r.status),
      refundRow: refunds[0],
      journals: journals.map((j) => j.type),
      events: events.map((e) => e.type),
      outbox: outbox.map((e) => e.eventType),
      audits: audits.map((e) => e.action),
    };
  }

  const escrow = async (seller: string) => {
    const b = await accountBalance(prisma, `escrow:${seller}`);
    return b.creditMinor - b.debitMinor;
  };

  /** Makes everything pending of this parcel due now. */
  async function due(sub: string) {
    const past = new Date(Date.now() - 60_000);
    await prisma.paymentCapture.updateMany({
      where: { subOrderId: sub },
      data: { nextAttemptAt: past },
    });
    await prisma.paymentRefund.updateMany({
      where: { subOrderId: sub },
      data: { nextAttemptAt: past },
    });
    await prisma.paymentAuthorization.updateMany({
      where: { subOrderId: sub, status: 'void_pending' },
      data: { voidNextAttemptAt: past },
    });
  }

  /** A provider call that waits until released. */
  function gate() {
    let open = () => {};
    let entered = () => {};
    const opened = new Promise<void>((r) => (open = r));
    const reached = new Promise<void>((r) => (entered = r));
    return {
      behaviour: async () => {
        entered();
        await opened;
      },
      open: () => open(),
      reached,
    };
  }

  /** The database client, failing once when the given model call is made inside a transaction. */
  function failingOnce(match: 'ledgerJournal' | 'orderOutbox' | 'auditEvent'): PrismaClient {
    let armed = true;
    return new Proxy(prisma, {
      get(target, prop, receiver) {
        if (prop !== '$transaction') return Reflect.get(target, prop, receiver);
        return (work: (tx: object) => Promise<unknown>, options: object) =>
          target.$transaction(
            (tx) =>
              work(
                new Proxy(tx, {
                  get(t, p, r) {
                    const value: unknown = Reflect.get(t, p, r);
                    if (armed && p === match) {
                      armed = false;
                      throw new Error(`${match} failed`);
                    }
                    return value;
                  },
                }),
              ),
            options,
          );
      },
    });
  }

  describe('pickup', () => {
    const CODE = 'P-7F3K2';

    /** A packed parcel taken by a staff member; the code is unique per database. */
    async function taken(o: SeedOptions = {}) {
      const { subs, seller } = await seed({ status: 'packed', ...o });
      const sub = subs[0] ?? '';
      const { id: staffAccountId } = await prisma.account.create({
        data: { email: `${randomUUID()}@itest.test`, plane: 'staff', status: 'active' },
      });
      await prisma.parcel.updateMany({ where: { parcelCode: CODE }, data: { parcelCode: null } });
      // The box gets the id of its part, so the tests below need only one id.
      await prisma.parcel.create({
        data: {
          id: sub,
          subOrderId: sub,
          status: 'packed',
          parcelCode: CODE,
          assignedTo: staffAccountId,
          assignedAt: new Date(),
        },
      });
      return { sub, subs, seller, request: { staffAccountId, parcelCode: CODE } };
    }
    const row = (sub: string) =>
      prisma.subOrder.findUniqueOrThrow({
        where: { id: sub },
        include: { parcels: true, order: true },
      });

    it('captures and picks up in one go', async () => {
      const { sub, seller, request } = await taken();
      expect(await requestPickup(ctx, sub, request)).toEqual({ status: 'succeeded' });
      const s = await state(sub);
      expect(s).toMatchObject({
        auth: 'captured',
        capture: 'succeeded',
        journals: ['sale', 'commission'],
        events: ['payment_captured', 'picked_up'],
        outbox: ['payment.captured', 'suborder.picked_up'],
        audits: ['orders.payment_captured', 'orders.suborder_picked_up'],
      });
      const after = await row(sub);
      expect(after.status).toBe('picked_up');
      expect(after.pickedUpAt).not.toBeNull();
      expect(after.order.status).toBe('shipped');
      const event = await prisma.orderEvent.findFirstOrThrow({
        where: { subOrderId: sub, type: 'picked_up' },
      });
      expect(event).toMatchObject({ actorType: 'staff', actorAccountId: request.staffAccountId });
      expect(await escrow(seller)).toBe(1799n);
    });

    it('one of two parcels: the order is partially shipped', async () => {
      const { sub, request } = await taken({ parcels: 2 });
      await requestPickup(ctx, sub, request);
      expect((await row(sub)).order.status).toBe('partially_shipped');
    });

    it('twice at once: one capture; asked again later: same answer', async () => {
      const { sub, seller, request } = await taken();
      const g = gate();
      provider.next = [g.behaviour];
      ctx.timeoutMs = 5000;
      const first = requestPickup(ctx, sub, request);
      await g.reached;
      await expect(requestPickup(ctx, sub, request)).rejects.toMatchObject({
        code: 'PAYMENT_PENDING',
      });
      g.open();
      expect(await first).toEqual({ status: 'succeeded' });
      expect(await requestPickup(ctx, sub, request)).toEqual({ status: 'succeeded' });
      expect(provider.ops('capture')).toHaveLength(1);
      expect((await state(sub)).events).toEqual(['payment_captured', 'picked_up']);
      expect(await escrow(seller)).toBe(1799n);
    });

    it('wrong code, somebody else, not packed: refused without a provider call', async () => {
      const { sub, request } = await taken();
      await expect(
        requestPickup(ctx, sub, { ...request, parcelCode: 'P-22222' }),
      ).rejects.toMatchObject({ code: 'CODE_INVALID' });
      await expect(
        requestPickup(ctx, sub, { ...request, staffAccountId: randomUUID() }),
      ).rejects.toMatchObject({ code: 'NOT_ASSIGNED' });
      await prisma.subOrder.update({ where: { id: sub }, data: { status: 'cancelled' } });
      await expect(requestPickup(ctx, sub, request)).rejects.toMatchObject({
        code: 'INVALID_STATE',
      });
      expect(provider.calls).toEqual([]);
      expect((await state(sub)).capture).toBeNull();
    });

    it('declined: stays packed with the same person; the third time it is taken away', async () => {
      const { sub, request } = await taken();
      provider.next = [{ failed: 'no' }, { failed: 'no' }, { failed: 'no' }];
      for (let i = 0; i < 2; i++) {
        expect(await requestPickup(ctx, sub, request)).toEqual({
          status: 'failed',
          code: 'no',
          final: false,
        });
        const after = await row(sub);
        expect(after.status).toBe('packed');
        expect(after.parcels[0]?.assignedTo).toBe(request.staffAccountId);
      }
      expect(await requestPickup(ctx, sub, request)).toEqual({
        status: 'failed',
        code: 'no',
        final: true,
      });
      const after = await row(sub);
      expect(after.status).toBe('packed');
      expect(after.parcels[0]).toMatchObject({ assignedTo: null, assignedAt: null });
      expect((await state(sub)).journals).toEqual([]);
    });

    it('a hold that has run out is final at once', async () => {
      const { sub, request } = await taken({ authExpiresAt: new Date(Date.now() - 1000) });
      expect(await requestPickup(ctx, sub, request)).toEqual({
        status: 'failed',
        code: 'authorization_expired',
        final: true,
      });
      expect((await row(sub)).parcels[0]?.assignedTo).toBeNull();
      expect(provider.calls).toEqual([]);
    });

    it('no answer: stays packed; the settle job picks it up for the same person', async () => {
      const { sub, seller, request } = await taken();
      provider.afterMove = 'throw';
      expect(await requestPickup(ctx, sub, request)).toEqual({ status: 'pending' });
      expect((await row(sub)).status).toBe('packed');
      await due(sub);
      expect((await settlePending(ctx)).settled).toBe(1);
      expect((await row(sub)).status).toBe('picked_up');
      const event = await prisma.orderEvent.findFirstOrThrow({
        where: { subOrderId: sub, type: 'picked_up' },
      });
      expect(event).toMatchObject({ actorType: 'staff', actorAccountId: request.staffAccountId });
      expect(provider.moved.size).toBe(1);
      expect(await escrow(seller)).toBe(1799n);
    });

    it('all or nothing when the second transaction fails', async () => {
      const { sub, request } = await taken();
      ctx.prisma = failingOnce('auditEvent');
      expect(await requestPickup(ctx, sub, request)).toEqual({ status: 'pending' });
      expect((await row(sub)).status).toBe('packed');
      expect((await state(sub)).journals).toEqual([]);
    });

    it('cancel while the capture runs is refused; after it too', async () => {
      const { sub, request } = await taken();
      const g = gate();
      provider.next = [g.behaviour];
      ctx.timeoutMs = 5000;
      const running = requestPickup(ctx, sub, request);
      await g.reached;
      await expect(requestVoid(ctx, sub, staff)).rejects.toMatchObject({ code: 'PAYMENT_PENDING' });
      g.open();
      await running;
      await expect(requestVoid(ctx, sub, staff)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    });

    it('cash on delivery: picked up, no money', async () => {
      const { sub, request } = await taken({ paymentMethodType: 'cod' });
      expect(await requestPickup(ctx, sub, request)).toEqual({ status: 'succeeded' });
      expect((await row(sub)).status).toBe('picked_up');
      expect(await state(sub)).toMatchObject({
        capture: null,
        journals: [],
        events: ['picked_up'],
      });
    });
  });

  describe('capture', () => {
    it('takes nothing while the payment check runs (plan/55 FR-T7)', async () => {
      const { sub } = await one();
      const { orderId } = await prisma.subOrder.findUniqueOrThrow({ where: { id: sub } });
      const hold = (data: { heldAt?: Date; holdReleasedAt?: Date }) =>
        prisma.order.update({ where: { id: orderId }, data });
      await hold({ heldAt: new Date() });
      await expect(requestCapture(ctx, sub, staff)).rejects.toMatchObject({
        code: 'ORDER_ON_HOLD',
      });
      expect(await state(sub)).toMatchObject({ auth: 'authorized', capture: null, journals: [] });
      expect(provider.calls).toEqual([]);
      await hold({ holdReleasedAt: new Date() });
      expect(await requestCapture(ctx, sub, staff)).toEqual({ status: 'succeeded' });
    });

    it('takes the money once and writes everything together', async () => {
      const { sub, seller } = await one();
      expect(await requestCapture(ctx, sub, staff)).toEqual({ status: 'succeeded' });
      const s = await state(sub);
      expect(s).toMatchObject({
        auth: 'captured',
        capture: 'succeeded',
        journals: ['sale', 'commission'],
        events: ['payment_captured'],
        outbox: ['payment.captured'],
        audits: ['orders.payment_captured'],
      });
      expect(s.captureRow?.idempotencyKey).toBe(`capture:${sub}:1`);
      expect(s.captureRow?.providerRef).toBe(`ref_capture:${sub}:1`);
      expect(provider.calls).toEqual([
        { op: 'capture', key: `capture:${sub}:1`, amountMinor: 2704n },
      ]);
      expect(await escrow(seller)).toBe(1799n);
    });

    it('changes the status of a packed parcel only', async () => {
      const { sub } = await one();
      await requestCapture(ctx, sub, staff);
      expect((await prisma.subOrder.findUniqueOrThrow({ where: { id: sub } })).status).toBe(
        'confirmed',
      );
    });

    it('asked again: same answer, no second call or journal', async () => {
      const { sub, seller } = await one();
      await requestCapture(ctx, sub, staff);
      expect(await requestCapture(ctx, sub, staff)).toEqual({ status: 'succeeded' });
      expect(provider.calls).toHaveLength(1);
      expect(await escrow(seller)).toBe(1799n);
    });

    it('holds no lock and no open transaction while the provider is called', async () => {
      const { sub } = await one();
      const g = gate();
      provider.next = [g.behaviour];
      ctx.timeoutMs = 5000;
      const running = requestCapture(ctx, sub, staff);
      await g.reached;
      const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT s.id FROM orders.sub_order s JOIN payment.authorization a ON a.sub_order_id = s.id
        WHERE s.id = ${sub}::uuid FOR UPDATE NOWAIT`;
      expect(rows).toHaveLength(1);
      expect((await state(sub)).capture).toBe('pending');
      g.open();
      expect(await running).toEqual({ status: 'succeeded' });
    });

    it('final decline: failed, hold stays, no ledger', async () => {
      const { sub, seller } = await one();
      provider.next = [{ failed: 'card_declined' }];
      expect(await requestCapture(ctx, sub, staff)).toEqual({
        status: 'failed',
        code: 'card_declined',
        final: false,
      });
      expect(await state(sub)).toMatchObject({
        auth: 'authorized',
        capture: 'failed',
        journals: [],
        events: ['payment_capture_failed'],
        outbox: ['payment.capture_failed'],
      });
      expect(await escrow(seller)).toBe(0n);
    });

    it('a new try after a decline has a new key; the 4th try is refused', async () => {
      const { sub } = await one();
      provider.next = [{ failed: 'a' }, { failed: 'b' }, { failed: 'c' }];
      for (let i = 0; i < 3; i++) await requestCapture(ctx, sub, staff);
      expect(provider.calls.map((c) => c.key)).toEqual([1, 2, 3].map((n) => `capture:${sub}:${n}`));
      await expect(requestCapture(ctx, sub, staff)).rejects.toMatchObject({
        code: 'CAPTURE_LIMIT',
      });
      expect(provider.calls).toHaveLength(3);
    });

    it('a try after a decline can succeed', async () => {
      const { sub, seller } = await one();
      provider.next = [{ failed: 'a' }];
      await requestCapture(ctx, sub, staff);
      expect(await requestCapture(ctx, sub, staff)).toEqual({ status: 'succeeded' });
      expect((await state(sub)).captureRow?.failureCode).toBeNull();
      expect(await escrow(seller)).toBe(1799n);
    });

    it.each(['throw', 'hang'] as const)('unknown outcome (%s) stays pending', async (b) => {
      const { sub } = await one();
      provider.next = [b];
      expect(await requestCapture(ctx, sub, staff)).toEqual({ status: 'pending' });
      expect(await state(sub)).toMatchObject({
        auth: 'authorized',
        capture: 'pending',
        journals: [],
      });
      await expect(requestCapture(ctx, sub, staff)).rejects.toMatchObject({
        code: 'PAYMENT_PENDING',
      });
      await expect(requestVoid(ctx, sub, staff)).rejects.toMatchObject({ code: 'PAYMENT_PENDING' });
      await expect(requestRefund(ctx, sub, 'full', staff)).rejects.toMatchObject({
        code: 'PAYMENT_PENDING',
      });
      expect(provider.calls).toHaveLength(1);
    });

    it('expired hold: failed without a provider call', async () => {
      const { sub } = await one({ authExpiresAt: new Date(Date.now() - 1000) });
      for (let i = 0; i < 2; i++) {
        expect(await requestCapture(ctx, sub, staff)).toEqual({
          status: 'failed',
          code: 'authorization_expired',
          final: true,
        });
      }
      expect((await state(sub)).auth).toBe('expired');
      expect(provider.calls).toHaveLength(0);
    });

    it.each([
      ['a COD parcel', { paymentMethodType: 'cod' }, 'INVALID_STATE'],
      ['a cancelled parcel', { status: 'cancelled' }, 'INVALID_STATE'],
      ['another authorized amount', { authAmount: 2703n }, 'AMOUNT_MISMATCH'],
      ['no saved commission', { commissionMinor: null }, 'INVALID_AMOUNT'],
    ] as const)('refuses %s before calling the provider', async (_name, options, code) => {
      const { sub } = await one(options);
      await expect(requestCapture(ctx, sub, staff)).rejects.toMatchObject({ code });
      expect(provider.calls).toHaveLength(0);
      expect((await state(sub)).capture).toBeNull();
    });

    it('refuses a COD parcel even when an authorization row exists', async () => {
      const { sub } = await one();
      const { orderId } = await prisma.subOrder.findUniqueOrThrow({ where: { id: sub } });
      await prisma.order.update({ where: { id: orderId }, data: { paymentMethodType: 'cod' } });
      for (const run of [
        () => requestCapture(ctx, sub, staff),
        () => requestVoid(ctx, sub, staff),
        () => requestRefund(ctx, sub, 'full', staff),
      ]) {
        await expect(run()).rejects.toMatchObject({ code: 'INVALID_STATE' });
      }
      expect(provider.calls).toHaveLength(0);
    });

    it('waits for a status change that holds the sub-order', async () => {
      const { sub } = await one();
      const g = gate();
      const change = prisma.$transaction(
        async (tx) => {
          await tx.subOrder.update({ where: { id: sub }, data: { status: 'cancelled' } });
          await g.behaviour();
        },
        { timeout: 10_000 },
      );
      await g.reached;
      const capture = requestCapture(ctx, sub, staff);
      const refused = expect(capture).rejects.toMatchObject({ code: 'INVALID_STATE' });
      await new Promise((r) => setTimeout(r, 200));
      g.open();
      await change;
      await refused;
      expect(provider.calls).toHaveLength(0);
    });

    it('unknown sub-order', async () => {
      await expect(requestCapture(ctx, randomUUID(), staff)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('two at the same time: one provider operation', async () => {
      const { sub, seller } = await one();
      const results = await Promise.allSettled([
        requestCapture(ctx, sub, staff),
        requestCapture(ctx, sub, staff),
        requestCapture(ctx, sub, staff),
      ]);
      expect(provider.calls).toHaveLength(1);
      expect(results.filter((r) => r.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
      for (const r of results) {
        if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'PAYMENT_PENDING' });
      }
      expect(await escrow(seller)).toBe(1799n);
    });

    it.each(['ledgerJournal', 'orderOutbox', 'auditEvent'] as const)(
      'a failing %s write rolls back the whole result; the sweeper finishes',
      async (model) => {
        const { sub, seller } = await one();
        const out = await requestCapture({ ...ctx, prisma: failingOnce(model) }, sub, staff);
        expect(out).toEqual({ status: 'pending' });
        expect(await state(sub)).toMatchObject({
          auth: 'authorized',
          capture: 'pending',
          journals: [],
          events: [],
          outbox: [],
          audits: [],
        });
        await due(sub);
        expect(await settlePending(ctx)).toEqual({ settled: 1, stillPending: 0 });
        expect(await state(sub)).toMatchObject({
          auth: 'captured',
          capture: 'succeeded',
          events: ['payment_captured'],
        });
        expect(new Set(provider.calls.map((c) => c.key)).size).toBe(1);
        expect(await escrow(seller)).toBe(1799n);
      },
    );
  });

  describe('void', () => {
    it('gives the hold back without a ledger entry, once', async () => {
      const { sub } = await one();
      expect(await requestVoid(ctx, sub, staff)).toEqual({ status: 'succeeded' });
      expect(await requestVoid(ctx, sub, staff)).toEqual({ status: 'succeeded' });
      expect(await state(sub)).toMatchObject({
        auth: 'voided',
        journals: [],
        events: ['payment_voided'],
        outbox: ['payment.voided'],
        audits: ['orders.payment_voided'],
      });
      expect(provider.calls).toHaveLength(1);
      await expect(requestCapture(ctx, sub, staff)).rejects.toMatchObject({
        code: 'INVALID_STATE',
      });
    });

    it('unknown, then works', async () => {
      const { sub } = await one();
      provider.next = ['throw'];
      expect(await requestVoid(ctx, sub, staff)).toEqual({ status: 'pending' });
      expect((await state(sub)).auth).toBe('void_pending');
      await expect(requestCapture(ctx, sub, staff)).rejects.toMatchObject({
        code: 'PAYMENT_PENDING',
      });
      await expect(requestVoid(ctx, sub, staff)).rejects.toMatchObject({ code: 'PAYMENT_PENDING' });
      await due(sub);
      expect(await settlePending(ctx)).toEqual({ settled: 1, stillPending: 0 });
      expect((await state(sub)).auth).toBe('voided');
      expect(new Set(provider.calls.map((c) => c.key)).size).toBe(1);
    });

    it('final refusal is never shown as voided; a later try has a new key', async () => {
      const { sub } = await one();
      provider.next = [{ failed: 'no' }];
      expect(await requestVoid(ctx, sub, staff)).toEqual({ status: 'failed', code: 'no' });
      expect(await state(sub)).toMatchObject({
        auth: 'authorized',
        events: ['payment_void_failed'],
      });
      expect(errors).toContain('payment void refused by the provider');
      expect(await requestVoid(ctx, sub, staff)).toEqual({ status: 'succeeded' });
      expect(new Set(provider.calls.map((c) => c.key)).size).toBe(2);
    });

    it('expired hold: already free, no provider call', async () => {
      const { sub } = await one({ authExpiresAt: new Date(Date.now() - 1000) });
      for (let i = 0; i < 2; i++) {
        expect(await requestVoid(ctx, sub, staff)).toEqual({ status: 'succeeded' });
      }
      expect(await state(sub)).toMatchObject({ auth: 'expired', events: [], journals: [] });
      expect(provider.calls).toHaveLength(0);
    });

    it('a captured payment is never marked expired', async () => {
      const { sub } = await one();
      await requestCapture(ctx, sub, staff);
      await prisma.paymentAuthorization.update({
        where: { subOrderId: sub },
        data: { authExpiresAt: new Date(Date.now() - 1000) },
      });
      await expect(requestVoid(ctx, sub, staff)).rejects.toMatchObject({ code: 'INVALID_STATE' });
      expect((await state(sub)).auth).toBe('captured');
    });

    it('possible after a declined capture, not after a captured one', async () => {
      const declined = await one();
      provider.next = [{ failed: 'x' }];
      await requestCapture(ctx, declined.sub, staff);
      expect(await requestVoid(ctx, declined.sub, staff)).toEqual({ status: 'succeeded' });

      const captured = await one();
      await requestCapture(ctx, captured.sub, staff);
      await expect(requestVoid(ctx, captured.sub, staff)).rejects.toMatchObject({
        code: 'INVALID_STATE',
      });
    });

    it('a late answer after the sweeper finished changes nothing', async () => {
      const { sub } = await one();
      const g = gate();
      provider.next = [g.behaviour];
      ctx.timeoutMs = 10_000;
      const late = requestVoid(ctx, sub, staff);
      await g.reached;
      await due(sub);
      await settlePending(ctx);
      g.open();
      expect(await late).toEqual({ status: 'succeeded' });
      expect(await state(sub)).toMatchObject({ auth: 'voided', events: ['payment_voided'] });
    });

    it('a late answer of an older try does not touch the newer one', async () => {
      const { sub } = await one();
      const g = gate();
      provider.next = [g.behaviour, { failed: 'no' }, 'throw'];
      ctx.timeoutMs = 10_000;
      const late = requestVoid(ctx, sub, staff);
      await g.reached;
      await due(sub);
      await settlePending(ctx); // try 1 is refused
      await requestVoid(ctx, sub, staff); // try 2, unknown
      g.open();
      expect(await late).toEqual({ status: 'pending' });
      expect((await state(sub)).auth).toBe('void_pending');
    });

    it('capture and void at the same time: exactly one wins (20 rounds)', async () => {
      for (let i = 0; i < 20; i++) {
        const { sub, seller } = await one();
        const before = provider.calls.length;
        await Promise.allSettled(
          i % 2
            ? [requestCapture(ctx, sub, staff), requestVoid(ctx, sub, staff)]
            : [requestVoid(ctx, sub, staff), requestCapture(ctx, sub, staff)],
        );
        expect(provider.calls.length - before).toBe(1);
        const s = await state(sub);
        expect(['captured', 'voided']).toContain(s.auth);
        expect(await escrow(seller)).toBe(s.auth === 'captured' ? 1799n : 0n);
      }
    });
  });

  describe('refund', () => {
    async function captured(o: SeedOptions = {}) {
      const r = await one(o);
      await requestCapture(ctx, r.sub, staff);
      return r;
    }

    it.each([
      ['full', 2704n],
      ['buyer_refused', 2164n],
    ] as const)('%s pays back the right amount, once', async (kind, amount) => {
      const { sub, seller } = await captured();
      expect(await requestRefund(ctx, sub, kind, staff)).toEqual({ status: 'succeeded' });
      expect(await requestRefund(ctx, sub, kind, staff)).toEqual({ status: 'succeeded' });
      const s = await state(sub);
      expect(s.refund).toEqual(['succeeded']);
      expect(s.refundRow).toMatchObject({ amountMinor: amount, reason: kind });
      expect(s.journals).toEqual(['sale', 'commission', 'refund', 'commission_reversal']);
      expect(s.events).toEqual(['payment_captured', 'payment_refunded']);
      expect(provider.ops('refund')).toEqual([
        { op: 'refund', key: `refund:${sub}:1`, amountMinor: amount },
      ]);
      expect(await escrow(seller)).toBe(0n);
    });

    it('written in the caller transaction: rolled back with it, finished afterwards', async () => {
      const { sub, seller } = await captured();
      await expect(
        prisma.$transaction(async (tx) => {
          await beginRefund(tx, sub, 'full');
          throw new Error('stop');
        }),
      ).rejects.toThrow('stop');
      expect((await state(sub)).refund).toEqual([]);

      const call = await prisma.$transaction((tx) => beginRefund(tx, sub, 'full'));
      if (!call) throw new Error('no call');
      expect(provider.ops('refund')).toHaveLength(0);
      expect(await runRefund(ctx, call, staff)).toEqual({ status: 'succeeded' });
      expect(await escrow(seller)).toBe(0n);
      expect(await prisma.$transaction((tx) => beginRefund(tx, sub, 'full'))).toBeNull();
    });

    it('in the caller transaction, never finished: the sweeper does it', async () => {
      const { sub } = await captured();
      await prisma.$transaction((tx) => beginRefund(tx, sub, 'buyer_refused'));
      await due(sub);
      await settlePending(ctx);
      expect((await state(sub)).refundRow).toMatchObject({
        status: 'succeeded',
        amountMinor: 2164n,
      });
    });

    it('nothing to pay back for COD', async () => {
      const { sub } = await one({ paymentMethodType: 'cod' });
      expect(await prisma.$transaction((tx) => beginRefund(tx, sub, 'full'))).toBeNull();
    });

    it('refused in another way afterwards', async () => {
      const { sub } = await captured();
      await requestRefund(ctx, sub, 'buyer_refused', staff);
      await expect(requestRefund(ctx, sub, 'full', staff)).rejects.toMatchObject({
        code: 'INVALID_STATE',
      });
    });

    it('not before a capture, not for COD', async () => {
      const a = await one();
      await expect(requestRefund(ctx, a.sub, 'full', staff)).rejects.toMatchObject({
        code: 'INVALID_STATE',
      });
      provider.next = [{ failed: 'x' }];
      await requestCapture(ctx, a.sub, staff);
      await expect(requestRefund(ctx, a.sub, 'full', staff)).rejects.toMatchObject({
        code: 'INVALID_STATE',
      });
      const b = await one({ paymentMethodType: 'cod' });
      await expect(requestRefund(ctx, b.sub, 'full', staff)).rejects.toMatchObject({
        code: 'INVALID_STATE',
      });
      expect(provider.ops('refund')).toHaveLength(0);
    });

    it('never more than was captured', async () => {
      const { sub } = await captured();
      await prisma.paymentCapture.update({
        where: { subOrderId: sub },
        data: { amountMinor: 2703n },
      });
      await expect(requestRefund(ctx, sub, 'full', staff)).rejects.toMatchObject({
        code: 'AMOUNT_MISMATCH',
      });
    });

    it('not after the money was released to the seller', async () => {
      const { sub, seller } = await captured();
      await prisma.$transaction((tx) =>
        postJournal(tx, {
          type: 'release',
          refType: 'sub_order',
          refId: sub,
          lines: [
            { account: ledgerAccounts.escrow(seller), debitMinor: 1799n, creditMinor: 0n },
            { account: ledgerAccounts.sellerAvailable(seller), debitMinor: 0n, creditMinor: 1799n },
          ],
        }),
      );
      await expect(requestRefund(ctx, sub, 'full', staff)).rejects.toMatchObject({
        code: 'INVALID_STATE',
      });
    });

    it('final refusal stays failed and is not repeated by the sweeper; asked again it works', async () => {
      const { sub, seller } = await captured();
      provider.next = [{ failed: 'card_closed' }];
      expect(await requestRefund(ctx, sub, 'full', staff)).toEqual({
        status: 'failed',
        code: 'card_closed',
      });
      await due(sub);
      expect(await settlePending(ctx)).toEqual({ settled: 0, stillPending: 0 });
      expect(await state(sub)).toMatchObject({
        refund: ['failed'],
        journals: ['sale', 'commission'],
        events: ['payment_captured', 'payment_refund_failed'],
      });
      expect(errors).toContain('payment refund refused by the provider, needs an admin');
      expect(await escrow(seller)).toBe(1799n);

      expect(await requestRefund(ctx, sub, 'full', staff)).toEqual({ status: 'succeeded' });
      expect(provider.ops('refund').map((c) => c.key)).toEqual([
        `refund:${sub}:1`,
        `refund:${sub}:2`,
      ]);
      expect((await state(sub)).refund).toEqual(['succeeded']);
      expect(await escrow(seller)).toBe(0n);
    });

    it('several at the same time: one refund', async () => {
      const { sub, seller } = await captured();
      await Promise.allSettled(
        Array.from({ length: 4 }, () => requestRefund(ctx, sub, 'full', staff)),
      );
      expect(provider.ops('refund')).toHaveLength(1);
      expect((await state(sub)).refund).toEqual(['succeeded']);
      expect(await escrow(seller)).toBe(0n);
    });

    it('answer lost after the money moved: the sweeper finishes with the same key', async () => {
      const { sub, seller } = await captured();
      provider.afterMove = 'throw';
      expect(await requestRefund(ctx, sub, 'full', staff)).toEqual({ status: 'pending' });
      await expect(requestRefund(ctx, sub, 'full', staff)).rejects.toMatchObject({
        code: 'PAYMENT_PENDING',
      });
      await due(sub);
      expect(await settlePending(ctx)).toEqual({ settled: 1, stillPending: 0 });
      expect(new Set(provider.ops('refund').map((c) => c.key)).size).toBe(1);
      expect(await escrow(seller)).toBe(0n);
    });

    it('a late answer after the sweeper finished changes nothing', async () => {
      const { sub, seller } = await captured();
      const g = gate();
      provider.next = [g.behaviour];
      ctx.timeoutMs = 10_000;
      const late = requestRefund(ctx, sub, 'full', staff);
      await g.reached;
      await due(sub);
      await settlePending(ctx);
      g.open();
      expect(await late).toEqual({ status: 'succeeded' });
      expect((await state(sub)).events).toEqual(['payment_captured', 'payment_refunded']);
      expect(await escrow(seller)).toBe(0n);
    });

    it('a failing ledger write leaves the refund pending', async () => {
      const { sub, seller } = await captured();
      expect(
        // The release check of step 1 reads the journals too, so fail at the outbox.
        await requestRefund({ ...ctx, prisma: failingOnce('orderOutbox') }, sub, 'full', staff),
      ).toEqual({ status: 'pending' });
      expect((await state(sub)).journals).toEqual(['sale', 'commission']);
      await due(sub);
      await settlePending(ctx);
      expect(await escrow(seller)).toBe(0n);
    });
  });

  describe('sweeper', () => {
    it('crash before the provider call', async () => {
      const { sub, seller } = await one();
      provider.next = ['throw'];
      await requestCapture(ctx, sub, staff);
      expect(provider.moved.size).toBe(0);
      await due(sub);
      expect(await settlePending(ctx)).toEqual({ settled: 1, stillPending: 0 });
      expect(provider.calls.map((c) => c.key)).toEqual([`capture:${sub}:1`, `capture:${sub}:1`]);
      expect(await escrow(seller)).toBe(1799n);
      const event = await prisma.orderEvent.findFirstOrThrow({ where: { subOrderId: sub } });
      expect(event.actorType).toBe('system');
    });

    it('crash after the provider took the money', async () => {
      const { sub, seller } = await one();
      provider.afterMove = 'throw';
      expect(await requestCapture(ctx, sub, staff)).toEqual({ status: 'pending' });
      await due(sub);
      await settlePending(ctx);
      expect(provider.moved.size).toBe(1);
      expect(await state(sub)).toMatchObject({ capture: 'succeeded', auth: 'captured' });
      expect(await escrow(seller)).toBe(1799n);
    });

    it('leaves a fresh operation alone', async () => {
      const { sub } = await one();
      provider.next = ['throw'];
      await requestCapture(ctx, sub, staff);
      expect(await settlePending(ctx)).toEqual({ settled: 0, stillPending: 0 });
      expect(provider.calls).toHaveLength(1);
    });

    it('a late answer after the sweeper finished changes nothing', async () => {
      const { sub, seller } = await one();
      const g = gate();
      provider.next = [g.behaviour];
      ctx.timeoutMs = 10_000;
      const late = requestCapture(ctx, sub, staff);
      await g.reached;
      await due(sub);
      expect(await settlePending(ctx)).toEqual({ settled: 1, stillPending: 0 });
      g.open();
      expect(await late).toEqual({ status: 'succeeded' });
      expect(await state(sub)).toMatchObject({
        journals: ['sale', 'commission'],
        events: ['payment_captured'],
        outbox: ['payment.captured'],
      });
      expect(await escrow(seller)).toBe(1799n);
    });

    it('a late decline of an older try does not touch the newer one', async () => {
      const { sub } = await one();
      const g = gate();
      provider.next = [g.behaviour, { failed: 'sweeper_declined' }, 'throw'];
      ctx.timeoutMs = 10_000;
      const late = requestCapture(ctx, sub, staff);
      await g.reached;
      await due(sub);
      await settlePending(ctx); // try 1 is declined
      expect(await requestCapture(ctx, sub, staff)).toEqual({ status: 'pending' }); // try 2
      g.open();
      expect(await late).toEqual({ status: 'pending' });
      expect((await state(sub)).captureRow).toMatchObject({ status: 'pending', tryNo: 2 });
    });

    it('two sweepers at once call the provider once per operation', async () => {
      const { subs } = await seed({ parcels: 6 });
      for (const sub of subs) {
        provider.next = ['throw'];
        await requestCapture(ctx, sub, staff);
        await due(sub);
      }
      provider.calls = [];
      const results = await Promise.all([
        settlePending(ctx),
        settlePending(ctx),
        settlePending(ctx),
      ]);
      expect(results.reduce((n, r) => n + r.settled, 0)).toBe(6);
      expect(provider.calls).toHaveLength(6);
      expect(new Set(provider.calls.map((c) => c.key)).size).toBe(6);
    });

    it('two sweepers at once call the provider once per void and refund', async () => {
      const { subs } = await seed({ parcels: 6 });
      for (const [i, sub] of subs.entries()) {
        if (i % 2) await requestCapture(ctx, sub, staff);
        provider.next = ['throw'];
        await (i % 2 ? requestRefund(ctx, sub, 'full', staff) : requestVoid(ctx, sub, staff));
        await due(sub);
      }
      provider.calls = [];
      provider.next = Array.from({ length: 6 }, (): Behaviour => 'throw');
      const results = await Promise.all([settlePending(ctx), settlePending(ctx)]);
      expect(results.reduce((n, r) => n + r.stillPending, 0)).toBe(6);
      expect(provider.calls).toHaveLength(6);
    });

    it('an error while reading one row does not stop the others', async () => {
      const { subs } = await seed({ parcels: 2 });
      for (const sub of subs) {
        provider.next = ['throw'];
        await requestCapture(ctx, sub, staff);
        await due(sub);
      }
      let armed = true;
      const flaky = new Proxy(prisma, {
        get(target, prop, receiver) {
          if (armed && prop === 'paymentCapture') {
            armed = false;
            throw new Error('connection lost');
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      expect(await settlePending({ ...ctx, prisma: flaky })).toEqual({
        settled: 1,
        stillPending: 1,
      });
      expect(errors).toContain('payment settle failed');
    });

    it('waits 1, 2, 5, 15, 60 minutes and never gives up', async () => {
      expect([1, 2, 3, 4, 5, 99].map(backoffSeconds)).toEqual([60, 120, 300, 900, 3600, 3600]);
      const { sub } = await one();
      provider.next = ['throw'];
      await requestCapture(ctx, sub, staff);
      for (const [attempts, wait] of [
        [2, 120],
        [3, 300],
        [4, 900],
        [5, 3600],
        [6, 3600],
      ] as const) {
        await due(sub);
        provider.next = ['throw'];
        expect(await settlePending(ctx)).toEqual({ settled: 0, stillPending: 1 });
        const row = await prisma.paymentCapture.findUniqueOrThrow({ where: { subOrderId: sub } });
        expect(row.attempts).toBe(attempts);
        const seconds = (row.nextAttemptAt.getTime() - Date.now()) / 1000;
        expect(Math.abs(seconds - wait)).toBeLessThan(20);
      }
      await prisma.paymentCapture.update({ where: { subOrderId: sub }, data: { attempts: 9 } });
      await due(sub);
      provider.next = ['throw'];
      await settlePending(ctx);
      expect(errors).toContain('payment operation still pending after many attempts');
    });

    it('one broken row does not stop the others', async () => {
      const broken = await one();
      const fine = await one();
      for (const { sub } of [broken, fine]) {
        provider.next = ['throw'];
        await requestCapture(ctx, sub, staff);
      }
      await prisma.subOrder.update({
        where: { id: broken.sub },
        data: { commissionMinor: null },
      });
      await due(broken.sub);
      await due(fine.sub);
      expect(await settlePending(ctx)).toEqual({ settled: 1, stillPending: 1 });
      expect((await state(fine.sub)).capture).toBe('succeeded');
      expect((await state(broken.sub)).capture).toBe('pending');
      expect(errors).toContain('payment result could not be saved, stays pending');
    });

    it('finishes captures, refunds and voids in one run', async () => {
      const c = await one();
      const r = await one();
      const v = await one();
      await requestCapture(ctx, r.sub, staff);
      provider.next = ['throw', 'throw', 'throw'];
      await requestCapture(ctx, c.sub, staff);
      await requestRefund(ctx, r.sub, 'full', staff);
      await requestVoid(ctx, v.sub, staff);
      for (const x of [c, r, v]) await due(x.sub);
      expect(await settlePending(ctx)).toEqual({ settled: 3, stillPending: 0 });
      expect((await state(c.sub)).capture).toBe('succeeded');
      expect((await state(r.sub)).refund).toEqual(['succeeded']);
      expect((await state(v.sub)).auth).toBe('voided');
    });

    it('respects the batch size', async () => {
      const { subs } = await seed({ parcels: 3 });
      for (const sub of subs) {
        provider.next = ['throw'];
        await requestCapture(ctx, sub, staff);
        await due(sub);
      }
      expect((await settlePending(ctx, 2)).settled).toBe(2);
    });
  });

  it('parcels of one order do not wait for each other', async () => {
    const { subs } = await seed({ parcels: 2 });
    const [a = '', b = ''] = subs;
    const g = gate();
    provider.next = [g.behaviour];
    ctx.timeoutMs = 10_000;
    const slow = requestCapture(ctx, a, staff);
    await g.reached;
    expect(await requestCapture(ctx, b, staff)).toEqual({ status: 'succeeded' });
    expect(await requestRefund(ctx, b, 'full', staff)).toEqual({ status: 'succeeded' });
    g.open();
    expect(await slow).toEqual({ status: 'succeeded' });
  });
});
