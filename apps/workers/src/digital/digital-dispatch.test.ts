import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import { buildDigitalDispatchJobs, isDigitalDispatchEvent } from './digital-dispatch.js';

const links = { sellerWebUrl: 'http://seller.test', appWebUrl: 'http://shop.test' };

describe('digital notices (plan/51 DG-T21)', () => {
  it('tells the seller which file was refused, with a link to the offer', () => {
    const offerId = randomUUID();
    const accountId = randomUUID();
    const job: DomainEventJob = {
      id: randomUUID(),
      eventType: DomainEvent.DIGITAL_FILE_REFUSED,
      aggregateType: 'digital_file',
      aggregateId: randomUUID(),
      payload: {
        accountId,
        sellerId: randomUUID(),
        offerId,
        fileId: randomUUID(),
        fileName: 'a.zip',
      },
      createdAt: new Date().toISOString(),
      sourceSchema: 'seller',
    };
    expect(isDigitalDispatchEvent(job.eventType)).toBe(true);
    const [out] = buildDigitalDispatchJobs(job, links);
    expect(out?.eventKey).toBe('seller.digital_file_refused');
    expect(out?.accountIds).toEqual([accountId]);
    expect(out?.payload['_inAppPayload']).toEqual({ offerId, fileName: 'a.zip' });
    expect(out?.payload['sellerLink']).toBe(`http://seller.test/en/offers?digital=${offerId}`);
    expect(buildDigitalDispatchJobs({ ...job, payload: {} }, links)).toEqual([]);
  });

  it('DG4: reminds the buyer before the download period ends, naming the items, never a link to a file', () => {
    const buyerAccountId = randomUUID();
    const job: DomainEventJob = {
      id: randomUUID(),
      eventType: DomainEvent.DIGITAL_ACCESS_ENDING,
      aggregateType: 'sub_order',
      aggregateId: randomUUID(),
      payload: {
        buyerAccountId,
        orderId: randomUUID(),
        subOrderId: randomUUID(),
        orderNumber: 'SN-1',
        sellerName: 'Acme',
        titles: ['Field Guide'],
        endsAt: '2027-12-22T10:00:00.000Z',
      },
      createdAt: new Date().toISOString(),
      sourceSchema: 'orders',
    };
    expect(isDigitalDispatchEvent(job.eventType)).toBe(true);
    const [out] = buildDigitalDispatchJobs(job, links);
    expect(out?.eventKey).toBe('buyer.digital_access_ending');
    expect(out?.accountIds).toEqual([buyerAccountId]);
    expect(out?.payload['endsOn']).toBe('Dec 22, 2027');
    expect(out?.payload['buyerLink']).toBe('http://shop.test/en/account/downloads');
    expect(String(out?.payload['_fallbackText'])).toMatch(/- Field Guide/);
  });

  it('DG4: tells the seller how many keys are left', () => {
    const offerId = randomUUID();
    const job: DomainEventJob = {
      id: randomUUID(),
      eventType: DomainEvent.DIGITAL_LOW_KEYS,
      aggregateType: 'offer',
      aggregateId: offerId,
      payload: {
        accountId: randomUUID(),
        sellerId: randomUUID(),
        offerId,
        title: 'Game',
        keysLeft: 3,
      },
      createdAt: new Date().toISOString(),
      sourceSchema: 'seller',
    };
    const [out] = buildDigitalDispatchJobs(job, links);
    expect(out?.eventKey).toBe('seller.digital_low_keys');
    expect(out?.payload['_inAppPayload']).toEqual({ offerId, keysLeft: 3 });
    expect(out?.payload['sellerLink']).toBe(`http://seller.test/en/offers?digital=${offerId}`);
  });
});
