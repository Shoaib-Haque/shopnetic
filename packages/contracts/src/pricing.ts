export interface SaleWindowOffer<T extends bigint | number = bigint | number> {
  salePriceMinor?: T | null | undefined;
  saleStartsAt?: Date | string | null | undefined;
  saleEndsAt?: Date | string | null | undefined;
}

/**
 * Evaluates whether an offer's promotional sale price is currently active.
 *
 * Window rule:
 * - started = !startsAt || startsAt <= now
 * - notEnded = !endsAt || endsAt >= now
 * Returns `salePriceMinor` if active, otherwise `null`.
 */
export function activeSalePriceMinor<T extends bigint | number>(
  offer: SaleWindowOffer<T>,
  now: Date = new Date(),
): T | null {
  if (offer.salePriceMinor == null) {
    return null;
  }

  const startsAt =
    offer.saleStartsAt instanceof Date
      ? offer.saleStartsAt
      : typeof offer.saleStartsAt === 'string'
        ? new Date(offer.saleStartsAt)
        : null;

  const endsAt =
    offer.saleEndsAt instanceof Date
      ? offer.saleEndsAt
      : typeof offer.saleEndsAt === 'string'
        ? new Date(offer.saleEndsAt)
        : null;

  const started = !startsAt || startsAt.getTime() <= now.getTime();
  const notEnded = !endsAt || endsAt.getTime() >= now.getTime();

  return started && notEnded ? offer.salePriceMinor : null;
}

export interface PriceableOffer<T extends bigint | number = bigint | number>
  extends SaleWindowOffer<T> {
  priceMinor: T;
}

/**
 * Returns the effective price for an offer:
 * if an active promotional sale price applies, returns `salePriceMinor`, otherwise `priceMinor`.
 */
export function effectivePriceMinor<T extends bigint | number>(
  offer: PriceableOffer<T>,
  now: Date = new Date(),
): T {
  const sale = activeSalePriceMinor(offer, now);
  return sale !== null ? sale : offer.priceMinor;
}

import type { CampaignType } from './campaigns.js';

/** A campaign price as shown before the cart (plan/49 CM-T6, quantity 1). */
export interface ListedCampaignPrice {
  priceMinor: bigint;
  campaignName: string;
  campaignSlug: string;
  campaignType: CampaignType;
  endsAt: Date;
  /** The deal units are gone: the own price applies again. */
  soldOut: boolean;
  /** CM-T33: floor(sold_qty * 100 / deal_qty), 100 when sold out, null without deal_qty. */
  dealClaimedPct: number | null;
}

/** CM-T33: percentage of deal units sold (0..100, never 100 before last unit), or null. */
export function computeDealClaimedPct(
  dealQty: number | null,
  soldQty: number,
  soldOut: boolean,
): number | null {
  if (dealQty === null || dealQty <= 0) return null;
  if (soldOut || soldQty >= dealQty) return 100;
  if (soldQty <= 0) return 0;
  return Math.floor((soldQty * 100) / dealQty);
}

/** What a buyer pays for one unit: the campaign price while it is on, else the own price. */
export function listedPriceMinor(
  offer: PriceableOffer<bigint>,
  campaign: Pick<ListedCampaignPrice, 'priceMinor' | 'soldOut'> | null | undefined,
  now: Date = new Date(),
): bigint {
  return campaign && !campaign.soldOut ? campaign.priceMinor : effectivePriceMinor(offer, now);
}

export interface CampaignEntryLiveWindow {
  liveFrom: Date | string | null | undefined;
  liveTo: Date | string | null | undefined;
  endsAt: Date | string;
}

/**
 * CM-T18: the single shared rule for whether a campaign entry is currently ON.
 * An entry is on when `live_from` is set, `live_to` is null, and `now < ends_at`.
 */
export function isCampaignEntryLive(
  entry: CampaignEntryLiveWindow | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!entry || entry.liveFrom == null || entry.liveTo != null) {
    return false;
  }
  const endsMs =
    entry.endsAt instanceof Date ? entry.endsAt.getTime() : new Date(entry.endsAt).getTime();
  return Number.isFinite(endsMs) && now.getTime() < endsMs;
}

export type CampaignRefusalReason =
  | 'sold_out'
  | 'insufficient_units'
  | 'buyer_limit'
  | 'budget_exhausted';

/**
 * CM-T24: does this line stop checkout until the buyer lowers its quantity? Only when some units can
 * still be had at the deal price. With none left (sold out, budget used up, limit already used) the
 * own price applies and the buyer can go on.
 */
export function dealNeedsLowerQty(line: {
  campaignIssue: CampaignRefusalReason | null;
  campaignBuyerLimit: number | null;
  campaignBuyerBought: number;
}): boolean {
  if (line.campaignIssue === 'insufficient_units') return true;
  return (
    line.campaignIssue === 'buyer_limit' &&
    line.campaignBuyerLimit !== null &&
    line.campaignBuyerBought < line.campaignBuyerLimit
  );
}

