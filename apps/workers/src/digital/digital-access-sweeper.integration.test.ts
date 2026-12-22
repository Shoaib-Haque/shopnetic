import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { sweepDigitalAccess } from './digital-access-sweeper.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);
const DAY = 86_400_000;

/** plan/51 DG-T20: the hourly digital job. */
describe.skipIf(!runDb)('Digital access sweeper (integration)', () => {
  let prisma: PrismaClient;
  const stamp = randomUUID().slice(0, 8);
  const now = new Date();
  const logger = { info: vi.fn(), warn: vi.fn() };
  const removed: string[] = [];
  const removeFile = vi.fn(async (key: string) => {
    removed.push(key);
    return true;
  });
  let sellerId = '';
  let staffId = '';
  let categoryId = '';

  beforeAll(async () => {
    prisma = getPrismaClient();
    const cat = await prisma.category.create({
      data: { slug: `dg4s-${stamp}`, nameI18n: { en: `DG4S ${stamp}` } },
    });
    categoryId = cat.id;
    const staff = await prisma.account.create({
      data: { email: `dg4s-staff-${stamp}@test.local`, plane: 'staff', status: 'active' },
    });
    staffId = staff.id;
    const acc = await prisma.account.create({
      data: { email: `dg4s-seller-${stamp}@test.local`, plane: 'marketplace', status: 'active' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: acc.id,
        legalName: 'DG4S LLC',
        country: 'US',
        status: 'approved',
        shop: { create: { displayName: 'DG4S Shop', slug: `dg4s-shop-${stamp}` } },
      },
    });
    sellerId = seller.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function offerOf(kind: 'digital_file' | 'digital_key', title: string) {
    const n = randomUUID().slice(0, 8);
    const p = await prisma.product.create({
      data: {
        titleI18n: { en: title },
        slug: `dg4s-${n}`,
        currency: 'USD',
        status: 'active',
        categoryId,
        kind,
      },
    });
    const v = await prisma.variant.create({
      data: {
        productId: p.id,
        skuCode: `DG4S-${n}`,
        comboSignature: `DG4S-${n}`,
        status: 'active',
      },
    });
    const o = await prisma.offer.create({
      data: {
        sellerId,
        variantId: v.id,
        priceMinor: 1000n,
        currency: 'USD',
        status: 'active',
        digitalApprovedAt: now,
        digitalApprovedBy: staffId,
      },
    });
    return { productId: p.id, variantId: v.id, offerId: o.id };
  }

  /** A delivered digital part with one file line and its access ending at `endsAt`. */
  async function fileAccess(item: Awaited<ReturnType<typeof offerOf>>, endsAt: Date) {
    const buyer = await prisma.account.create({
      data: { email: `dg4s-b-${randomUUID()}@test.local`, plane: 'marketplace', status: 'active' },
    });
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-DG4S-${randomUUID().slice(0, 8).toUpperCase()}`,
        accountId: buyer.id,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: 'card',
        placedAt: now,
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: {
          fullName: 'Buyer',
          line1: '1 Main St',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
        subOrders: {
          create: {
            sellerId,
            sellerNameSnapshot: 'DG4S Shop',
            status: 'delivered',
            kind: 'digital',
            deliveredAt: now,
            itemsSubtotalMinor: 1000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 1000n,
            commissionBps: 1000,
            commissionMinor: 100n,
            lines: {
              create: {
                ...item,
                titleSnapshot: { en: 'DG4S Guide' },
                qty: 1,
                unitPriceMinor: 1000n,
                lineTotalMinor: 1000n,
                taxMinor: 0n,
                changedMindReturnable: false,
              },
            },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
    });
    const sub = order.subOrders[0];
    const line = sub?.lines[0];
    if (!sub || !line) throw new Error('fixture');
    const access = await prisma.digitalAccess.create({
      data: {
        orderLineId: line.id,
        unitNo: 1,
        kind: 'file',
        buyerAccountId: buyer.id,
        releasedAt: new Date(endsAt.getTime() - 365 * DAY),
        endsAt,
      },
    });
    return { accessId: access.id, subId: sub.id };
  }

  const file = (
    offerId: string,
    data: {
      rootId: string;
      version: number;
      replacedAt?: Date;
      deleteAfter?: Date;
      scan?: 'clean' | 'waiting';
    },
  ) =>
    prisma.digitalFile.create({
      data: {
        offerId,
        rootId: data.rootId,
        version: data.version,
        name: `f-${data.version}.pdf`,
        storageKey: `digital/${offerId}/${randomUUID()}.pdf`,
        mime: 'application/pdf',
        sizeBytes: 10n,
        sha256: 'a'.repeat(64),
        scanStatus: data.scan ?? 'clean',
        ...(data.replacedAt ? { replacedAt: data.replacedAt } : {}),
        ...(data.deleteAfter ? { deleteAfter: data.deleteAfter } : {}),
      },
    });

  it('ends a year that is over, reminds once 30 days before, and leaves the rest', async () => {
    const book = await offerOf('digital_file', 'DG4S Guide');
    const over = await fileAccess(book, new Date(now.getTime() - 1000));
    const soon = await fileAccess(book, new Date(now.getTime() + 20 * DAY));
    const later = await fileAccess(book, new Date(now.getTime() + 200 * DAY));

    await sweepDigitalAccess({ prisma, removeFile, logger, now });
    const rows = await prisma.digitalAccess.findMany({
      where: { id: { in: [over.accessId, soon.accessId, later.accessId] } },
    });
    const by = (id: string) => rows.find((r) => r.id === id);
    expect(by(over.accessId)).toMatchObject({ status: 'ended' });
    expect(by(soon.accessId)?.status).toBe('active');
    expect(by(soon.accessId)?.remindedAt).not.toBeNull();
    expect(by(later.accessId)?.remindedAt).toBeNull();
    const notices = await prisma.orderOutbox.findMany({
      where: { eventType: DomainEvent.DIGITAL_ACCESS_ENDING, aggregateId: soon.subId },
    });
    expect(notices).toHaveLength(1);
    expect(notices[0]?.payload).toMatchObject({ titles: ['DG4S Guide'] });

    // A second run sends nothing again.
    await sweepDigitalAccess({ prisma, removeFile, logger, now });
    expect(
      await prisma.orderOutbox.count({
        where: { eventType: DomainEvent.DIGITAL_ACCESS_ENDING, aggregateId: soon.subId },
      }),
    ).toBe(1);
    expect(
      await prisma.digitalAccessEvent.count({ where: { accessId: over.accessId, kind: 'ended' } }),
    ).toBe(1);
  });

  it('tells the seller once when 5 keys or fewer are left, again after a refill', async () => {
    const game = await offerOf('digital_key', 'DG4S Game');
    const addKeys = (n: number) =>
      prisma.licenseKey.createMany({
        data: Array.from({ length: n }, () => ({
          offerId: game.offerId,
          valueEncrypted: 'test-cipher',
          valueHash: randomUUID(),
          last4: 'ABCD',
          status: 'free' as const,
        })),
      });
    const notices = () =>
      prisma.sellerOutbox.count({
        where: { eventType: DomainEvent.DIGITAL_LOW_KEYS, aggregateId: game.offerId },
      });
    await addKeys(3);
    await sweepDigitalAccess({ prisma, removeFile, logger, now });
    await sweepDigitalAccess({ prisma, removeFile, logger, now });
    expect(await notices()).toBe(1);
    await addKeys(10);
    await sweepDigitalAccess({ prisma, removeFile, logger, now });
    expect(
      (await prisma.offer.findUniqueOrThrow({ where: { id: game.offerId } })).digitalLowKeysAt,
    ).toBeNull();
    await prisma.licenseKey.updateMany({
      where: { offerId: game.offerId, status: 'free' },
      data: { status: 'withdrawn' },
    });
    await sweepDigitalAccess({ prisma, removeFile, logger, now });
    expect(await notices()).toBe(2);
  });

  it('deletes removed and replaced copies, and a deleted offer only 30 days after its last year', async () => {
    const book = await offerOf('digital_file', 'DG4S Guide');
    const old = new Date(now.getTime() - 2 * DAY);
    const rootA = randomUUID();
    const replaced = await file(book.offerId, { rootId: rootA, version: 1, replacedAt: old });
    const live = await file(book.offerId, { rootId: rootA, version: 2 });
    const rootB = randomUUID();
    const waitingNew = await file(book.offerId, { rootId: rootB, version: 1, replacedAt: old });
    await file(book.offerId, { rootId: rootB, version: 2, scan: 'waiting' });
    const gone = await file(book.offerId, {
      rootId: randomUUID(),
      version: 1,
      replacedAt: old,
      deleteAfter: old,
    });

    const stopped = await offerOf('digital_file', 'DG4S Old');
    const kept = await file(stopped.offerId, { rootId: randomUUID(), version: 1 });
    await prisma.offer.update({ where: { id: stopped.offerId }, data: { deletedAt: old } });
    const buyer = await fileAccess(stopped, new Date(now.getTime() - 10 * DAY));

    await sweepDigitalAccess({ prisma, removeFile, logger, now });
    const state = async (id: string) =>
      (await prisma.digitalFile.findUniqueOrThrow({ where: { id } })).deletedAt !== null;
    expect(await state(replaced.id)).toBe(true);
    expect(await state(gone.id)).toBe(true);
    expect(await state(live.id)).toBe(false);
    // Its new version is still being checked: buyers still download the old one.
    expect(await state(waitingNew.id)).toBe(false);
    // The last buyer's year ended 10 days ago: kept for 20 more days.
    expect(await state(kept.id)).toBe(false);

    await prisma.digitalAccess.update({
      where: { id: buyer.accessId },
      data: { endsAt: new Date(now.getTime() - 31 * DAY) },
    });
    await sweepDigitalAccess({ prisma, removeFile, logger, now });
    expect(await state(kept.id)).toBe(true);
    expect(removed).toContain(kept.storageKey);
  });
});
