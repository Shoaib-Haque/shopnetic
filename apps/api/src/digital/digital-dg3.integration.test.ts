import { FakePaymentProvider } from '@shopnetic/payments';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { releaseDigitalPart } from '@shopnetic/payments';
import { loadApiEnv } from '../config/env.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { BuyerDigitalService } from './buyer-digital.service.js';

const hasDb = Boolean(process.env['DATABASE_URL']);

/**
 * plan/51 DG3: release of a digital part (DG-T11), "My downloads", download links (DG-T14) and the
 * key view (DG-T13).
 */
describe.skipIf(!hasDb)('Digital goods DG3: release, downloads and keys (integration)', () => {
  let prisma: PrismaClient;
  let service: BuyerDigitalService;
  const env = loadApiEnv({ NODE_ENV: 'test', DATABASE_URL: process.env['DATABASE_URL'] });
  const secretBox = new SecretBoxService(env);
  const stamp = randomUUID().slice(0, 8);
  const KEY_VALUE = `DG3-${stamp}-KEY`;

  let buyerId = '';
  let otherBuyerId = '';
  let subId = '';
  let fileLineId = '';
  let keyLineId = '';
  let keyId = '';
  let sellerId = '';
  let removedProductIds: string[] = [];
  let removedOfferIds: string[] = [];
  const roots = { replaced: randomUUID(), plain: randomUUID(), removed: randomUUID() };
  const storageKeys = {
    oldCopy: `digital/dg3-${stamp}/a-v1.pdf`,
    newCopy: `digital/dg3-${stamp}/a-v2.pdf`,
    plain: `digital/dg3-${stamp}/b-v1.pdf`,
    removed: `digital/dg3-${stamp}/c-v1.pdf`,
  };

  beforeAll(async () => {
    prisma = getPrismaClient();
    service = new BuyerDigitalService(
      prisma as PrismaService,
      new StorageService(env),
      secretBox,
      new PaymentOperationsService(prisma as PrismaService, new FakePaymentProvider()),
    );

    const cat = await prisma.category.create({
      data: { slug: `dg3-${stamp}`, nameI18n: { en: `DG3 ${stamp}` } },
    });
    const staff = await prisma.account.create({
      data: { email: `dg3-staff-${stamp}@test.local`, plane: 'staff', status: 'active' },
    });
    const sellerAcc = await prisma.account.create({
      data: { email: `dg3-seller-${stamp}@test.local`, plane: 'marketplace', status: 'active' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAcc.id,
        legalName: 'DG3 LLC',
        country: 'US',
        status: 'approved',
        shop: { create: { displayName: 'DG3 Shop', slug: `dg3-shop-${stamp}` } },
      },
    });
    const product = async (kind: 'digital_file' | 'digital_key', title: string) => {
      const p = await prisma.product.create({
        data: {
          titleI18n: { en: title },
          slug: `dg3-${kind}-${stamp}`,
          currency: 'USD',
          status: 'active',
          categoryId: cat.id,
          kind,
        },
      });
      const v = await prisma.variant.create({
        data: {
          productId: p.id,
          skuCode: `DG3-${kind}-${stamp}`,
          comboSignature: `DG3-${kind}-${stamp}`,
          status: 'active',
        },
      });
      const o = await prisma.offer.create({
        data: {
          sellerId: seller.id,
          variantId: v.id,
          priceMinor: 1000n,
          currency: 'USD',
          status: 'active',
          digitalApprovedAt: new Date(),
          digitalApprovedBy: staff.id,
        },
      });
      return { productId: p.id, variantId: v.id, offerId: o.id };
    };
    const book = await product('digital_file', 'DG3 Field Guide');
    const game = await product('digital_key', 'DG3 Game');
    sellerId = seller.id;
    removedProductIds = [book.productId, game.productId];
    removedOfferIds = [book.offerId, game.offerId];

    const file = (data: {
      rootId: string;
      version: number;
      name: string;
      storageKey: string;
      scanStatus: 'clean' | 'waiting';
      replacedAt?: Date;
      deleteAfter?: Date;
    }) =>
      prisma.digitalFile.create({
        data: {
          offerId: book.offerId,
          mime: 'application/pdf',
          sizeBytes: 1234n,
          sha256: 'a'.repeat(64),
          ...data,
        },
      });
    const past = new Date(Date.now() - 86_400_000);
    // A file whose new version still waits for the check: buyers keep the checked old one.
    await file({
      rootId: roots.replaced,
      version: 1,
      name: 'guide.pdf',
      storageKey: storageKeys.oldCopy,
      scanStatus: 'clean',
      replacedAt: past,
    });
    await file({
      rootId: roots.replaced,
      version: 2,
      name: 'guide-v2.pdf',
      storageKey: storageKeys.newCopy,
      scanStatus: 'waiting',
    });
    await file({
      rootId: roots.plain,
      version: 1,
      name: 'extras.pdf',
      storageKey: storageKeys.plain,
      scanStatus: 'clean',
    });
    // A file the seller removed is gone for buyers too.
    await file({
      rootId: roots.removed,
      version: 1,
      name: 'removed.pdf',
      storageKey: storageKeys.removed,
      scanStatus: 'clean',
      replacedAt: past,
      deleteAfter: past,
    });

    const buyer = await prisma.account.create({
      data: { email: `dg3-buyer-${stamp}@test.local`, plane: 'marketplace', status: 'active' },
    });
    buyerId = buyer.id;
    const other = await prisma.account.create({
      data: { email: `dg3-other-${stamp}@test.local`, plane: 'marketplace', status: 'active' },
    });
    otherBuyerId = other.id;

    const line = (p: { productId: string; variantId: string; offerId: string }, title: string) => ({
      offerId: p.offerId,
      variantId: p.variantId,
      productId: p.productId,
      titleSnapshot: { en: title },
      qty: 1,
      unitPriceMinor: 1000n,
      lineTotalMinor: 1000n,
      taxMinor: 0n,
      changedMindReturnable: false,
    });
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-DG3-${stamp.toUpperCase()}`,
        accountId: buyerId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: 'card',
        placedAt: new Date(),
        itemsSubtotalMinor: 2000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 2000n,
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
            sellerId: seller.id,
            sellerNameSnapshot: 'DG3 Shop',
            status: 'pending',
            kind: 'digital',
            itemsSubtotalMinor: 2000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 2000n,
            commissionBps: 1000,
            commissionMinor: 200n,
            lines: { create: [line(book, 'DG3 Field Guide'), line(game, 'DG3 Game')] },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
    });
    const sub = order.subOrders[0]!;
    subId = sub.id;
    fileLineId = sub.lines.find((l) => l.offerId === book.offerId)!.id;
    keyLineId = sub.lines.find((l) => l.offerId === game.offerId)!.id;
    const key = await prisma.licenseKey.create({
      data: {
        offerId: game.offerId,
        valueEncrypted: secretBox.encrypt(KEY_VALUE),
        valueHash: secretBox.keyedHash('license-key', KEY_VALUE),
        last4: KEY_VALUE.slice(-4),
        status: 'sold',
        orderLineId: keyLineId,
        soldAt: new Date(),
      },
    });
    keyId = key.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const fileAccessId = async () =>
    (await prisma.digitalAccess.findFirstOrThrow({ where: { orderLineId: fileLineId } })).id;
  const keyAccessId = async () =>
    (await prisma.digitalAccess.findFirstOrThrow({ where: { orderLineId: keyLineId } })).id;

  it('release gives one access per unit, once, and delivers the part (DG-T11)', async () => {
    expect(await prisma.$transaction((tx) => releaseDigitalPart(tx, subId))).toBe(true);
    expect(await prisma.$transaction((tx) => releaseDigitalPart(tx, subId))).toBe(false);

    const part = await prisma.subOrder.findUniqueOrThrow({ where: { id: subId } });
    expect(part.status).toBe('delivered');
    expect(part.deliveredAt).not.toBeNull();
    const accesses = await prisma.digitalAccess.findMany({
      where: { orderLineId: { in: [fileLineId, keyLineId] } },
    });
    expect(accesses).toHaveLength(2);
    const fileAccess = accesses.find((a) => a.orderLineId === fileLineId)!;
    const keyAccess = accesses.find((a) => a.orderLineId === keyLineId)!;
    expect(fileAccess.kind).toBe('file');
    // A year from the release.
    expect(fileAccess.endsAt!.getTime() - fileAccess.releasedAt.getTime()).toBe(365 * 86_400_000);
    expect(keyAccess).toMatchObject({ kind: 'key', licenseKeyId: keyId, endsAt: null });
    expect(
      await prisma.orderOutbox.count({
        where: { aggregateId: subId, eventType: DomainEvent.DIGITAL_RELEASED },
      }),
    ).toBe(1);
  });

  it('"My downloads" lists the newest checked copy of each file the seller keeps', async () => {
    const items = await service.list(buyerId);
    const book = items.find((i) => i.orderLineId === fileLineId)!;
    expect(book.files.map((f) => [f.rootId, f.name, f.downloadsLeft])).toEqual([
      [roots.plain, 'extras.pdf', 10],
      [roots.replaced, 'guide.pdf', 10],
    ]);
    const game = items.find((i) => i.orderLineId === keyLineId)!;
    expect(game).toMatchObject({ kind: 'key', keyShown: false, files: [], endsAt: null });
    expect(JSON.stringify(items)).not.toContain(KEY_VALUE);
    expect(await service.list(otherBuyerId)).toEqual([]);
    const byOrder = await service.list(buyerId, `SN-DG3-${stamp.toUpperCase()}`);
    expect(byOrder).toHaveLength(2);
  });

  it('a link counts once per 5 minutes, ends at 10, and is the first use (DG-T14)', async () => {
    const accessId = await fileAccessId();
    const first = await service.fileLink(buyerId, accessId, roots.replaced);
    expect(first.downloadsLeft).toBe(9);
    expect(decodeURIComponent(first.url)).toContain(storageKeys.oldCopy);
    const again = await service.fileLink(buyerId, accessId, roots.replaced);
    expect(again.downloadsLeft).toBe(9);

    const access = await prisma.digitalAccess.findUniqueOrThrow({ where: { id: accessId } });
    expect(access.firstUsedAt).not.toBeNull();

    // Six minutes later it counts again.
    await prisma.digitalDownloadAllowance.update({
      where: { accessId_fileRootId: { accessId, fileRootId: roots.replaced } },
      data: { lastLinkAt: new Date(Date.now() - 6 * 60_000) },
    });
    expect((await service.fileLink(buyerId, accessId, roots.replaced)).downloadsLeft).toBe(8);

    await prisma.digitalDownloadAllowance.update({
      where: { accessId_fileRootId: { accessId, fileRootId: roots.replaced } },
      data: { downloadsLeft: 0, lastLinkAt: new Date(Date.now() - 6 * 60_000) },
    });
    await expect(service.fileLink(buyerId, accessId, roots.replaced)).rejects.toMatchObject({
      code: 'DIGITAL_DOWNLOADS_USED',
    });
    // Each file has its own count.
    expect((await service.fileLink(buyerId, accessId, roots.plain)).downloadsLeft).toBe(9);
    await expect(service.fileLink(buyerId, accessId, roots.removed)).rejects.toMatchObject({
      code: 'DIGITAL_FILE_NOT_READY',
    });
    await expect(service.fileLink(otherBuyerId, accessId, roots.plain)).rejects.toMatchObject({
      code: 'DIGITAL_ACCESS_NOT_FOUND',
    });

    const downloads = await prisma.digitalAccessEvent.count({
      where: { accessId, kind: 'download' },
    });
    expect(downloads).toBe(3);
  });

  it('the key is shown to its buyer only, every view logged (DG-T13)', async () => {
    const accessId = await keyAccessId();
    await expect(service.showKey(otherBuyerId, accessId)).rejects.toMatchObject({
      code: 'DIGITAL_ACCESS_NOT_FOUND',
    });
    expect(await service.showKey(buyerId, accessId)).toEqual({ value: KEY_VALUE });
    expect(await service.showKey(buyerId, accessId)).toEqual({ value: KEY_VALUE });
    expect(await prisma.digitalAccessEvent.count({ where: { accessId, kind: 'key_view' } })).toBe(
      2,
    );
    const game = (await service.list(buyerId)).find((i) => i.id === accessId)!;
    expect(game.keyShown).toBe(true);
    await expect(service.fileLink(buyerId, accessId, roots.plain)).rejects.toMatchObject({
      code: 'DIGITAL_ACCESS_NOT_FOUND',
    });
  });

  it("C5: a suspended seller or a removed product does not take the buyer's items away", async () => {
    await prisma.seller.update({ where: { id: sellerId }, data: { status: 'suspended' } });
    await prisma.product.updateMany({
      where: { id: { in: removedProductIds } },
      data: { status: 'archived' },
    });
    await prisma.offer.updateMany({
      where: { id: { in: removedOfferIds } },
      data: { status: 'suppressed' },
    });
    const fileId = await fileAccessId();
    const keyAccess = await keyAccessId();
    const list = await service.list(buyerId);
    expect(list.find((i) => i.id === fileId)?.status).toBe('active');
    expect(list.find((i) => i.id === keyAccess)?.status).toBe('active');
    const link = await service.fileLink(buyerId, fileId, roots.plain);
    expect(link.url).toBeTruthy();
    expect(await service.showKey(buyerId, keyAccess)).toEqual({ value: KEY_VALUE });
  });

  it('a file whose year is over can no longer be downloaded', async () => {
    const accessId = await fileAccessId();
    await prisma.digitalAccess.update({
      where: { id: accessId },
      data: { endsAt: new Date(Date.now() - 1000) },
    });
    const book = (await service.list(buyerId)).find((i) => i.id === accessId)!;
    expect(book.status).toBe('ended');
    await expect(service.fileLink(buyerId, accessId, roots.plain)).rejects.toMatchObject({
      code: 'DIGITAL_ACCESS_ENDED',
    });
  });
});