export interface CampaignPricingEntryInput extends CampaignEntryLiveWindow {
  entryId: string;
  campaignId: string;
  campaignName: string;
  campaignPriceMinor: bigint;
  fundingBaseMinor: bigint;
  platformShareBps: number;
  dealQty: number | null;
  perBuyerLimit: number | null;
  sellerContinue: boolean;
  allowSellerContinue: boolean;
}

export interface ResolveCampaignPricingInput {
  ownPriceMinor: bigint;
  volumePriceMinor: bigint | null;
  qty: number;
  entry: CampaignPricingEntryInput | null;
  unitsLeft: number | null;
  budgetLeftMinor: bigint | null;
  buyerBoughtAndHeldCount: number;
  now?: Date;
}

export interface ResolvedCampaignPricing {
  winner: 'own' | 'volume' | 'campaign';
  effectiveUnitPriceMinor: bigint;
  campaignEntryId: string | null;
  campaignId: string | null;
  campaignName: string | null;
  discountMinor: bigint;
  platformPartMinor: bigint;
  sellerPartMinor: bigint;
  refusalReason: CampaignRefusalReason | null;
  unitsLeft: number | null;
  buyerLimit: number | null;
  buyerBought: number;
}

/**
 * Pure campaign pricing & funding split (plan/49 CM-T6, CM-T18, CM-T19, CM-T20, CM-T24, CM-T25).
 * Money is BigInt minor units with integer division floor; no floats.
 */
export function resolveCampaignPricing(
  input: ResolveCampaignPricingInput,
): ResolvedCampaignPricing {
  const now = input.now ?? new Date();
  const nonCampaignWinner: 'own' | 'volume' =
    input.volumePriceMinor !== null && input.volumePriceMinor < input.ownPriceMinor
      ? 'volume'
      : 'own';
  const nonCampaignUnit =
    nonCampaignWinner === 'volume' ? input.volumePriceMinor! : input.ownPriceMinor;

  const fallback = (
    refusalReason: CampaignRefusalReason | null = null,
  ): ResolvedCampaignPricing => ({
    winner: nonCampaignWinner,
    effectiveUnitPriceMinor: nonCampaignUnit,
    campaignEntryId: null,
    campaignId: null,
    campaignName: null,
    discountMinor: 0n,
    platformPartMinor: 0n,
    sellerPartMinor: 0n,
    refusalReason,
    unitsLeft: input.unitsLeft,
    buyerLimit: input.entry?.perBuyerLimit ?? null,
    buyerBought: input.buyerBoughtAndHeldCount,
  });

  const entry = input.entry;
  if (!entry || !isCampaignEntryLive(entry, now)) {
    return fallback(null);
  }

  // CM-T19: C wins only when strictly lower than both own price and volume price.
  const beatsOwn = entry.campaignPriceMinor < input.ownPriceMinor;
  const beatsVolume =
    input.volumePriceMinor === null || entry.campaignPriceMinor < input.volumePriceMinor;
  if (!beatsOwn || !beatsVolume) {
    return fallback(null);
  }

  // CM-T24: deal quantity & per-buyer limit (a line is never split across two prices).
  if (input.unitsLeft !== null) {
    if (input.unitsLeft <= 0) {
      return fallback('sold_out');
    }
    if (input.unitsLeft < input.qty) {
      return fallback('insufficient_units');
    }
  }

  if (
    entry.perBuyerLimit !== null &&
    input.buyerBoughtAndHeldCount + input.qty > entry.perBuyerLimit
  ) {
    return fallback('buyer_limit');
  }

  // CM-T20: funding split capped by fundingBaseMinor.
  const q = BigInt(input.qty);
  const discountMinor = (input.ownPriceMinor - entry.campaignPriceMinor) * q;
  const cappedBase =
    input.ownPriceMinor < entry.fundingBaseMinor ? input.ownPriceMinor : entry.fundingBaseMinor;
  const rawPlatformBase =
    cappedBase > entry.campaignPriceMinor ? (cappedBase - entry.campaignPriceMinor) * q : 0n;
  let platformPartMinor = (rawPlatformBase * BigInt(entry.platformShareBps)) / 10000n;
  let sellerPartMinor = discountMinor - platformPartMinor;

  // CM-T25: budget check; sellerContinue keeps C with P = 0 and S = D.
  if (input.budgetLeftMinor !== null && platformPartMinor > input.budgetLeftMinor) {
    if (entry.allowSellerContinue && entry.sellerContinue) {
      platformPartMinor = 0n;
      sellerPartMinor = discountMinor;
    } else {
      return fallback('budget_exhausted');
    }
  }

  return {
    winner: 'campaign',
    effectiveUnitPriceMinor: entry.campaignPriceMinor,
    campaignEntryId: entry.entryId,
    campaignId: entry.campaignId,
    campaignName: entry.campaignName,
    discountMinor,
    platformPartMinor,
    sellerPartMinor,
    refusalReason: null,
    unitsLeft: input.unitsLeft,
    buyerLimit: entry.perBuyerLimit,
    buyerBought: input.buyerBoughtAndHeldCount,
  };
}

