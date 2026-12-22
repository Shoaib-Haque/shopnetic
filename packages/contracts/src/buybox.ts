import { listedPriceMinor, type ListedCampaignPrice, type SaleWindowOffer } from './pricing.js';

export interface BuyboxCandidateStock {
  onHand: number;
  reserved: number;
  backorder: boolean;
}

export interface BuyboxCandidateOffer extends SaleWindowOffer<bigint> {
  id: string;
  sellerId: string;
  priceMinor: bigint;
  currency: string;
  handlingDays: number;
  createdAt: Date;
  stocks: BuyboxCandidateStock[];
}

export interface ResolveBuyboxParams {
  offers: BuyboxCandidateOffer[];
  approvedSellerIds: Iterable<string>;
  productCurrency?: string | null | undefined;
  /** Campaign price per offer id, from `loadListedCampaignPrices` (plan/49 CM-T6). */
  campaignPrices?: ReadonlyMap<string, Pick<ListedCampaignPrice, 'priceMinor' | 'soldOut'>>;
  now?: Date | undefined;
  /**
   * plan/51 DG-T8: units of digital offers, which have no stock rows (free keys; a file is always
   * there). An offer in this map uses it instead of its stock rows.
   */
  digitalUnits?: ReadonlyMap<string, number> | undefined;
}

export interface ResolvedBuyboxWinner {
  offer: BuyboxCandidateOffer;
  effectivePrice: bigint;
  totalAvailable: number;
  allowsBackorder: boolean;
}

export interface ResolvedBuybox {
  winner: ResolvedBuyboxWinner | null;
  winningOfferId: string | null;
  winningSellerId: string | null;
  winningPriceMinor: bigint | null;
  winningCurrency: string | null;
  minPriceMinor: bigint | null;
  maxPriceMinor: bigint | null;
  sellerCount: number;
}

/**
 * Pure calculation for resolving the Buy-Box winner and price range for a variant.
 *
 * Rules:
 * 1. Only active offers from approved sellers are eligible.
 * 2. Effective price: the campaign price while it is on, else the active sale price, else `priceMinor`.
 * 3. Qualifying offers must have available stock (`onHand - reserved > 0`) or allow backorders; a
 *    digital offer counts its free keys, a file offer is always available (`digitalUnits`).
 * 4. Competition is scoped to the product reference currency (default 'USD') if any qualifying offers match it,
 *    otherwise scopes to the currency with the most qualifying offers.
 * 5. Winner ranking:
 *    - Lowest effective price
 *    - Highest total available stock
 *    - Lowest handling days
 *    - Earliest offer creation date
 * 6. Min/max prices reflect all eligible approved seller offers in the resolved currency.
 */
export function resolveBuybox({
  offers,
  approvedSellerIds,
  productCurrency = 'USD',
  campaignPrices,
  now = new Date(),
  digitalUnits,
}: ResolveBuyboxParams): ResolvedBuybox {
  const approvedSet =
    approvedSellerIds instanceof Set ? approvedSellerIds : new Set(approvedSellerIds);
  const eligibleOffers = offers.filter((o) => approvedSet.has(o.sellerId));

  const getEffectivePrice = (o: BuyboxCandidateOffer): bigint => {
    return listedPriceMinor(o, campaignPrices?.get(o.id), now);
  };

  const withAvailability = eligibleOffers.map((o) => {
    const digital = digitalUnits?.get(o.id);
    const totalAvailable =
      digital ?? o.stocks.reduce((sum, s) => sum + Math.max(0, s.onHand - s.reserved), 0);
    const allowsBackorder = digital === undefined && o.stocks.some((s) => s.backorder);
    return {
      offer: o,
      effectivePrice: getEffectivePrice(o),
      totalAvailable,
      allowsBackorder,
    };
  });

  const qualifyingOffers = withAvailability.filter(
    (item) => item.totalAvailable > 0 || item.allowsBackorder,
  );

  const referenceCurrency = productCurrency ?? 'USD';
  const activeCurrencies = qualifyingOffers.map((q) => q.offer.currency);
  const hasProductCurrencyOffers = activeCurrencies.includes(referenceCurrency);

  let targetCurrency: string | null = null;
  if (qualifyingOffers.length > 0) {
    if (hasProductCurrencyOffers) {
      targetCurrency = referenceCurrency;
    } else {
      const currencyCounts = new Map<string, number>();
      for (const curr of activeCurrencies) {
        currencyCounts.set(curr, (currencyCounts.get(curr) ?? 0) + 1);
      }
      let maxCount = 0;
      for (const [curr, count] of currencyCounts.entries()) {
        if (count > maxCount) {
          maxCount = count;
          targetCurrency = curr;
        }
      }
    }
  }

  const sameCurrencyQualifying = targetCurrency
    ? qualifyingOffers.filter((item) => item.offer.currency === targetCurrency)
    : [];

  const sorted = [...sameCurrencyQualifying].sort((a, b) => {
    if (a.effectivePrice < b.effectivePrice) return -1;
    if (a.effectivePrice > b.effectivePrice) return 1;
    if (a.totalAvailable > b.totalAvailable) return -1;
    if (a.totalAvailable < b.totalAvailable) return 1;
    if (a.offer.handlingDays < b.offer.handlingDays) return -1;
    if (a.offer.handlingDays > b.offer.handlingDays) return 1;
    return a.offer.createdAt.getTime() - b.offer.createdAt.getTime();
  });

  const winner = sorted[0] ?? null;

  const sameCurrencyOffers = targetCurrency
    ? eligibleOffers.filter((o) => o.currency === targetCurrency)
    : eligibleOffers;
  const allPrices = sameCurrencyOffers.map(getEffectivePrice);
  const minPriceMinor = allPrices.length > 0 ? allPrices.reduce((m, p) => (p < m ? p : m)) : null;
  const maxPriceMinor = allPrices.length > 0 ? allPrices.reduce((m, p) => (p > m ? p : m)) : null;
  const sellerCount = new Set(eligibleOffers.map((o) => o.sellerId)).size;

  return {
    winner,
    winningOfferId: winner ? winner.offer.id : null,
    winningSellerId: winner ? winner.offer.sellerId : null,
    winningPriceMinor: winner ? winner.effectivePrice : null,
    winningCurrency: winner ? winner.offer.currency : null,
    minPriceMinor,
    maxPriceMinor,
    sellerCount,
  };
}
