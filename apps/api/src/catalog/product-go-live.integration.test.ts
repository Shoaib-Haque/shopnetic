import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '@shopnetic/auth';
import { Permission } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient, type Prisma } from '@shopnetic/db';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { giveOffer, givePhoto, removeTestSeller, testSeller } from './go-live-test-kit.js';
import { ProductService } from './product.service.js';

/** Q36: a product goes live only with a photo and a priced offer; approval makes the offer. */
describe('go-live rule', () => {
  const tag = `itest-golive-${Date.now()}`;
  let prisma: PrismaClient;
  let products: ProductService;
  let staff: Actor;
  let categoryId: string;
  let seller: { id: string; accountId: string };
  let n = 0;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const service = prisma as PrismaService;
    products = new ProductService(service, new AuditService(service));
    const account = await prisma.account.create({
      data: { email: `${tag}-staff@shopnetic.test`, plane: 'staff', status: 'active' },
    });
    staff = {
      accountId: account.id,
      plane: 'staff',
      grants: [
        {
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.PRODUCT_APPROVE],
        },
      ],
    };
    const category = await prisma.category.create({
      data: { slug: tag, nameI18n: { en: tag }, brandRequirement: 'none' },
    });
    categoryId = category.id;
    await prisma.$executeRaw`
      UPDATE catalog.category SET path = ${categoryId.replace(/-/g, '')}::ltree WHERE id = ${categoryId}::uuid`;
    seller = await testSeller(prisma, `${tag}-seller`);
  });

  afterAll(async () => {
    const rows = await prisma.product.findMany({ where: { categoryId }, select: { id: true } });
    const ids = rows.map((r) => r.id);
    await removeTestSeller(prisma, seller);
    await prisma.mediaAsset.deleteMany({ where: { ownerId: { in: ids } } });
    await prisma.catalogOutbox.deleteMany({ where: { aggregateId: { in: ids } } });
    await prisma.product.deleteMany({ where: { id: { in: ids } } });
    await prisma.category.delete({ where: { id: categoryId } });
    await prisma.auditEvent.deleteMany({ where: { actorAccountId: staff.accountId } });
    await prisma.account.delete({ where: { id: staff.accountId } });
  });

  async function product(
    data: Partial<Prisma.ProductUncheckedCreateInput> = {},
    variantCount = 1,
  ): Promise<string> {
    n += 1;
    const row = await prisma.product.create({
      data: { slug: `${tag}-${n}`, titleI18n: { en: `Kettle ${n}` }, categoryId, ...data },
    });
    for (let i = 0; i < variantCount; i += 1) {
      await prisma.variant.create({
        data: { productId: row.id, status: 'active', position: i, comboSignature: `v${i}` },
      });
    }
    return row.id;
  }
  const proposal = (
    data: Partial<Prisma.ProductUncheckedCreateInput> = {},
    variantCount = 1,
  ): Promise<string> =>
    product(
      {
        status: 'pending',
        proposedBySellerId: seller.id,
        basePriceMinor: 2000n,
        currency: 'USD',
        ...data,
      },
      variantCount,
    );
  const activate = (id: string) => products.update(id, { status: 'active' }, staff, {});
  const missing = (...fields: string[]) => ({
    code: 'PRODUCT_NOT_READY',
    status: 422,
    fields: fields.map((field) => expect.objectContaining({ field })),
  });
  const offersOf = async (id: string) =>
    prisma.offer.findMany({
      where: {
        variantId: {
          in: (await prisma.variant.findMany({ where: { productId: id } })).map((v) => v.id),
        },
      },
    });

  it('names what is missing and lets it go live with a photo and an offer without stock', async () => {
    const id = await product();
    await expect(activate(id)).rejects.toMatchObject(missing('photo', 'offer'));
    await givePhoto(prisma, id);
    await expect(activate(id)).rejects.toMatchObject(missing('offer'));
    await giveOffer(prisma, id, seller.id);
    expect((await activate(id)).status).toBe('active');
  });

  it('does not count paused, suppressed or deleted offers, nor those of a suspended seller', async () => {
    const id = await product();
    await givePhoto(prisma, id);
    const offerId = await giveOffer(prisma, id, seller.id);
    const now = { status: 'out_of_stock' as const, deletedAt: null };
    for (const change of [
      { status: 'paused' as const },
      { status: 'suppressed' as const },
      { deletedAt: new Date() },
    ]) {
      await prisma.offer.update({ where: { id: offerId }, data: { ...now, ...change } });
      await expect(activate(id)).rejects.toMatchObject(missing('offer'));
    }
    await prisma.offer.update({ where: { id: offerId }, data: now });
    await prisma.seller.update({ where: { id: seller.id }, data: { status: 'suspended' } });
    try {
      await expect(activate(id)).rejects.toMatchObject(missing('offer'));
    } finally {
      await prisma.seller.update({ where: { id: seller.id }, data: { status: 'approved' } });
    }
    // A digital offer whose files staff still check: the page may be live (2B).
    await prisma.offer.update({ where: { id: offerId }, data: { status: 'under_review' } });
    expect((await activate(id)).status).toBe('active');
  });

  it('approval gives the seller an offer for each variant at the proposed price, stock 0', async () => {
    const id = await proposal({}, 2);
    await givePhoto(prisma, id);
    const variants = await prisma.variant.findMany({ where: { productId: id } });
    // The seller already sells one of them at another price: that offer stays as it is.
    const own = await prisma.offer.create({
      data: {
        sellerId: seller.id,
        variantId: variants[0]!.id,
        priceMinor: 900n,
        currency: 'USD',
        status: 'active',
      },
    });
    expect((await activate(id)).status).toBe('active');

    const offers = await offersOf(id);
    expect(offers).toHaveLength(2);
    expect(offers.find((o) => o.id === own.id)?.priceMinor).toBe(900n);
    const made = offers.find((o) => o.id !== own.id);
    expect(made).toMatchObject({
      sellerId: seller.id,
      variantId: variants[1]!.id,
      priceMinor: 2000n,
      currency: 'USD',
      status: 'out_of_stock',
      condition: 'new',
      handlingDays: 1,
    });
    expect(await prisma.stock.count({ where: { offerId: made!.id } })).toBe(0);
    expect(await prisma.offerPriceHistory.count({ where: { offerId: made!.id } })).toBe(1);
    expect(
      await prisma.inventoryOutbox.count({
        where: { aggregateId: made!.id, eventType: 'offer.created' },
      }),
    ).toBe(1);
    expect(
      await prisma.auditEvent.count({
        where: { targetId: made!.id, action: 'offer.create', actorAccountId: staff.accountId },
      }),
    ).toBe(1);
  });

  it('a digital proposal gets an offer that waits for the file check', async () => {
    const id = await proposal({ kind: 'digital_file' });
    await givePhoto(prisma, id);
    await expect(activate(id)).rejects.toMatchObject({ code: 'DIGITAL_NOT_ALLOWED' });
    await prisma.seller.update({
      where: { id: seller.id },
      data: { digitalAllowedAt: new Date(), digitalAllowedBy: staff.accountId },
    });
    await activate(id);
    expect(await offersOf(id)).toMatchObject([
      { status: 'under_review', handlingDays: 0, changedMindReturnable: false },
    ]);
  });

  it('refuses a proposal without price or photo and leaves no offer behind', async () => {
    const noPrice = await proposal({ basePriceMinor: null, currency: null });
    await expect(activate(noPrice)).rejects.toMatchObject(missing('photo', 'price'));
    const euro = await proposal({ currency: 'EUR' });
    await givePhoto(prisma, euro);
    await expect(activate(euro)).rejects.toMatchObject(missing('price'));

    const noPhoto = await proposal();
    await expect(activate(noPhoto)).rejects.toMatchObject(missing('photo'));
    expect(await offersOf(noPhoto)).toHaveLength(0);
    expect((await products.get(noPhoto)).status).toBe('pending');
  });

  it('refuses while the proposing seller is not approved', async () => {
    const id = await proposal();
    await givePhoto(prisma, id);
    await prisma.seller.update({ where: { id: seller.id }, data: { status: 'suspended' } });
    try {
      await expect(activate(id)).rejects.toMatchObject({
        code: 'PROPOSAL_SELLER_NOT_APPROVED',
        status: 409,
      });
    } finally {
      await prisma.seller.update({ where: { id: seller.id }, data: { status: 'approved' } });
    }
    expect(await offersOf(id)).toHaveLength(0);
  });

  it('two approvals at once make one offer', async () => {
    const id = await proposal();
    await givePhoto(prisma, id);
    const results = await Promise.allSettled([activate(id), activate(id), activate(id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await offersOf(id)).toHaveLength(1);
    expect(
      await prisma.catalogOutbox.count({
        where: { aggregateId: id, eventType: 'product.approved' },
      }),
    ).toBe(1);
  });

  it('undoing an archive brings an old live product back live, without photo or offer', async () => {
    const id = await product({ status: 'active' });
    await products.remove(id, staff, {});
    expect((await products.restore(id, staff, {})).status).toBe('active');
  });
});
