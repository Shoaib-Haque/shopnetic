import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import { buildDigitalDispatchJobs, isDigitalDispatchEvent } from './digital-dispatch.js';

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
    const [out] = buildDigitalDispatchJobs(job, { sellerWebUrl: 'http://seller.test' });
    expect(out?.eventKey).toBe('seller.digital_file_refused');
    expect(out?.accountIds).toEqual([accountId]);
    expect(out?.payload['_inAppPayload']).toEqual({ offerId, fileName: 'a.zip' });
    expect(out?.payload['sellerLink']).toBe(`http://seller.test/en/offers?digital=${offerId}`);
    expect(buildDigitalDispatchJobs({ ...job, payload: {} }, { sellerWebUrl: 'x' })).toEqual([]);
  });
});
