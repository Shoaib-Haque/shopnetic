import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import {
  buildSellerPayoutDispatchJobs,
  isSellerPayoutDispatchEvent,
  reserveText,
} from './seller-payout-dispatch.js';

const sellerId = randomUUID();
const accountId = randomUUID();
const links = { sellerWebUrl: 'https://seller.test' };

function job(payload: Record<string, unknown>): DomainEventJob {
  return {
    id: randomUUID(),
    sourceSchema: 'seller',
    createdAt: '2026-12-07T10:00:00.000Z',
    eventType: DomainEvent.SELLER_PAYOUT_CHANGED,
    aggregateType: 'seller',
    aggregateId: sellerId,
    payload: {
      sellerId,
      accountId,
      reason: null,
      reservePercent: null,
      reserveDays: null,
      amountMinor: null,
      reference: null,
      payoutId: null,
      ...payload,
    },
    headers: { correlationId: 'c-1' },
  };
}

describe('seller payout notifications (plan/45 P3, PO-T24)', () => {
  it('handles only the payout-changed event', () => {
    expect(isSellerPayoutDispatchEvent(DomainEvent.SELLER_PAYOUT_CHANGED)).toBe(true);
    expect(isSellerPayoutDispatchEvent(DomainEvent.SELLER_STATUS_CHANGED)).toBe(false);
  });

  it('hold: one job to the seller account with the reason and the balance link', () => {
    const j = job({ kind: 'held', reason: 'Many returns' });
    const [out, ...rest] = buildSellerPayoutDispatchJobs(j, links);
    expect(rest).toHaveLength(0);
    expect(out).toMatchObject({
      eventId: j.id,
      eventKey: 'seller.payout_held',
      accountIds: [accountId],
      correlationId: 'c-1',
      payload: {
        reason: 'Many returns',
        balanceLink: 'https://seller.test/en/balance',
        _fallbackSubject: 'Your Shopnetic payouts are on hold',
        _inAppPayload: { reason: 'Many returns' },
      },
    });
  });

  it('reserve set and turned off read in plain words', () => {
    expect(reserveText(10, 30)).toBe(
      'Shopnetic now holds 10% of each released sale for 30 days before it can be paid out.',
    );
    expect(reserveText(0, null)).toBe('Shopnetic turned off the reserve on your payouts.');
    const [out] = buildSellerPayoutDispatchJobs(
      job({ kind: 'reserve_changed', reason: 'New seller', reservePercent: 10, reserveDays: 1 }),
      links,
    );
    expect(out?.eventKey).toBe('seller.payout_reserve_changed');
    expect(out?.payload['reserveText']).toContain('10% of each released sale for 1 day ');
    expect(out?.payload['_inAppPayload']).toEqual({
      reason: 'New seller',
      reservePercent: 10,
      reserveDays: 1,
    });
  });

  it('payment outside Stripe carries the amount and the reference', () => {
    const payoutId = randomUUID();
    const [out] = buildSellerPayoutDispatchJobs(
      job({ kind: 'outside_recorded', amountMinor: 2000, reference: 'WIRE-2', payoutId }),
      links,
    );
    expect(out?.eventKey).toBe('seller.payout_outside_recorded');
    expect(out?.payload).toMatchObject({
      amountText: '$20.00',
      reference: 'WIRE-2',
      _fallbackSubject: 'Payment recorded: $20.00',
      _inAppPayload: { amountMinor: 2000, currency: 'USD', payoutId },
    });
  });

  it('a malformed payload sends nothing', () => {
    expect(buildSellerPayoutDispatchJobs(job({ kind: 'nope' }), links)).toEqual([]);
  });
});
