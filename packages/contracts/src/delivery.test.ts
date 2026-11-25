import { describe, expect, it } from 'vitest';
import { deliveryPickupRequestSchema, normalizeParcelCode } from './delivery.js';

describe('normalizeParcelCode', () => {
  it.each(['P-7F3K2', 'p-7f3k2', ' 7f3k2 ', 'P 7F3K2', 'P7F3K2'])('%s', (text) =>
    expect(normalizeParcelCode(text)).toBe('P-7F3K2'),
  );
  it('a code that starts with P keeps its P', () => {
    expect(normalizeParcelCode('PPPPP')).toBe('P-PPPPP');
    expect(normalizeParcelCode('P-PPPPP')).toBe('P-PPPPP');
  });
  it.each(['', 'P-7F3K', 'P-7F3K22', 'P-7F3KO', 'P-7F3K1', 'https://x.test/7F3K2', 'X-7F3K2'])(
    'refuses %s',
    (text) => expect(normalizeParcelCode(text)).toBeNull(),
  );
});

describe('deliveryPickupRequestSchema', () => {
  it('normalizes and refuses unknown keys', () => {
    expect(deliveryPickupRequestSchema.parse({ parcelCode: '7f3k2' })).toEqual({
      parcelCode: 'P-7F3K2',
    });
    expect(deliveryPickupRequestSchema.safeParse({ parcelCode: '7F3K' }).success).toBe(false);
    expect(deliveryPickupRequestSchema.safeParse({ parcelCode: '7F3K2', x: 1 }).success).toBe(
      false,
    );
  });
});
