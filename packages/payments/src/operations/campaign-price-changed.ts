import { DomainEvent } from '@shopnetic/events';
import type { LedgerTx } from '../ledger/ledger.js';

/**
 * One event per offer whose campaign price went on or off (plan/49 CM-T10). Call it in the same
 * transaction as the change, so a crash loses nothing and a rollback tells nobody. The worker then
 * works out the buy box again, reindexes the variant and refreshes open product pages.
 */
export async function emitCampaignPriceChanged(
  tx: LedgerTx,
  entryIds: readonly string[],
): Promise<void> {
  if (entryIds.length === 0) return;
  const entries = await tx.campaignEntry.findMany({
    where: { id: { in: [...new Set(entryIds)] } },
    select: { offerId: true, offer: { select: { variantId: true } } },
  });
  await tx.inventoryOutbox.createMany({
    data: entries.map((e) => ({
      aggregateType: 'offer',
      aggregateId: e.offerId,
      eventType: DomainEvent.CAMPAIGN_OFFER_PRICE_CHANGED,
      payload: { offerId: e.offerId, variantId: e.offer.variantId },
    })),
  });
}
