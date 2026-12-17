import { Prisma, type OfferStatus } from '@shopnetic/db';

/**
 * Releases committed stock reservations of a cancelled sub-order and puts units back on the
 * original warehouse stock rows, once (plan/42 section 2, OL-7b). Returns touched variant IDs
 * so each caller can run its own buy-box recalculation.
 *
 * `qtyByOfferId`: only so many units. `stockId`: the row they were taken from, when one box of
 * several comes back (plan/50 SH3).
 */
export async function returnCommittedStock(
  tx: Prisma.TransactionClient,
  checkoutSessionId: string,
  offerIds: string[],
  qtyByOfferId?: ReadonlyMap<string, number>,
  stockId?: string,
): Promise<string[]> {
  if (offerIds.length === 0) return [];
  const byStock = new Map<string, number>();

  if (!qtyByOfferId) {
    const taken = await tx.$queryRaw<{ stock_id: string; qty: number }[]>(Prisma.sql`
      UPDATE "inventory"."stock_reservation"
      SET "status" = 'released', "updated_at" = now()
      WHERE "session_id" = ${checkoutSessionId}::uuid
        AND "offer_id" IN (${Prisma.join(offerIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND "status" = 'committed'
      RETURNING "stock_id", "qty"`);

    for (const t of taken) byStock.set(t.stock_id, (byStock.get(t.stock_id) ?? 0) + t.qty);
  } else {
    const rows = await tx.$queryRaw<
      { id: string; offer_id: string; stock_id: string; qty: number }[]
    >(
      Prisma.sql`
        SELECT "id", "offer_id", "stock_id", "qty"
        FROM "inventory"."stock_reservation"
        WHERE "session_id" = ${checkoutSessionId}::uuid
          AND "offer_id" IN (${Prisma.join(offerIds.map((id) => Prisma.sql`${id}::uuid`))})
          AND "status" = 'committed'
          ${stockId === undefined ? Prisma.empty : Prisma.sql`AND "stock_id" = ${stockId}::uuid`}
        ORDER BY "id"
        FOR UPDATE`,
    );
    const remainingByOffer = new Map<string, number>();
    for (const offerId of offerIds) {
      const q = qtyByOfferId.get(offerId) ?? 0;
      if (q > 0) remainingByOffer.set(offerId, q);
    }

    for (const r of rows) {
      const need = remainingByOffer.get(r.offer_id) ?? 0;
      if (need <= 0) continue;
      if (r.qty <= need) {
        await tx.$queryRaw(Prisma.sql`
          UPDATE "inventory"."stock_reservation"
          SET "status" = 'released', "updated_at" = now()
          WHERE "id" = ${r.id}::uuid`);
        byStock.set(r.stock_id, (byStock.get(r.stock_id) ?? 0) + r.qty);
        remainingByOffer.set(r.offer_id, need - r.qty);
      } else {
        await tx.$queryRaw(Prisma.sql`
          UPDATE "inventory"."stock_reservation"
          SET "qty" = "qty" - ${need}, "updated_at" = now()
          WHERE "id" = ${r.id}::uuid`);
        byStock.set(r.stock_id, (byStock.get(r.stock_id) ?? 0) + need);
        remainingByOffer.set(r.offer_id, 0);
      }
    }

    for (const [offerId, rem] of remainingByOffer) {
      if (rem <= 0) continue;
      const fallbackStock = await tx.stock.findFirst({
        where: { offerId, ...(stockId === undefined ? {} : { id: stockId }) },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      if (fallbackStock) {
        byStock.set(fallbackStock.id, (byStock.get(fallbackStock.id) ?? 0) + rem);
      }
    }
  }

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
