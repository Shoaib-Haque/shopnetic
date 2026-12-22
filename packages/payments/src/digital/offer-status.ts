import { digitalOfferSellable, digitalOfferStatus, type ProductKind } from '@shopnetic/contracts';
import type { Prisma } from '@shopnetic/db';

/** What a digital offer has to sell: live files by scan result and free keys (plan/51 DG-T28). */
export async function digitalOfferStock(
  tx: Prisma.TransactionClient,
  offerId: string,
): Promise<{ cleanFiles: number; otherFiles: number; freeKeys: number }> {
  const [files, freeKeys] = await Promise.all([
    tx.digitalFile.groupBy({
      by: ['scanStatus'],
      where: { offerId, replacedAt: null },
      _count: { _all: true },
    }),
    tx.licenseKey.count({ where: { offerId, status: 'free' } }),
  ]);
  let cleanFiles = 0;
  let otherFiles = 0;
  for (const f of files) {
    if (f.scanStatus === 'clean') cleanFiles += f._count._all;
    else otherFiles += f._count._all;
  }
  return { cleanFiles, otherFiles, freeKeys };
}

/**
 * Sets a digital offer's status from its review and what it can sell, after any change to its
 * files, keys or review. Locks the offer row so two changes do not race. Returns the new status,
 * or null when the offer is not a digital one. Writes `offer.updated` to the inventory outbox, so
 * search and the live product page pick up the new stock and status (plan/51 DG-T38).
 */
export async function refreshDigitalOfferStatus(
  tx: Prisma.TransactionClient,
  offerId: string,
): Promise<string | null> {
  await tx.$queryRaw`SELECT id FROM inventory.offer WHERE id = ${offerId}::uuid FOR UPDATE`;
  const offer = await tx.offer.findUnique({
    where: { id: offerId },
    select: {
      status: true,
      digitalApprovedAt: true,
      deletedAt: true,
      variantId: true,
      sellerId: true,
    },
  });
  if (!offer || offer.deletedAt) return null;
  const variant = await tx.variant.findUnique({
    where: { id: offer.variantId },
    select: { product: { select: { kind: true } } },
  });
  if (!variant) return null;
  const kind: ProductKind = variant.product.kind;
  if (kind === 'physical') return null;
  const stock = await digitalOfferStock(tx, offerId);
  // plan/51 DG2: a key held by an open checkout is still for sale until it is sold; without this the
  // offer would turn "Out of stock" under the buyer who holds its last key.
  const heldKeys =
    kind === 'digital_key' ? await tx.licenseKey.count({ where: { offerId, status: 'held' } }) : 0;
  const next = digitalOfferStatus({
    current: offer.status,
    approved: offer.digitalApprovedAt !== null,
    sellable: digitalOfferSellable(kind, { ...stock, freeKeys: stock.freeKeys + heldKeys }),
  });
  if (next !== offer.status) {
    await tx.offer.update({ where: { id: offerId }, data: { status: next } });
  }
  await writeOfferUpdated(tx, {
    offerId,
    sellerId: offer.sellerId,
    variantId: offer.variantId,
    statusChanged: next !== offer.status,
  });
  return next;
}

/**
 * The `offer.updated` inventory outbox event that offer edits write; search rebuilds the variant's
 * document from it (with the buy box), and the live product page shows the new stock.
 */
export async function writeOfferUpdated(
  tx: Pick<Prisma.TransactionClient, 'inventoryOutbox'>,
  e: { offerId: string; sellerId: string; variantId: string; statusChanged: boolean },
): Promise<void> {
  await tx.inventoryOutbox.create({
    data: {
      aggregateType: 'offer',
      aggregateId: e.offerId,
      eventType: 'offer.updated',
      payload: { ...e, priceChanged: false },
    },
  });
}
