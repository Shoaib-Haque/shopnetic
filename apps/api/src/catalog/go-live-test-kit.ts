import type { PrismaClient } from '@shopnetic/db';

/** An approved seller for tests; `removeTestSeller` takes it and its offers away again. */
export async function testSeller(
  prisma: PrismaClient,
  tag: string,
): Promise<{ id: string; accountId: string }> {
  const account = await prisma.account.create({
    data: { email: `${tag}@shopnetic.test`, plane: 'marketplace', status: 'active' },
  });
  const seller = await prisma.seller.create({
    data: {
      accountId: account.id,
      legalName: tag,
      type: 'business',
      country: 'US',
      status: 'approved',
    },
  });
  return { id: seller.id, accountId: account.id };
}

export async function removeTestSeller(
  prisma: PrismaClient,
  seller: { id: string; accountId: string },
): Promise<void> {
  const offers = await prisma.offer.findMany({ where: { sellerId: seller.id } });
  const ids = offers.map((o) => o.id);
  await prisma.buybox.deleteMany({ where: { variantId: { in: offers.map((o) => o.variantId) } } });
  await prisma.inventoryOutbox.deleteMany({ where: { aggregateId: { in: ids } } });
  await prisma.offer.deleteMany({ where: { sellerId: seller.id } });
  await prisma.seller.delete({ where: { id: seller.id } });
  await prisma.account.delete({ where: { id: seller.accountId } });
}

export async function givePhoto(prisma: PrismaClient, productId: string): Promise<void> {
  await prisma.mediaAsset.create({
    data: {
      ownerType: 'product',
      ownerId: productId,
      kind: 'image',
      fileKey: `test/${productId}-${crypto.randomUUID()}.jpg`,
      status: 'active',
    },
  });
}

/** A priced offer without stock, on the product's first variant (made when there is none). */
export async function giveOffer(
  prisma: PrismaClient,
  productId: string,
  sellerId: string,
): Promise<string> {
  const variant =
    (await prisma.variant.findFirst({ where: { productId, deletedAt: null } })) ??
    (await prisma.variant.create({ data: { productId, status: 'active', comboSignature: '' } }));
  const offer = await prisma.offer.create({
    data: {
      sellerId,
      variantId: variant.id,
      priceMinor: 2000n,
      currency: 'USD',
      status: 'out_of_stock',
    },
  });
  return offer.id;
}
