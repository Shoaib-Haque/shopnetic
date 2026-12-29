import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { AdminOrdersService } from './admin-orders.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

describe.skipIf(!hasDb)('Admin order search (integration)', () => {
  const tag = randomUUID().slice(0, 8);
  let prisma: PrismaClient;
  let service: AdminOrdersService;
  const accounts: string[] = [];
  const orders: string[] = [];

  /** An account with one order; returns the order number. */
  async function buyer(email: string, plane: 'marketplace' | 'staff' = 'marketplace') {
    const orderNumber = `SN-${randomUUID().slice(0, 20)}`;
    const account = await prisma.account.create({ data: { email, plane, status: 'active' } });
    accounts.push(account.id);
    const order = await prisma.order.create({
      data: {
        orderNumber,
        accountId: account.id,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        itemsSubtotalMinor: 100n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 100n,
        shippingAddress: {},
      },
    });
    orders.push(order.id);
    return orderNumber;
  }
  const find = async (q: string) =>
    (await service.list({ q, limit: 100 })).data.map((o) => o.orderNumber).sort();

  beforeAll(() => {
    prisma = getPrismaClient();
    service = Reflect.construct(AdminOrdersService, [prisma]);
  });
  afterAll(async () => {
    await prisma.order.deleteMany({ where: { id: { in: orders } } });
    await prisma.account.deleteMany({ where: { id: { in: accounts } } });
    await prisma.$disconnect();
  });

  it('finds a buyer by any part of the address, in upper and lower case, never staff', async () => {
    const order = await buyer(`Mary.${tag}@Example.test`);
    await buyer(`boss.${tag}@example.test`, 'staff');
    for (const q of [`mary.${tag}`, `RY.${tag.toUpperCase()}@EX`, `${tag}@example`]) {
      expect(await find(q)).toEqual([order]);
    }
    expect(await find(`boss.${tag}`)).toEqual([]);
  });

  it('takes %, _ and \\ in the text as they are', async () => {
    const plain = await buyer(`axb${tag}@example.test`);
    const underscore = await buyer(`a_b${tag}@example.test`);
    const percent = await buyer(`a%b${tag}@example.test`);
    const backslash = await buyer(`a\\b${tag}@example.test`);
    expect(await find(`a_b${tag}`)).toEqual([underscore]);
    expect(await find(`a%b${tag}`)).toEqual([percent]);
    expect(await find(`a\\b${tag}`)).toEqual([backslash]);
    expect(await find(`axb${tag}`)).toEqual([plain]);
    expect(await find(`a'b${tag}`)).toEqual([]);
  });

  it('stops at 50 buyers: the oldest accounts, the same ones every time', async () => {
    const numbers: string[] = [];
    for (let i = 0; i < 53; i++) numbers.push(await buyer(`many${i}-${tag}@example.test`));
    const first = await find(`-${tag}@example`);
    expect(first).toEqual(numbers.slice(0, 50).sort());
    expect(await find(`-${tag}@example`)).toEqual(first);
  });

  it('answers a text of one or two characters too', async () => {
    expect((await service.list({ q: '@e', limit: 20 })).data.length).toBeGreaterThan(0);
  });
});
