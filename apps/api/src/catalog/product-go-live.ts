import { createOfferRequestSchema, type ProductMissing } from '@shopnetic/contracts';
import type { Offer, Prisma, Product } from '@shopnetic/db';
import { AppError } from '../common/app-error.js';
import type { BuyboxService } from '../inventory/buybox.service.js';
import { insertOffer } from '../inventory/insert-offer.js';

/**
 * Q36 (plan/22): a product goes live only with a photo and an offer with a price. Stock may be 0,
 * and a digital offer still in review counts: its page is live, but nobody can buy it yet. Paused,
 * suppressed and deleted offers do not count, nor those of a seller who is not approved.
 */
export async function missingForGoLive(
  db: Prisma.TransactionClient,
  productId: string,
): Promise<ProductMissing[]> {
  const variants = await db.variant.findMany({
    where: { productId, status: 'active', deletedAt: null },
    select: { id: true },
  });
  const [photos, offers] = await Promise.all([
    db.mediaAsset.count({
      where: { ownerType: 'product', ownerId: productId, kind: 'image', status: 'active' },
    }),
    db.offer.findMany({
      where: {
        variantId: { in: variants.map((v) => v.id) },
        status: { in: ['active', 'out_of_stock', 'under_review'] },
        deletedAt: null,
        priceMinor: { gt: 0 },
      },
      select: { sellerId: true },
      distinct: ['sellerId'],
    }),
  ]);
  const approved = await db.seller.count({
    where: { id: { in: offers.map((o) => o.sellerId) }, status: 'approved', deletedAt: null },
  });
  return [
    ...(photos === 0 ? ['photo' as const] : []),
    ...(approved === 0 ? ['offer' as const] : []),
  ];
}

export function notReady(missing: readonly ProductMissing[]): AppError {
  return new AppError('PRODUCT_NOT_READY', 422, {
    detail: `the product cannot go live yet, missing: ${missing.join(', ')}`,
    fields: missing.map((field) => ({
      field,
      rule: 'required',
      message: `errors.product.missing_${field}`,
    })),
  });
}

/**
 * Approving a proposal gives its seller an offer for every variant, at the proposed price and
 * without stock. Condition, handling time and returns start as in the seller's own offer form; the
 * proposal form names them. Variants the seller already offers are left alone. Returns the new
 * offers, or null when the proposal has no price.
 */
export async function offersFromProposal(
  tx: Prisma.TransactionClient,
  buybox: BuyboxService,
  product: Product & { proposedBySellerId: string },
): Promise<Offer[] | null> {
  const sellerId = product.proposedBySellerId;
  // Locked: a suspension at the same moment waits, or is seen here.
  await tx.$queryRaw`SELECT id FROM seller.seller WHERE id = ${sellerId}::uuid FOR SHARE`;
  const seller = await tx.seller.findUnique({
    where: { id: sellerId },
    select: { status: true, deletedAt: true, digitalAllowedAt: true },
  });
  if (!seller || seller.deletedAt || seller.status !== 'approved') {
    throw new AppError('PROPOSAL_SELLER_NOT_APPROVED', 409, {
      detail: 'the seller who proposed this product is not approved',
    });
  }
  const digital = product.kind !== 'physical';
  if (digital && !seller.digitalAllowedAt) {
    throw new AppError('DIGITAL_NOT_ALLOWED', 409, {
      detail: 'the seller who proposed this product may not sell digital goods',
    });
  }

  const variants = await tx.variant.findMany({
    where: { productId: product.id, status: 'active', deletedAt: null },
    select: { id: true },
    orderBy: { position: 'asc' },
  });
  const own = await tx.offer.findMany({
    where: { sellerId, variantId: { in: variants.map((v) => v.id) }, deletedAt: null },
    select: { variantId: true },
  });
  const taken = new Set(own.map((o) => o.variantId));
  const open = variants.filter((v) => !taken.has(v.id));
  if (open.length === 0) return [];
  if (!product.basePriceMinor || product.basePriceMinor <= 0n) return null;

  const offers: Offer[] = [];
  for (const variant of open) {
    const start = createOfferRequestSchema.safeParse({
      variantId: variant.id,
      priceMinor: product.basePriceMinor.toString(),
      currency: product.currency,
    });
    // An old proposal in a currency offers cannot have, or above the limit: ask for a new price.
    if (!start.success) return null;
    offers.push(
      await insertOffer(tx, buybox, {
        sellerId,
        variantId: variant.id,
        priceMinor: product.basePriceMinor,
        currency: start.data.currency,
        condition: start.data.condition,
        handlingDays: digital ? 0 : start.data.handlingDays,
        changedMindReturnable: digital ? false : start.data.changedMindReturnable,
        minQty: start.data.minQty,
        status: digital ? 'under_review' : 'out_of_stock',
      }),
    );
  }
  return offers;
}

/** The product row, locked until the end of the transaction; its status must still be `status`. */
export async function lockProductStatus(
  tx: Prisma.TransactionClient,
  id: string,
  status: Product['status'],
): Promise<void> {
  const [row] = await tx.$queryRaw<{ status: string }[]>`
    SELECT status::text AS status FROM catalog.product WHERE id = ${id}::uuid FOR UPDATE`;
  if (row?.status !== status) {
    throw new AppError('CONFLICT', 409, {
      detail: 'product was modified concurrently; reload and try again',
    });
  }
}
