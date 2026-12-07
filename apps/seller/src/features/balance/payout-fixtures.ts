import type { SellerOwnPayout, SellerPayoutOverview } from '@shopnetic/contracts';

/** Test data for the seller payout views. */
export function payoutOverview(over: Partial<SellerPayoutOverview> = {}): SellerPayoutOverview {
  return {
    currency: 'USD',
    balances: {
      escrowMinor: 4587,
      availableMinor: 2500,
      reserveMinor: 0,
      owedMinor: 0,
      payableMinor: 2500,
    },
    openMinor: 0,
    eligible: true,
    reasons: [],
    nextRunAt: '2026-12-14T03:00:00.000Z',
    holdReason: null,
    reserve: null,
    nextReserveReleaseAt: null,
    owedSince: null,
    bankHoldUntil: null,
    terms: { version: 1, accepted: true },
    lastFailureCode: null,
    ...over,
  };
}

export const ownPayout: SellerOwnPayout = {
  id: '00000000-0000-4000-8000-000000000201',
  runWeek: '2026-11-30',
  method: 'stripe_transfer',
  amountMinor: 18894,
  currency: 'USD',
  status: 'sent',
  stripeTransferRef: 'tr_123',
  failureCode: null,
  reference: null,
  createdAt: '2026-12-07T04:34:37.000Z',
};
