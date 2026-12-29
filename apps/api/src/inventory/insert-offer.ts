import { recordOfferPrice, type Offer, type Prisma } from '@shopnetic/db';
import type { BuyboxService } from './buybox.service.js';
import { writeInventoryOutbox } from './inventory-outbox.js';

/** A new offer with everything that belongs to it: price history, buy box and its event. */
export async function insertOffer(
  tx: Prisma.TransactionClient,
  buybox: BuyboxService,
  data: Prisma.OfferUncheckedCreateInput,
  stock?: { warehouseId: string; onHand: number },
): Promise<Offer> {
  const offer = await tx.offer.create({ data });
  if (stock) await tx.stock.create({ data: { offerId: offer.id, ...stock } });
  await recordOfferPrice(tx, offer.id);
  await buybox.recalculate(offer.variantId, tx);
  await writeInventoryOutbox(tx, 'offer', 'offer.created', offer.id, {
    offerId: offer.id,
    sellerId: offer.sellerId,
    variantId: offer.variantId,
    priceMinor: offer.priceMinor.toString(),
    currency: offer.currency,
  });
  return offer;
}
