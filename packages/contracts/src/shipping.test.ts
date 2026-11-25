import { describe, expect, it } from 'vitest';
import { updateShippingPriceRequestSchema } from './shipping.js';

const base = {
  flatRateMinor: 499,
  freeOverMinor: 5000,
  expectedUpdatedAt: '2026-11-24T12:00:00.000Z',
};
const accepts = (patch: object): boolean =>
  updateShippingPriceRequestSchema.safeParse({ ...base, ...patch }).success;

describe('updateShippingPriceRequestSchema', () => {
  it.each([
    ['base', {}],
    ['flat 0', { flatRateMinor: 0 }],
    ['flat max', { flatRateMinor: 100_000 }],
    ['free-over off', { freeOverMinor: null }],
    ['free-over 1', { freeOverMinor: 1 }],
    ['free-over max', { freeOverMinor: 100_000_000 }],
  ])('accepts %s', (_name, patch) => expect(accepts(patch)).toBe(true));

  it.each([
    ['flat negative', { flatRateMinor: -1 }],
    ['flat over max', { flatRateMinor: 100_001 }],
    ['flat fraction', { flatRateMinor: 4.99 }],
    ['flat text', { flatRateMinor: '499' }],
    ['free-over 0', { freeOverMinor: 0 }],
    ['free-over over max', { freeOverMinor: 100_000_001 }],
    ['free-over left out', { freeOverMinor: undefined }],
    ['bad date', { expectedUpdatedAt: 'yesterday' }],
    ['unknown key', { currency: 'EUR' }],
  ])('rejects %s', (_name, patch) => expect(accepts(patch)).toBe(false));
});
