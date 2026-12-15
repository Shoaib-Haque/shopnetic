import { describe, expect, it } from 'vitest';
import {
  campaignCreateBodySchema,
  campaignEntriesBodySchema,
  maxCampaignPriceMinor,
} from './campaigns.js';

const event = {
  type: 'event',
  slug: '12-12-sale',
  name: { en: '12.12 Sale' },
  startsAt: '2027-12-12T00:00:00.000Z',
  endsAt: '2027-12-13T23:59:00.000Z',
  minDiscountBps: 1000,
  platformShareBps: 3000,
  budgetMinor: 500_000,
};
const badFields = (patch: object): string[] => {
  const r = campaignCreateBodySchema.safeParse({ ...event, ...patch });
  return r.success ? [] : r.error.issues.map((i) => String(i.path[0]));
};

describe('campaign contracts (plan/49)', () => {
  it('gives the highest allowed price of the worked example, rounded down', () => {
    expect(maxCampaignPriceMinor(1900n, 1000)).toBe(1710n);
    expect(maxCampaignPriceMinor(999n, 1000)).toBe(899n);
  });

  it('accepts the worked example', () => {
    expect(badFields({})).toEqual([]);
  });

  it.each([
    ['end before start', { endsAt: '2027-12-11T00:00:00.000Z' }, 'endsAt'],
    ['flash over 24 hours', { type: 'flash' }, 'endsAt'],
    [
      'closing after start',
      { applicationsCloseAt: '2027-12-12T00:00:01.000Z' },
      'applicationsCloseAt',
    ],
    ['no discount', { minDiscountBps: 0 }, 'minDiscountBps'],
    ['share over 100 %', { platformShareBps: 10_001 }, 'platformShareBps'],
    ['platform part without a budget', { budgetMinor: null }, 'budgetMinor'],
    ['budget without a platform part', { platformShareBps: 0 }, 'budgetMinor'],
    ['bad slug', { slug: '12.12 Sale' }, 'slug'],
  ])('refuses %s with one message', (_name, patch, field) => {
    expect(badFields(patch)).toEqual([field]);
  });

  it('allows a flash sale of exactly 24 hours', () => {
    expect(badFields({ type: 'flash', endsAt: '2027-12-13T00:00:00.000Z' })).toEqual([]);
  });

  it('refuses the same offer twice and a buyer limit above the deal quantity', () => {
    const entry = { offerId: '01a27843-84e3-73c0-b8c5-e0f1d1bce6e0', campaignPriceMinor: 1500 };
    const ok = (entries: object[]) => campaignEntriesBodySchema.safeParse({ entries }).success;
    expect(ok([entry])).toBe(true);
    expect(ok([entry, entry])).toBe(false);
    expect(ok([{ ...entry, dealQty: 2, perBuyerLimit: 3 }])).toBe(false);
  });
});
