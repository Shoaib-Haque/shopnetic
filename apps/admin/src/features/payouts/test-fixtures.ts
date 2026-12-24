import { vi } from 'vitest';
import type { SellerPayoutSummary, SellerPayoutView } from '@shopnetic/contracts';

export const SELLER_ID = '00000000-0000-4000-8000-000000000001';

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export const apiError = (status: number, code: string) =>
  json({ error: { code, message: code, status } }, status);

export const transferPayout: SellerPayoutView = {
  id: '00000000-0000-4000-8000-000000000101',
  runWeek: '2026-11-30',
  sellerId: SELLER_ID,
  sellerName: 'Apex Sellers',
  method: 'stripe_transfer',
  amountMinor: 18894,
  currency: 'USD',
  status: 'sent',
  stripeTransferRef: 'tr_123',
  stripeDashboardUrl: 'https://dashboard.stripe.com/test/connect/transfers/tr_123',
  failureCode: null,
  reference: null,
  note: null,
  createdByName: null,
  createdAt: '2026-12-07T04:34:37.000Z',
  updatedAt: '2026-12-07T04:34:37.000Z',
};

export function summary(over: Partial<SellerPayoutSummary> = {}): SellerPayoutSummary {
  return {
    sellerId: SELLER_ID,
    balances: {
      escrowMinor: 4587,
      availableMinor: 2500,
      reserveMinor: 0,
      owedMinor: 0,
      payableMinor: 2500,
    },
    openMinor: 0,
    eligible: false,
    reasons: ['terms_not_accepted'],
    setting: {
      hold: false,
      holdReason: null,
      heldAt: null,
      heldByName: null,
      reservePercent: 0,
      reserveDays: null,
      reserveReason: null,
      owedSince: null,
      bankChangedAt: null,
      payWhileSuspended: false,
      payWhileSuspendedReason: null,
      updatedAt: '2026-12-07T04:00:00.000Z',
    },
    termsVersion: 1,
    termsAccepted: false,
    nextReserveReleaseAt: null,
    lastPayouts: [transferPayout],
    can: { manage: true, pause: false },
    ...over,
  };
}

/**
 * Answers the seller window's requests in order; the statements list (P5) gets an empty list on
 * the side. `apiCalls()` are the other calls, in order.
 */
export function mockFetchQueue(...steps: Array<Response | (() => Promise<Response>)>) {
  const queue = [...steps];
  const isStatements = (input: unknown) => String(input).includes('/statements');
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (isStatements(input)) return json({ data: [] });
    const next = queue.shift();
    if (!next) throw new Error(`unexpected fetch ${String(input)}`);
    return typeof next === 'function' ? next() : next;
  });
  const apiCalls = () => spy.mock.calls.filter(([input]) => !isStatements(input));
  return { spy, apiCalls };
}