export type CampaignEntryPriceState = 'on' | 'budget_off' | 'own_price_lower';

export interface CampaignEntryBudgetShortfall {
  unitPlatformPartMinor: bigint;
  budgetLeftMinor: bigint;
}

export interface EvaluateCampaignEntryStateInput {
  campaignStatus: 'draft' | 'open' | 'scheduled' | 'live' | 'ended' | 'cancelled';
  entryStatus:
    | 'pending'
    | 'invited'
    | 'approved'
    | 'rejected'
    | 'withdrawn'
    | 'removed'
    | 'sold_out'
    | 'expired';
  ownPriceMinor: bigint;
  campaignPriceMinor: bigint;
  fundingBaseMinor: bigint;
  platformShareBps: number;
  budgetLeftMinor: bigint | null;
  allowSellerContinue: boolean;
  sellerContinue: boolean;
  liveFrom: Date | string | null;
  liveTo: Date | string | null;
  endsAt: Date | string;
  now?: Date;
}

/**
 * CM-T34: one shared function built on `resolveCampaignPricing` that determines an approved
 * live entry's price state (`on`, `budget_off`, `own_price_lower`) and any budget shortfall
 * warning for admin on pending/invited/approved entries.
 */
export function evaluateCampaignEntryState(input: EvaluateCampaignEntryStateInput): {
  priceState: CampaignEntryPriceState | null;
  budgetShortfall: CampaignEntryBudgetShortfall | null;
} {
  const now = input.now ?? new Date();
  const endsAtDate = input.endsAt instanceof Date ? input.endsAt : new Date(input.endsAt);

  // Measure one unit's platform part via resolveCampaignPricing without a budget cap.
  let unitPlatformPartMinor = 0n;
  if (input.campaignPriceMinor < input.ownPriceMinor && input.platformShareBps > 0) {
    const probe = resolveCampaignPricing({
      ownPriceMinor: input.ownPriceMinor,
      volumePriceMinor: null,
      qty: 1,
      entry: {
        entryId: '00000000-0000-0000-0000-000000000000',
        campaignId: '00000000-0000-0000-0000-000000000000',
        campaignName: '',
        campaignPriceMinor: input.campaignPriceMinor,
        fundingBaseMinor: input.fundingBaseMinor,
        platformShareBps: input.platformShareBps,
        dealQty: null,
        perBuyerLimit: null,
        sellerContinue: input.sellerContinue,
        allowSellerContinue: input.allowSellerContinue,
        liveFrom: now,
        liveTo: null,
        endsAt: new Date(now.getTime() + 60_000),
      },
      unitsLeft: null,
      budgetLeftMinor: null,
      buyerBoughtAndHeldCount: 0,
      now,
    });
    unitPlatformPartMinor = probe.platformPartMinor;
  }

  const canCheckShortfall =
    input.entryStatus === 'pending' ||
    input.entryStatus === 'invited' ||
    input.entryStatus === 'approved';
  const budgetShortfall: CampaignEntryBudgetShortfall | null =
    canCheckShortfall &&
    input.budgetLeftMinor !== null &&
    unitPlatformPartMinor > input.budgetLeftMinor
      ? { unitPlatformPartMinor, budgetLeftMinor: input.budgetLeftMinor }
      : null;

  if (
    input.campaignStatus !== 'live' ||
    input.entryStatus !== 'approved' ||
    now.getTime() >= endsAtDate.getTime()
  ) {
    return { priceState: null, budgetShortfall };
  }

  if (input.campaignPriceMinor >= input.ownPriceMinor) {
    return { priceState: 'own_price_lower', budgetShortfall };
  }

  const resolved = resolveCampaignPricing({
    ownPriceMinor: input.ownPriceMinor,
    volumePriceMinor: null,
    qty: 1,
    entry: {
      entryId: '00000000-0000-0000-0000-000000000000',
      campaignId: '00000000-0000-0000-0000-000000000000',
      campaignName: '',
      campaignPriceMinor: input.campaignPriceMinor,
      fundingBaseMinor: input.fundingBaseMinor,
      platformShareBps: input.platformShareBps,
      dealQty: null,
      perBuyerLimit: null,
      sellerContinue: input.sellerContinue,
      allowSellerContinue: input.allowSellerContinue,
      liveFrom: input.liveFrom ?? now,
      liveTo: null,
      endsAt: endsAtDate,
    },
    unitsLeft: null,
    budgetLeftMinor: input.budgetLeftMinor,
    buyerBoughtAndHeldCount: 0,
    now,
  });

  if (
    resolved.refusalReason === 'budget_exhausted' ||
    (input.liveFrom !== null && input.liveTo !== null)
  ) {
    return { priceState: 'budget_off', budgetShortfall };
  }
  if (resolved.winner === 'campaign') {
    return { priceState: 'on', budgetShortfall };
  }
  return { priceState: 'own_price_lower', budgetShortfall };
}
