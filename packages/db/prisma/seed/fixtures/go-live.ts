/**
 * A product is live only with a photo and a priced offer (Q36). Older fixtures were made live
 * without them; this gives each what it lacks. It never changes what a product already has.
 * Dev / CI only.
 */
import type { Prisma, PrismaClient } from '../../../src/index.js';
import type { SeedCtx } from '../ctx.js';
import { recomputeBuyboxes } from '../factories.js';
import { SEED_PHOTO } from './seed-media.js';

const PHOTOS = Object.values(SEED_PHOTO);

export async function completeLiveProducts(
  prisma: PrismaClient,
  ctx: SeedCtx,
  shopSlug: string,
  where: Prisma.ProductWhereInput,
): Promise<{ photos: number; variants: number; offers: number }> {
  const added = { photos: 0, variants: 0, offers: 0 };
  const shop = await prisma.shop.findUniqueOrThrow({ where: { slug: shopSlug } });
  const warehouse = await prisma.warehouse.findFirstOrThrow({ where: { sellerId: shop.sellerId } });
  const products = await prisma.product.findMany({
    where: { ...where, status: 'active', deletedAt: null },
    select: { id: true, slug: true, kind: true, basePriceMinor: true },
    orderBy: { slug: 'asc' },
  });
  for (const [i, product] of products.entries()) {
    const photo = { ownerType: 'product', ownerId: product.id, kind: 'image' } as const;
    if ((await prisma.mediaAsset.count({ where: { ...photo, status: 'active' } })) === 0) {
      await prisma.mediaAsset.create({
        data: {
          ...photo,
          fileKey: PHOTOS[i % PHOTOS.length] ?? SEED_PHOTO.gadget,
          altI18n: { en: product.slug },
          status: 'active',
        },
      });
      added.photos++;
    }

    let variants = await prisma.variant.findMany({
      where: { productId: product.id, deletedAt: null },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (variants.length === 0) {
      const variant = await prisma.variant.create({
        data: {
          productId: product.id,
          skuCode: `LIVE-${product.slug}`.slice(0, 64),
          comboSignature: '',
        },
      });
      variants = [variant];
      added.variants++;
    }
    const sellers = await prisma.offer.findMany({
      where: {
        variantId: { in: variants.map((v) => v.id) },
        deletedAt: null,
        status: { in: ['active', 'out_of_stock'] },
      },
      select: { sellerId: true },
    });
    const open = await prisma.seller.count({
      where: { id: { in: sellers.map((o) => o.sellerId) }, status: 'approved' },
    });
    const first = variants[0];
    // Files and keys of a digital product come from its seller, not from here.
    if (open === 0 && first && product.kind === 'physical') {
      const offer = await prisma.offer.create({
        data: {
          sellerId: shop.sellerId,
          variantId: first.id,
          priceMinor: product.basePriceMinor ?? BigInt(1500 + i * 100),
          currency: 'USD',
          status: 'active',
        },
      });
      await prisma.stock.create({
        data: { offerId: offer.id, warehouseId: warehouse.id, onHand: 20 },
      });
      ctx.variant.set(`live:${first.id}`, first.id);
      added.offers++;
    }
  }
  if (added.offers > 0) await recomputeBuyboxes(prisma, ctx);
  return added;
}
