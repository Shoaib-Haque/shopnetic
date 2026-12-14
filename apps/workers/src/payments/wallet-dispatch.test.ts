import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import { buildWalletDispatchJobs, isWalletDispatchEvent } from './wallet-dispatch.js';
import { refundDestination } from '../orders/order-dispatch.js';

const buyer = randomUUID();
const cashoutId = randomUUID();
const job = (eventType: string, payload: Record<string, unknown>): DomainEventJob => ({
  id: randomUUID(),
  sourceSchema: 'orders',
  aggregateType: 'wallet_cashout',
  aggregateId: cashoutId,
  eventType,
  payload,
  headers: { correlationId: 'c-1' },
  createdAt: '2026-12-01T00:00:00.000Z',
});
const links = { wallet: 'http://localhost:3000/en/account/wallet' };

describe('wallet cash-out notifications (plan/47 RT4)', () => {
  it('only paid and cancelled reach the buyer (requested rings the admin bell instead)', () => {
    expect(isWalletDispatchEvent(DomainEvent.WALLET_CASHOUT_PAID)).toBe(true);
    expect(isWalletDispatchEvent(DomainEvent.WALLET_CASHOUT_CANCELLED)).toBe(true);
    expect(isWalletDispatchEvent(DomainEvent.WALLET_CASHOUT_REQUESTED)).toBe(false);
  });

  it('paid: in-app + email with amount, day and reference; never bank details', () => {
    const [out] = buildWalletDispatchJobs(
      job(DomainEvent.WALLET_CASHOUT_PAID, {
        cashoutId,
        buyerAccountId: buyer,
        amountMinor: 1550,
        reference: 'TRX-9',
        paidOn: '2026-12-01',
      }),
      links,
    );
    expect(out).toMatchObject({
      eventKey: 'buyer.wallet_cashout_paid',
      accountIds: [buyer],
      correlationId: 'c-1',
      payload: {
        amountFormatted: '$15.50',
        paidOn: 'December 1, 2026',
        reference: 'TRX-9',
        _inAppPayload: { cashoutId, amountMinor: 1550, currency: 'USD' },
      },
    });
    expect(String(out?.payload['_fallbackText'])).toContain('$15.50');
  });

  it('cancelled: says the money is still in the wallet and why', () => {
    const [out] = buildWalletDispatchJobs(
      job(DomainEvent.WALLET_CASHOUT_CANCELLED, {
        cashoutId,
        buyerAccountId: buyer,
        amountMinor: 500,
        reason: 'We could not reach you',
      }),
      links,
    );
    expect(out?.eventKey).toBe('buyer.wallet_cashout_cancelled');
    expect(String(out?.payload['_fallbackText'])).toContain('still in your wallet');
    expect(String(out?.payload['_fallbackText'])).toContain('We could not reach you');
  });

  it('a bad payload sends nothing', () => {
    expect(buildWalletDispatchJobs(job(DomainEvent.WALLET_CASHOUT_PAID, {}), links)).toEqual([]);
  });
});

describe('refundDestination: refund wording by where the money went (RT-P5)', () => {
  it('card only, wallet only, split', () => {
    expect(refundDestination(1000, 0, 'USD')).toMatchObject({
      caseSuffix: '',
      text: 'to your card',
    });
    expect(refundDestination(1000, 1000, 'USD')).toMatchObject({
      caseSuffix: '.wallet',
      text: 'to your Shopnetic wallet',
    });
    expect(refundDestination(1000, 400, 'USD')).toMatchObject({
      caseSuffix: '.split',
      vars: { cardFormatted: '$6.00', walletFormatted: '$4.00' },
    });
  });
});
