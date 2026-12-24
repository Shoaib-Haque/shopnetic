import { describe, expect, it } from 'vitest';
import type { DomainEventJob } from '@shopnetic/events';
import { buildSellerHealthDispatchJobs, metricsText } from './seller-health-dispatch.js';

const job = (payload: Record<string, unknown>): DomainEventJob => ({
  id: 'evt-1',
  eventType: 'seller.health_notice',
  aggregateType: 'seller',
  aggregateId: 's1',
  payload,
  createdAt: '2026-12-24T04:20:00.000Z',
  sourceSchema: 'seller',
});
const base = {
  sellerId: '00000000-0000-4000-8000-000000000001',
  accountId: '00000000-0000-4000-8000-000000000002',
};
const links = { sellerWebUrl: 'https://seller.example' };

describe('seller health dispatch (plan/53 SD-P12)', () => {
  it('names the metrics in plain words', () => {
    expect(metricsText(['odr'])).toBe('Order defect rate');
    expect(metricsText(['odr', 'lsr', 'cr'])).toBe(
      'Order defect rate, Late shipment rate and Cancellation rate',
    );
  });

  it('warning: locked-email key with the hide date and a link to the health page', () => {
    const [j] = buildSellerHealthDispatchJobs(
      job({ ...base, kind: 'warning', metrics: ['lsr'], hideOn: '2027-01-07' }),
      links,
    );
    expect(j).toMatchObject({ eventKey: 'seller.health_warning', accountIds: [base.accountId] });
    expect(j!.payload['hideOn']).toBe('January 7, 2027');
    expect(j!.payload['healthLink']).toBe('https://seller.example/en/health');
    expect(String(j!.payload['_fallbackText'])).toContain('Late shipment rate is over its limit');
    expect(j!.payload['_inAppPayload']).toEqual({
      hideOn: '2027-01-07',
      reason: 'Late shipment rate',
    });
  });

  it('appeal answers share one key with the outcome', () => {
    const [j] = buildSellerHealthDispatchJobs(
      job({ ...base, kind: 'appeal_rejected', note: 'Late parcels continue.' }),
      links,
    );
    expect(j!.eventKey).toBe('seller.appeal_decided');
    expect(j!.payload['_inAppPayload']).toEqual({ appealOutcome: 'rejected' });
    expect(String(j!.payload['_fallbackText'])).toContain('Late parcels continue.');
  });

  it('a bad payload sends nothing', () => {
    expect(buildSellerHealthDispatchJobs(job({ kind: 'warning' }), links)).toEqual([]);
  });
});
