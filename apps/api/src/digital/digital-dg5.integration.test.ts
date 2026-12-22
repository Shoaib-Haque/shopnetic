import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AdminDigitalSalesService } from './admin-digital-sales.service.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

/** plan/51 DG5 (DG-T54 to DG-T56): staff digital sales, more downloads, blocks. */
describe.skipIf(!runDb)('Digital goods DG5: staff digital sales (integration)', () => {
  let prisma: PrismaClient;
  let sales: AdminDigitalSalesService;
  let staff: Actor;
  const stamp = randomUUID().slice(0, 8);
  const meta = { correlationId: `dg5-${stamp}` };
  const ids = { file: '', key: '', sub: '', rootId: randomUUID(), orderNumber: '' };
  const KEY_LAST4 = 'WXYZ';

  beforeAll(async () => {
    prisma = getPrismaClient();
    const svcPrisma = prisma as PrismaService;
    sales = new AdminDigitalSalesService(svcPrisma, new AuditService(svcPrisma));
    const staffAcc = await prisma.account.create({
      data: { email: `dg5-staff-${stamp}@test.local`, plane: 'staff', status: 'active' },
    });
    staff = { accountId: staffAcc.id, plane: 'staff', grants: [] };
    const cat = await prisma.category.create({
      data: { slug: `dg5-${stamp}`, nameI18n: { en: `DG5 ${stamp}` } },
    });
    const sellerAcc = await prisma.account.create({
      data: { email: `dg5-seller-${stamp}@test.local`, plane: 'marketplace', status: 'active' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAcc.id,
        legalName: 'DG5 LLC',
        country: 'US',
        status: 'approved',
        shop: { create: { displayName: 'DG5 Shop', slug: `dg5-shop-${stamp}` } },
      },
    });
    const item = async (kind: 'digital_file' | 'digital_key') => {
      const p = await prisma.product.create({
        data: {
          titleI18n: { en: `DG5 ${kind}` },
          slug: `dg5-${kind}-${stamp}`,
          currency: 'USD',
          status: 'active',
          categoryId: cat.id,
          kind,
        },
      });
      const v = await prisma.variant.create({
        data: {
          productId: p.id,
          skuCode: `DG5-${kind}-${stamp}`,
          comboSignature: `DG5-${kind}-${stamp}`,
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
          digitalApprovedBy: staffAcc.id,
        },
      });
      return { productId: p.id, variantId: v.id, offerId: o.id };
    };
    const book = await item('digital_file');
    const game = await item('digital_key');
    await prisma.digitalFile.create({
      data: {
        offerId: book.offerId,
        rootId: ids.rootId,
        version: 1,
        name: 'guide.pdf',
        storageKey: `digital/${book.offerId}/${randomUUID()}.pdf`,
        mime: 'application/pdf',
        sizeBytes: 10n,
        sha256: 'a'.repeat(64),
        scanStatus: 'clean',
      },
    });
    const buyer = await prisma.account.create({
      data: { email: `dg5-buyer-${stamp}@test.local`, plane: 'marketplace', status: 'active' },
    });
    ids.orderNumber = `SN-DG5-${stamp.toUpperCase()}`;
    const line = (p: typeof book, title: string) => ({
      ...p,
      titleSnapshot: { en: title },
      qty: 1,
      unitPriceMinor: 1000n,
      lineTotalMinor: 1000n,
      taxMinor: 0n,
      changedMindReturnable: false,
    });
    const order = await prisma.order.create({
      data: {
        orderNumber: ids.orderNumber,
        accountId: buyer.id,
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
            sellerNameSnapshot: 'DG5 Shop',
            status: 'delivered',
            kind: 'digital',
            deliveredAt: new Date(),
            itemsSubtotalMinor: 2000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 2000n,
            commissionBps: 1000,
            commissionMinor: 200n,
            lines: { create: [line(book, 'DG5 Guide'), line(game, 'DG5 Game')] },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
    });
    const sub = order.subOrders[0];
    const bookLine = sub?.lines.find((l) => l.offerId === book.offerId);
    const gameLine = sub?.lines.find((l) => l.offerId === game.offerId);
    if (!sub || !bookLine || !gameLine) throw new Error('fixture');
    ids.sub = sub.id;
    const key = await prisma.licenseKey.create({
      data: {
        offerId: game.offerId,
        valueEncrypted: 'test-cipher-never-shown',
        valueHash: randomUUID(),
        last4: KEY_LAST4,
        status: 'sold',
        orderLineId: gameLine.id,
        soldAt: new Date(),
      },
    });
    const now = new Date();
    ids.file = (
      await prisma.digitalAccess.create({
        data: {
          orderLineId: bookLine.id,
          unitNo: 1,
          kind: 'file',
          buyerAccountId: buyer.id,
          releasedAt: now,
          endsAt: new Date(now.getTime() + 365 * 86_400_000),
        },
      })
    ).id;
    ids.key = (
      await prisma.digitalAccess.create({
        data: {
          orderLineId: gameLine.id,
          unitNo: 1,
          kind: 'key',
          buyerAccountId: buyer.id,
          licenseKeyId: key.id,
          releasedAt: now,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const refusal = async (run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (err: unknown) {
      if (err instanceof AppError) return { code: err.code, ...err.extra };
      throw err;
    }
    throw new Error('expected a refusal');
  };
  const stampOf = async (id: string) => (await sales.detail(id)).updatedAt;

  it('DG-T54: finds the sale by order number or buyer email; the key shows only its last 4', async () => {
    const byOrder = await sales.list({
      q: ids.orderNumber.toLowerCase(),
      status: 'all',
      limit: 25,
    });
    expect(byOrder.items.map((i) => i.id).sort()).toEqual([ids.file, ids.key].sort());
    const byEmail = await sales.list({ q: `dg5-buyer-${stamp}`, status: 'active', limit: 25 });
    expect(byEmail.items).toHaveLength(2);
    const key = await sales.detail(ids.key);
    expect(key.keyLast4).toBe(KEY_LAST4);
    expect(JSON.stringify(key)).not.toContain('test-cipher');
    const file = await sales.detail(ids.file);
    expect(file.files).toEqual([{ rootId: ids.rootId, name: 'guide.pdf', downloadsLeft: 10 }]);
  });

  it('DG-T55: adds 10 downloads with a note; a stale page gets 409 and nothing changes', async () => {
    const at = await stampOf(ids.file);
    const after = await sales.addDownloads(
      ids.file,
      { expectedUpdatedAt: at, fileRootId: null, note: 'Buyer lost the file' },
      staff,
      meta,
    );
    expect(after.files[0]?.downloadsLeft).toBe(20);
    expect(after.events[0]).toMatchObject({
      kind: 'downloads_added',
      actorType: 'staff',
      actorEmail: `dg5-staff-${stamp}@test.local`,
      fileName: 'guide.pdf',
      note: 'Buyer lost the file',
    });
    expect(
      await refusal(() =>
        sales.addDownloads(
          ids.file,
          { expectedUpdatedAt: at, fileRootId: null, note: 'Second click' },
          staff,
          meta,
        ),
      ),
    ).toMatchObject({ code: 'CONFLICT' });
    expect((await sales.detail(ids.file)).files[0]?.downloadsLeft).toBe(20);
    // A key has no downloads.
    expect(
      await refusal(async () =>
        sales.addDownloads(
          ids.key,
          { expectedUpdatedAt: await stampOf(ids.key), fileRootId: null, note: 'Wrong item' },
          staff,
          meta,
        ),
      ),
    ).toMatchObject({ code: 'DIGITAL_ACCESS_STATE' });
  });

  it('DG-T56: blocks with a note, refuses to open while a chargeback is open, then opens', async () => {
    const blocked = await sales.block(
      ids.key,
      { expectedUpdatedAt: await stampOf(ids.key), note: 'Seller reported a leaked key' },
      staff,
      meta,
    );
    expect(blocked).toMatchObject({
      status: 'blocked',
      statusNote: 'Seller reported a leaked key',
    });
    const capture = await prisma.paymentCapture.create({
      data: {
        authorizationId: (
          await prisma.paymentAuthorization.create({
            data: {
              subOrderId: ids.sub,
              provider: 'fake',
              providerRef: `fake_auth_${randomUUID()}`,
              amountMinor: 2000n,
              status: 'captured',
              authExpiresAt: new Date(Date.now() + 86_400_000),
            },
          })
        ).id,
        subOrderId: ids.sub,
        providerRef: `fake_cap_${randomUUID()}`,
        amountMinor: 2000n,
        status: 'succeeded',
        succeededAt: new Date(),
        idempotencyKey: randomUUID(),
      },
    });
    const cb = await prisma.chargeback.create({
      data: {
        disputeRef: `dp_${randomUUID()}`,
        subOrderId: ids.sub,
        captureId: capture.id,
        amountMinor: 2000n,
        feeMinor: 0n,
        reason: 'fraudulent',
        status: 'needs_response',
        openedAt: new Date(),
      },
    });
    expect((await sales.detail(ids.key)).chargebackOpen).toBe(true);
    expect(
      await refusal(async () =>
        sales.unblock(
          ids.key,
          { expectedUpdatedAt: await stampOf(ids.key), note: 'Seller checked it' },
          staff,
          meta,
        ),
      ),
    ).toMatchObject({ code: 'DIGITAL_CHARGEBACK_OPEN' });
    await prisma.chargeback.update({
      where: { id: cb.id },
      data: { closedAt: new Date(), outcome: 'won', status: 'won' },
    });
    const opened = await sales.unblock(
      ids.key,
      { expectedUpdatedAt: await stampOf(ids.key), note: 'Seller checked it' },
      staff,
      meta,
    );
    expect(opened).toMatchObject({ status: 'active', statusNote: null });
    expect(opened.events.slice(0, 2).map((e) => e.kind)).toEqual(['unblocked', 'blocked']);
    const audit = await prisma.auditEvent.findMany({
      where: { targetId: ids.key, targetType: 'digital_access' },
      select: { action: true },
    });
    expect(audit.map((a) => a.action).sort()).toEqual([
      'digital.access_blocked',
      'digital.access_unblocked',
    ]);
    // Blocking twice is refused: it is already blocked only once.
    await sales.block(
      ids.key,
      { expectedUpdatedAt: await stampOf(ids.key), note: 'Blocked again' },
      staff,
      meta,
    );
    expect(
      await refusal(async () =>
        sales.block(
          ids.key,
          { expectedUpdatedAt: await stampOf(ids.key), note: 'And again' },
          staff,
          meta,
        ),
      ),
    ).toMatchObject({ code: 'DIGITAL_ACCESS_STATE', reason: 'blocked' });
  });
});
