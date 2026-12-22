import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Prisma, getPrismaClient } from '@shopnetic/db';
import { mayUseDatabase } from '../scratch-database.js';

/** plan/51 DG0: the rules the database keeps for digital goods (section 4.2). */
describe.skipIf(!mayUseDatabase())('digital goods data (DG-T4 to DG-T7)', () => {
  const prisma = getPrismaClient();

  async function world() {
    const tag = randomUUID();
    const buyer = await prisma.account.create({
      data: { email: `buyer-${tag}@dg0.test`, plane: 'marketplace' },
    });
    const sellerAccount = await prisma.account.create({
      data: { email: `seller-${tag}@dg0.test`, plane: 'marketplace' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAccount.id,
        legalName: 'DG0 Books',
        country: 'US',
        status: 'approved',
      },
    });
    const category = await prisma.category.create({
      data: { slug: `dg0-cat-${tag}`, nameI18n: { en: `DG0 ${tag}` } },
    });
    const product = await prisma.product.create({
      data: {
        categoryId: category.id,
        titleI18n: { en: 'DG0 e-book' },
        slug: `dg0-${tag}`,
        kind: 'digital_file',
      },
    });
    const variant = await prisma.variant.create({
      data: { productId: product.id, comboSignature: 'default' },
    });
    const offer = await prisma.offer.create({
      data: { sellerId: seller.id, variantId: variant.id, priceMinor: 1000n, currency: 'USD' },
    });
    const order = await prisma.order.create({
      data: {
        orderNumber: `DG0-${tag.slice(0, 18)}`,
        accountId: buyer.id,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: {},
        subOrders: {
          create: {
            sellerId: seller.id,
            sellerNameSnapshot: 'DG0 Books',
            kind: 'digital',
            itemsSubtotalMinor: 1000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 1000n,
            lines: {
              create: {
                offerId: offer.id,
                variantId: variant.id,
                productId: product.id,
                titleSnapshot: { en: 'DG0 e-book' },
                qty: 2,
                unitPriceMinor: 500n,
                lineTotalMinor: 1000n,
                taxMinor: 0n,
              },
            },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
    });
    const lineId = order.subOrders[0]?.lines[0]?.id ?? '';
    return { buyer, seller, product, offer, lineId, sub: order.subOrders[0] };
  }

  function file(offerId: string, over: Partial<Prisma.DigitalFileUncheckedCreateInput> = {}) {
    const id = randomUUID();
    return {
      id,
      offerId,
      rootId: id,
      name: 'book.pdf',
      storageKey: `digital/${offerId}/${id}.pdf`,
      mime: 'application/pdf',
      sizeBytes: 1000n,
      sha256: 'a'.repeat(64),
      ...over,
    } satisfies Prisma.DigitalFileUncheckedCreateInput;
  }

  it('keeps old rows physical and stores the new kinds', async () => {
    const w = await world();
    expect(w.product.kind).toBe('digital_file');
    expect(w.sub?.kind).toBe('digital');
    const plain = await prisma.seller.findUniqueOrThrow({ where: { id: w.seller.id } });
    expect(plain.digitalAllowedAt).toBeNull();
    const old = await prisma.category.create({
      data: { slug: `dg0-old-${randomUUID()}`, nameI18n: { en: `old ${randomUUID()}` } },
    });
    const p = await prisma.product.create({
      data: { categoryId: old.id, titleI18n: { en: 'shirt' }, slug: `dg0-shirt-${randomUUID()}` },
    });
    expect(p.kind).toBe('physical');
  });

  it('allows a seller only with who allowed it', async () => {
    const w = await world();
    await expect(
      prisma.seller.update({ where: { id: w.seller.id }, data: { digitalAllowedAt: new Date() } }),
    ).rejects.toThrow(/seller_digital_allowed_check/);
    const ok = await prisma.seller.update({
      where: { id: w.seller.id },
      data: { digitalAllowedAt: new Date(), digitalAllowedBy: randomUUID() },
    });
    expect(ok.digitalAllowedAt).not.toBeNull();
  });

  it('refuses files above 500 MB and two live versions of one file', async () => {
    const w = await world();
    await expect(
      prisma.digitalFile.create({ data: file(w.offer.id, { sizeBytes: 524_288_001n }) }),
    ).rejects.toThrow(/file_size_check/);
    await expect(
      prisma.digitalFile.create({ data: file(w.offer.id, { sizeBytes: 0n }) }),
    ).rejects.toThrow(/file_size_check/);
    const v1 = await prisma.digitalFile.create({
      data: file(w.offer.id, { sizeBytes: 524_288_000n }),
    });
    await expect(
      prisma.digitalFile.create({ data: file(w.offer.id, { rootId: v1.id, version: 2 }) }),
    ).rejects.toThrow(/file_one_live_version_key|Unique constraint/);
    await prisma.digitalFile.update({ where: { id: v1.id }, data: { replacedAt: new Date() } });
    const v2 = await prisma.digitalFile.create({
      data: file(w.offer.id, { rootId: v1.id, version: 2 }),
    });
    expect(v2.version).toBe(2);
  });

  it('keeps a key held only with its checkout, sold only with its line, and unique per offer', async () => {
    const w = await world();
    const base = { offerId: w.offer.id, valueEncrypted: 'sealed', last4: 'AB12' };
    await prisma.licenseKey.create({ data: { ...base, valueHash: 'h1' } });
    await expect(prisma.licenseKey.create({ data: { ...base, valueHash: 'h1' } })).rejects.toThrow(
      /license_key_offer_hash_key|Unique constraint/,
    );
    await expect(
      prisma.licenseKey.create({ data: { ...base, valueHash: 'h2', status: 'held' } }),
    ).rejects.toThrow(/license_key_held_check/);
    await expect(
      prisma.licenseKey.create({ data: { ...base, valueHash: 'h3', status: 'sold' } }),
    ).rejects.toThrow(/license_key_sold_check/);
    await expect(
      prisma.licenseKey.create({
        data: {
          ...base,
          valueHash: 'h4',
          status: 'free',
          orderLineId: w.lineId,
          soldAt: new Date(),
        },
      }),
    ).rejects.toThrow(/license_key_sold_check/);
    const sold = await prisma.licenseKey.create({
      data: { ...base, valueHash: 'h5', status: 'sold', orderLineId: w.lineId, soldAt: new Date() },
    });
    expect(sold.status).toBe('sold');
  });

  it('gives a file access an end and a key access a key, one access per unit and key', async () => {
    const w = await world();
    const key = await prisma.licenseKey.create({
      data: {
        offerId: w.offer.id,
        valueEncrypted: 'sealed',
        valueHash: 'k1',
        last4: 'ZZ99',
        status: 'sold',
        orderLineId: w.lineId,
        soldAt: new Date(),
      },
    });
    const at = { orderLineId: w.lineId, buyerAccountId: w.buyer.id, releasedAt: new Date() };
    await expect(
      prisma.digitalAccess.create({ data: { ...at, unitNo: 1, kind: 'file' } }),
    ).rejects.toThrow(/access_kind_check/);
    await expect(
      prisma.digitalAccess.create({ data: { ...at, unitNo: 1, kind: 'key', endsAt: new Date() } }),
    ).rejects.toThrow(/access_kind_check/);
    await expect(
      prisma.digitalAccess.create({
        data: { ...at, unitNo: 0, kind: 'key', licenseKeyId: key.id },
      }),
    ).rejects.toThrow(/access_unit_check/);
    await prisma.digitalAccess.create({
      data: { ...at, unitNo: 1, kind: 'key', licenseKeyId: key.id },
    });
    await expect(
      prisma.digitalAccess.create({
        data: { ...at, unitNo: 2, kind: 'key', licenseKeyId: key.id },
      }),
    ).rejects.toThrow(/access_license_key_id_key|Unique constraint/);
    await expect(
      prisma.digitalAccess.create({ data: { ...at, unitNo: 1, kind: 'file', endsAt: new Date() } }),
    ).rejects.toThrow(/access_line_unit_key|Unique constraint/);
  });

  it('never lets downloads go below 0 and never changes the access log', async () => {
    const w = await world();
    const f = await prisma.digitalFile.create({ data: file(w.offer.id) });
    const access = await prisma.digitalAccess.create({
      data: {
        orderLineId: w.lineId,
        unitNo: 1,
        kind: 'file',
        buyerAccountId: w.buyer.id,
        releasedAt: new Date(),
        endsAt: new Date(Date.now() + 365 * 86_400_000),
      },
    });
    await prisma.digitalDownloadAllowance.create({
      data: { accessId: access.id, fileRootId: f.rootId, downloadsLeft: 0 },
    });
    await expect(
      prisma.digitalDownloadAllowance.update({
        where: { accessId_fileRootId: { accessId: access.id, fileRootId: f.rootId } },
        data: { downloadsLeft: { decrement: 1 } },
      }),
    ).rejects.toThrow(/download_allowance_left_check/);
    const event = await prisma.digitalAccessEvent.create({
      data: {
        accessId: access.id,
        kind: 'download',
        fileId: f.id,
        actorType: 'buyer',
        actorAccountId: w.buyer.id,
      },
    });
    await expect(
      prisma.digitalAccessEvent.update({ where: { id: event.id }, data: { note: 'x' } }),
    ).rejects.toThrow(/append-only/);
    await expect(prisma.digitalAccessEvent.delete({ where: { id: event.id } })).rejects.toThrow(
      /append-only/,
    );
  });

  it('takes one hold per seller, checkout and kind', async () => {
    const sessionId = randomUUID();
    const sellerId = randomUUID();
    const row = {
      sessionId,
      sellerId,
      provider: 'fake' as const,
      amountMinor: 100n,
      status: 'authorized' as const,
    };
    await prisma.checkoutAuthorization.create({ data: { ...row, providerRef: randomUUID() } });
    // DG2 (DG-T1): the key is (session, seller, kind), so a digital part gets its own hold...
    await prisma.checkoutAuthorization.create({
      data: { ...row, providerRef: randomUUID(), kind: 'digital' },
    });
    // ...but a second hold of the same kind is still refused.
    await expect(
      prisma.checkoutAuthorization.create({
        data: { ...row, providerRef: randomUUID(), kind: 'digital' },
      }),
    ).rejects.toThrow(/Unique constraint/);
  });
});
