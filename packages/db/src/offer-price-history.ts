import type { Prisma } from '@prisma/client';
import { effectivePriceMinor } from '@shopnetic/contracts';

type Tx = Prisma.TransactionClient;

/** The "lowest price" of an offer looks back this many days (plan/49 CM-D6). */
export const REFERENCE_PRICE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Records sale starts and ends that passed since the last call, each at its own time. Call it
 * BEFORE changing an offer's price or sale, inside the same transaction: after the change the old
 * sale dates are gone. The sale window sweeper calls it too. Locks the offer.
 */
export async function catchUpOfferPrice(tx: Tx, offerId: string, now = new Date()): Promise<void> {
  await sync(tx, offerId, now, true);
}

/** Records what the offer costs now. Call it AFTER creating an offer or changing its price. */
export async function recordOfferPrice(tx: Tx, offerId: string, now = new Date()): Promise<void> {
  await sync(tx, offerId, now, false);
}

/**
 * The lowest price the offer had in the last 30 days, in its current currency; since history
 * began when it is younger (plan/49 CM-P9). Also includes campaign prices (`C`) of any other
 * campaign entry for this offer that was live (`live_from` set) in the last 30 days (CM-T27).
 * Call {@link catchUpOfferPrice} first.
 */
export async function lowestRecentPriceMinor(
  tx: Tx,
  offerId: string,
  now = new Date(),
  excludeCampaignId?: string,
): Promise<bigint | null> {
  const since = new Date(now.getTime() - REFERENCE_PRICE_DAYS * DAY_MS);
  const current = await tx.offerPriceHistory.findFirst({ where: { offerId, toAt: null } });
  if (!current) return null;
  const { _min } = await tx.offerPriceHistory.aggregate({
    _min: { priceMinor: true },
    where: { offerId, currency: current.currency, OR: [{ toAt: null }, { toAt: { gt: since } }] },
  });
  let lowest = _min.priceMinor;

  const recentCampaignEntries = await tx.campaignEntry.findMany({
    where: {
      offerId,
      liveFrom: { not: null, lte: now },
      OR: [{ liveTo: null }, { liveTo: { gt: since } }],
      ...(excludeCampaignId ? { campaignId: { not: excludeCampaignId } } : {}),
    },
    select: { campaignPriceMinor: true },
  });
  for (const ce of recentCampaignEntries) {
    if (lowest === null || ce.campaignPriceMinor < lowest) {
      lowest = ce.campaignPriceMinor;
    }
  }
  return lowest;
}

export interface ShownOfferPrice {
  offerId: string;
  /** What the buyer sees now, campaign price included. */
  priceMinor: bigint;
  currency: string;
}

/**
 * The offers whose shown price is the lowest of the last 30 days (plan/54 SR-P16, SR-T15). Only when
 * that says something: the offer has 30 full days of history and did cost more within them. Reads
 * only, so a sale edge counts from the sweeper's next run.
 */
export async function offersAtLowestRecentPrice(
  db: Pick<Tx, 'offerPriceHistory' | 'campaignEntry'>,
  shown: readonly ShownOfferPrice[],
  now = new Date(),
): Promise<Set<string>> {
  const result = new Set<string>();
  if (shown.length === 0) return result;
  const since = new Date(now.getTime() - REFERENCE_PRICE_DAYS * DAY_MS);
  const offerId = { in: shown.map((s) => s.offerId) };
  const [history, campaigns] = await Promise.all([
    db.offerPriceHistory.findMany({
      where: { offerId, OR: [{ toAt: null }, { toAt: { gt: since } }] },
      select: { offerId: true, priceMinor: true, currency: true, fromAt: true },
    }),
    db.campaignEntry.findMany({
      where: {
        offerId,
        liveFrom: { not: null, lte: now },
        OR: [{ liveTo: null }, { liveTo: { gt: since } }],
      },
      select: { offerId: true, campaignPriceMinor: true },
    }),
  ]);
  for (const s of shown) {
    const rows = history.filter((h) => h.offerId === s.offerId);
    // Prices in another currency cannot be compared.
    if (rows.some((h) => h.currency !== s.currency)) continue;
    if (!rows.some((h) => h.fromAt <= since)) continue;
    if (!rows.some((h) => h.priceMinor > s.priceMinor)) continue;
    const wasLower =
      rows.some((h) => h.priceMinor < s.priceMinor) ||
      campaigns.some((c) => c.offerId === s.offerId && c.campaignPriceMinor < s.priceMinor);
    if (!wasLower) result.add(s.offerId);
  }
  return result;
}

async function sync(tx: Tx, offerId: string, now: Date, withEdges: boolean): Promise<void> {
  await tx.$queryRaw`
    SELECT "id" FROM "inventory"."offer" WHERE "id" = ${offerId}::uuid FOR NO KEY UPDATE
  `;
  const offer = await tx.offer.findUnique({
    where: { id: offerId },
    select: {
      priceMinor: true,
      currency: true,
      salePriceMinor: true,
      saleStartsAt: true,
      saleEndsAt: true,
    },
  });
  if (!offer) return;

  let open = await tx.offerPriceHistory.findFirst({ where: { offerId, toAt: null } });
  const checkedAt = open?.checkedAt;
  const moments =
    withEdges && checkedAt
      ? // A sale still runs at the exact moment it ends, so the price changes 1 ms later.
        [offer.saleStartsAt?.getTime(), offer.saleEndsAt && offer.saleEndsAt.getTime() + 1]
          .filter((ms): ms is number => typeof ms === 'number')
          .filter((ms) => ms > checkedAt.getTime() && ms <= now.getTime())
          .sort((a, b) => a - b)
          .map((ms) => new Date(ms))
      : [];

  for (const at of [...moments, now]) {
    const priceMinor = effectivePriceMinor(offer, at);
    if (open && open.priceMinor === priceMinor && open.currency === offer.currency) continue;
    const price = { priceMinor, currency: offer.currency };
    if (open && open.fromAt >= at) {
      // Two changes in the same millisecond: the first price was never on sale.
      open = await tx.offerPriceHistory.update({ where: { id: open.id }, data: price });
      continue;
    }
    if (open) {
      await tx.offerPriceHistory.update({ where: { id: open.id }, data: { toAt: at } });
    }
    open = await tx.offerPriceHistory.create({
      data: { offerId, ...price, fromAt: at, checkedAt: at },
    });
  }

  if (open && open.checkedAt < now) {
    await tx.offerPriceHistory.update({ where: { id: open.id }, data: { checkedAt: now } });
  }
}
