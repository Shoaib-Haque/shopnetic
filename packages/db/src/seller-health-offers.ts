import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

async function productIdsOf(tx: Tx, variantIds: string[]): Promise<Map<string, string>> {
  const variants = await tx.variant.findMany({
    where: { id: { in: [...new Set(variantIds)] } },
    select: { id: true, productId: true },
  });
  return new Map(variants.map((v) => [v.id, v.productId]));
}

async function offerEvent(
  tx: Tx,
  o: { id: string; sellerId: string; variantId: string; productId: string },
  status: 'active' | 'suppressed',
): Promise<void> {
  // Same event as staff suppression (plan/35): search and Buy Box consumers react to it.
  await tx.inventoryOutbox.create({
    data: {
      aggregateType: 'offer',
      aggregateId: o.id,
      eventType: 'offer.updated',
      payload: {
        offerId: o.id,
        sellerId: o.sellerId,
        variantId: o.variantId,
        productId: o.productId,
        status,
        statusChanged: true,
      },
    },
  });
}

/**
 * plan/53 SD-P3: hides every active offer of the seller for a health case and remembers which
 * ones, so only those come back. Returns the variants whose Buy Box must be recalculated (after
 * the transaction, or with the caller's own recalculation inside it).
 */
export async function hideSellerOffersForHealthCase(
  tx: Tx,
  caseId: string,
  sellerId: string,
): Promise<{ count: number; variantIds: string[] }> {
  const offers = await tx.offer.findMany({
    where: { sellerId, status: 'active', deletedAt: null },
    select: { id: true, variantId: true },
  });
  if (offers.length === 0) return { count: 0, variantIds: [] };
  const products = await productIdsOf(
    tx,
    offers.map((o) => o.variantId),
  );
  await tx.offer.updateMany({
    where: { id: { in: offers.map((o) => o.id) }, status: 'active' },
    data: { status: 'suppressed' },
  });
  await tx.sellerHealthHiddenOffer.createMany({
    data: offers.map((o) => ({ caseId, offerId: o.id, variantId: o.variantId })),
    skipDuplicates: true,
  });
  for (const o of offers) {
    await offerEvent(
      tx,
      { id: o.id, sellerId, variantId: o.variantId, productId: products.get(o.variantId) ?? '' },
      'suppressed',
    );
  }
  return { count: offers.length, variantIds: [...new Set(offers.map((o) => o.variantId))] };
}

/**
 * plan/53 SD-P3: brings back the offers this case hid that are still hidden (an offer staff
 * suppressed for another reason after that stays hidden only if it was not on this list; a
 * deleted offer stays deleted). Returns the variants to recalculate.
 */
export async function restoreHealthCaseOffers(
  tx: Tx,
  caseId: string,
  now: Date,
): Promise<{ count: number; variantIds: string[] }> {
  const rows = await tx.sellerHealthHiddenOffer.findMany({
    where: { caseId, restoredAt: null },
    select: { offerId: true },
  });
  if (rows.length === 0) return { count: 0, variantIds: [] };
  const offers = await tx.offer.findMany({
    where: { id: { in: rows.map((r) => r.offerId) }, status: 'suppressed', deletedAt: null },
    select: { id: true, sellerId: true, variantId: true },
  });
  const products = await productIdsOf(
    tx,
    offers.map((o) => o.variantId),
  );
  if (offers.length > 0) {
    await tx.offer.updateMany({
      where: { id: { in: offers.map((o) => o.id) }, status: 'suppressed' },
      data: { status: 'active' },
    });
  }
  await tx.sellerHealthHiddenOffer.updateMany({
    where: { caseId, restoredAt: null },
    data: { restoredAt: now },
  });
  for (const o of offers) {
    await offerEvent(
      tx,
      {
        id: o.id,
        sellerId: o.sellerId,
        variantId: o.variantId,
        productId: products.get(o.variantId) ?? '',
      },
      'active',
    );
  }
  return { count: offers.length, variantIds: [...new Set(offers.map((o) => o.variantId))] };
}
