import { describe, expect, it } from 'vitest';
import { findNotificationEventDef } from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import { buildBuyerDispatchJobs, isBuyerDispatchEvent } from './buyer-dispatch.js';

const ACCOUNT = '0193a000-0000-7000-8000-000000000001';

function job(payload: Record<string, unknown>): DomainEventJob {
  return {
    id: 'evt-1',
    sourceSchema: 'identity',
    aggregateType: 'account',
    aggregateId: ACCOUNT,
    eventType: DomainEvent.BUYER_STATUS_CHANGED,
    payload,
    headers: { correlationId: 'corr-1' },
    createdAt: '2026-12-01T10:00:00.000Z',
  };
}

const links = { signIn: 'https://shop.test/en/login' };

describe('buyer account status email (plan/43 BM-D8)', () => {
  it('handles only the buyer status event', () => {
    expect(isBuyerDispatchEvent(DomainEvent.BUYER_STATUS_CHANGED)).toBe(true);
    expect(isBuyerDispatchEvent(DomainEvent.ORDER_PLACED)).toBe(false);
  });

  it.each([
    ['suspend', 'suspended', 'suspended'],
    ['ban', 'banned', 'banned'],
    ['reinstate', 'active', 'reinstated'],
    ['unban', 'active', 'unbanned'],
  ])('%s sends the %s case, email only, to the buyer', (action, to, caseKey) => {
    const [dispatch, ...rest] = buildBuyerDispatchJobs(
      job({ accountId: ACCOUNT, action, from: 'active', to, noteToBuyer: null }),
      links,
    );
    expect(rest).toEqual([]);
    expect(dispatch).toMatchObject({
      eventId: 'evt-1',
      eventKey: `buyer.account_status.${caseKey}`,
      accountIds: [ACCOUNT],
      correlationId: 'corr-1',
      payload: {
        _skipInApp: true,
        noteToBuyer: '',
        signInLink: 'Sign in: https://shop.test/en/login',
      },
    });
    // The case key resolves to the locked email entry of the catalog.
    const def = findNotificationEventDef(dispatch?.eventKey ?? '');
    expect(def?.eventKey).toBe('buyer.account_status');
    expect(def?.lockedChannels).toEqual(['email']);
  });

  it('puts only the note to the buyer in the email, never a reason', () => {
    const [dispatch] = buildBuyerDispatchJobs(
      job({
        accountId: ACCOUNT,
        action: 'suspend',
        from: 'active',
        to: 'suspended',
        noteToBuyer: 'Please call us',
        reason: 'internal fraud flag',
      }),
      links,
    );
    expect(dispatch?.payload['noteToBuyer']).toBe('Note from Shopnetic: Please call us\n\n');
    expect(JSON.stringify(dispatch)).not.toContain('internal fraud flag');
  });

  it('ignores a malformed payload', () => {
    expect(buildBuyerDispatchJobs(job({ accountId: 'nope' }), links)).toEqual([]);
  });
});
