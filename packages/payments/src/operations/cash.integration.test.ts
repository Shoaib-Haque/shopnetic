import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { mayUseDatabase } from '../scratch-database.js';
import { accountBalance } from '../ledger/ledger.js';
import { collectCash, receiveCash, type CashHandinRequest } from './cash.js';

describe.skipIf(!mayUseDatabase())('Cash (integration)', () => {
  const prisma = getPrismaClient();

  /** The plan/42 example parcel, with the courier. */
  async function parcel(
    o: {
      method?: 'card' | 'cod';
      status?: 'picked_up' | 'packed';
      commission?: bigint | null;
    } = {},
  ): Promise<{ sub: string; seller: string }> {
    const seller = randomUUID();
    const order = await prisma.order.create({
      data: {
        orderNumber: `IT-${randomUUID().slice(0, 18)}`,
        accountId: randomUUID(),
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: o.method ?? 'cod',
        itemsSubtotalMinor: 1999n,
        shippingTotalMinor: 499n,
        taxTotalMinor: 206n,
        grandTotalMinor: 2704n,
        shippingAddress: {},
        subOrders: {
          create: {
            sellerId: seller,
            sellerNameSnapshot: 'itest',
            status: o.status ?? 'picked_up',
            itemsSubtotalMinor: 1999n,
            shippingMinor: 499n,
            taxMinor: 206n,
            totalMinor: 2704n,
            commissionBps: 1000,
            commissionMinor: o.commission === undefined ? 200n : o.commission,
          },
        },
      },
      include: { subOrders: true },
    });
    return { sub: order.subOrders[0]?.id ?? '', seller };
  }
  const person = async () =>
    (
      await prisma.account.create({
        data: { email: `itest-cash-${randomUUID()}@shopnetic.test`, plane: 'staff' },
      })
    ).id;
  const collect = (sub: string, staff: string) =>
    prisma.$transaction((tx) => collectCash(tx, sub, staff));
  const receive = (r: CashHandinRequest) => prisma.$transaction((tx) => receiveCash(tx, r));
  /** Debit minus credit. */
  const held = async (code: string) => {
    const b = await accountBalance(prisma, code);
    return b.debitMinor - b.creditMinor;
  };
  const request = (staffAccountId: string, o: Partial<CashHandinRequest> = {}) => ({
    id: randomUUID(),
    staffAccountId,
    confirmedBy: randomUUID(),
    expectedMinor: 2704n,
    receivedMinor: 2704n,
    note: null,
    ...o,
  });

  it('collects: cash with staff, sale and commission, one event, once', async () => {
    const staff = await person();
    const { sub, seller } = await parcel();
    await collect(sub, staff);
    expect(await held(`cash_with_staff:${staff}`)).toBe(2704n);
    expect(await held(`escrow:${seller}`)).toBe(-1799n);
    const journals = await prisma.ledgerJournal.findMany({ where: { refId: sub } });
    expect(journals.map((j) => j.type).sort()).toEqual(['cod_sale', 'commission']);
    const events = await prisma.orderEvent.findMany({ where: { subOrderId: sub } });
    expect(events.map((e) => e.type)).toEqual(['payment_cash_collected']);
    await expect(collect(sub, staff)).rejects.toThrow();
    expect(await held(`cash_with_staff:${staff}`)).toBe(2704n);
  });

  it.each([
    ['a card parcel', { method: 'card' }],
    ['a parcel that was not picked up', { status: 'packed' }],
    ['a parcel without a saved commission', { commission: null }],
  ] as const)('takes no money for %s', async (_name, options) => {
    const staff = await person();
    const { sub } = await parcel(options);
    await expect(collect(sub, staff)).rejects.toThrow();
    expect(await prisma.cashCollection.count({ where: { subOrderId: sub } })).toBe(0);
    expect(await held(`cash_with_staff:${staff}`)).toBe(0n);
  });

  it.each([
    ['exact', 5408n, 0n],
    ['short', 5400n, 8n],
    ['over', 5410n, -2n],
    ['nothing', 0n, 5408n],
  ])('hand-in of several parcels, %s', async (_name, receivedMinor, missing) => {
    const staff = await person();
    const a = await parcel();
    const b = await parcel();
    await collect(a.sub, staff);
    await collect(b.sub, staff);
    const office = await held('cash_office');
    const difference = await held('cash_difference');
    const r = request(staff, {
      expectedMinor: 5408n,
      receivedMinor,
      note: missing === 0n ? null : 'counted twice',
    });
    expect(await receive(r)).toBe(true);
    expect(await held(`cash_with_staff:${staff}`)).toBe(0n);
    expect((await held('cash_office')) - office).toBe(receivedMinor);
    expect((await held('cash_difference')) - difference).toBe(missing);
    const rows = await prisma.cashCollection.findMany({ where: { staffAccountId: staff } });
    expect(rows.map((c) => c.handinId)).toEqual([r.id, r.id]);
    // The answer was lost and it is sent again.
    expect(await receive(r)).toBe(false);
    await expect(receive({ ...r, receivedMinor: 1n })).rejects.toMatchObject({
      code: 'CASH_CHANGED',
    });
    expect((await held('cash_office')) - office).toBe(receivedMinor);
  });

  it('refuses own cash, an old amount and nothing to hand in', async () => {
    const staff = await person();
    await expect(receive(request(staff))).rejects.toMatchObject({ code: 'CASH_CHANGED' });
    await collect((await parcel()).sub, staff);
    await expect(receive(request(staff, { confirmedBy: staff }))).rejects.toMatchObject({
      code: 'OWN_CASH',
    });
    await expect(
      receive(request(staff, { expectedMinor: 2700n, receivedMinor: 2700n })),
    ).rejects.toMatchObject({ code: 'CASH_CHANGED' });
    expect(await held(`cash_with_staff:${staff}`)).toBe(2704n);
  });

  it('two people confirm at the same time: one hand-in', async () => {
    const staff = await person();
    await collect((await parcel()).sub, staff);
    const results = await Promise.allSettled([receive(request(staff)), receive(request(staff))]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await prisma.cashHandin.count({ where: { staffAccountId: staff } })).toBe(1);
    expect(await held(`cash_with_staff:${staff}`)).toBe(0n);
  });

  it('the same request twice at the same time: one hand-in', async () => {
    const staff = await person();
    await collect((await parcel()).sub, staff);
    const r = request(staff);
    expect((await Promise.all([receive(r), receive(r)])).sort()).toEqual([false, true]);
  });

  it('the database refuses own cash and a difference without a note', async () => {
    const staff = await person();
    const data = {
      id: randomUUID(),
      staffAccountId: staff,
      expectedMinor: 5n,
      receivedMinor: 4n,
      differenceMinor: -1n,
      confirmedBy: randomUUID(),
    };
    await expect(prisma.cashHandin.create({ data })).rejects.toThrow(/note_check/);
    await expect(
      prisma.cashHandin.create({ data: { ...data, note: 'x', confirmedBy: staff } }),
    ).rejects.toThrow(/not_own_check/);
  });
});
