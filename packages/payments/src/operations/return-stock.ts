import { Prisma, type OfferStatus } from '@shopnetic/db';

/**
 * Releases committed stock reservations of a cancelled sub-order and puts units back on the
 * original warehouse stock rows, once (plan/42 section 2, OL-7b). Returns touched variant IDs
 * so each caller can run its own buy-box recalculation.
 */
export async function returnCommittedStock(
  tx: Prisma.TransactionClient,
  checkoutSessionId: string,
  offerIds: string[],
): Promise<string[]> {
  if (offerIds.length === 0) return [];
  const taken = await tx.$queryRaw<{ stock_id: string; qty: number }[]>(Prisma.sql`
    UPDATE "inventory"."stock_reservation"
    SET "status" = 'released', "updated_at" = now()
    WHERE "session_id" = ${checkoutSessionId}::uuid
      AND "offer_id" IN (${Prisma.join(offerIds.map((id) => Prisma.sql`${id}::uuid`))})
      AND "status" = 'committed'
    RETURNING "stock_id", "qty"`);

  // Same lock order everywhere, so two cancellations cannot wait for each other.
  const byStock = new Map<string, number>();
  for (const t of taken) byStock.set(t.stock_id, (byStock.get(t.stock_id) ?? 0) + t.qty);

  const offers = new Set<string>();
  for (const [stockId, qty] of [...byStock].sort(([a], [b]) => a.localeCompare(b))) {
    const stock = await tx.stock.update({
      where: { id: stockId },
      data: { onHand: { increment: qty } },
    });
    offers.add(stock.offerId);
    await tx.inventoryOutbox.create({
      data: {
        aggregateType: 'stock',
        aggregateId: stock.id,
        eventType: 'stock.updated',
        payload: {
          stockId: stock.id,
          offerId: stock.offerId,
          warehouseId: stock.warehouseId,
          onHand: stock.onHand,
        },
      },
    });
  }

  const variantIds = new Set<string>();
  for (const offerId of [...offers].sort()) {
    const offer = await tx.offer.findUniqueOrThrow({
      where: { id: offerId },
      select: { status: true, variantId: true, sellerId: true, deletedAt: true },
    });
    if (!offer.deletedAt && (offer.status === 'active' || offer.status === 'out_of_stock')) {
      const stocks = await tx.stock.findMany({ where: { offerId } });
      const hasStock = stocks.some((s) => s.backorder) || stocks.some((s) => s.onHand > 0);
      const status: OfferStatus = hasStock ? 'active' : 'out_of_stock';
      if (status !== offer.status) {
        await tx.offer.update({ where: { id: offerId }, data: { status } });
        await tx.inventoryOutbox.create({
          data: {
            aggregateType: 'offer',
            aggregateId: offerId,
            eventType: 'offer.updated',
            payload: {
              offerId,
              sellerId: offer.sellerId,
              variantId: offer.variantId,
              status,
              statusChanged: true,
            },
          },
        });
      }
    }
    variantIds.add(offer.variantId);
  }
  return [...variantIds].sort();
}
