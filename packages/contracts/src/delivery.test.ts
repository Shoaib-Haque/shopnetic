import { describe, expect, it } from 'vitest';
import {
  attemptFailedRequestSchema,
  deliverRequestSchema,
  goesBack,
  deliveryPickupRequestSchema,
  normalizeParcelCode,
} from './delivery.js';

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

describe('attempts and proof', () => {
  it('goes back at once or the third time', () => {
    expect(goesBack('nobody_home', 1)).toBe(false);
    expect(goesBack('unsafe', 2)).toBe(false);
    expect(goesBack('other', 3)).toBe(true);
    for (const r of ['refused', 'wrong_address', 'damaged'] as const) {
      expect(goesBack(r, 1)).toBe(true);
    }
  });

  it('a note is needed for "other"', () => {
    const ok = (v: unknown) => attemptFailedRequestSchema.safeParse(v).success;
    expect(ok({ attemptNo: 1, reason: 'other' })).toBe(false);
    expect(ok({ attemptNo: 1, reason: 'other', note: '   ' })).toBe(false);
    expect(ok({ attemptNo: 1, reason: 'other', note: 'dog' })).toBe(true);
    expect(ok({ attemptNo: 4, reason: 'unsafe' })).toBe(false);
    expect(ok({ attemptNo: 1, reason: 'unsafe', note: 'x'.repeat(501) })).toBe(false);
  });

  it('deliver: a code or a reason, never both, always a name', () => {
    const ok = (v: unknown) => deliverRequestSchema.safeParse(v).success;
    expect(ok({ receivedBy: 'Jane', code: '012345' })).toBe(true);
    expect(ok({ receivedBy: 'Jane', withoutCodeReason: 'Phone off' })).toBe(true);
    expect(ok({ receivedBy: 'Jane' })).toBe(false);
    expect(ok({ receivedBy: ' ', code: '012345' })).toBe(false);
    expect(ok({ receivedBy: 'x'.repeat(101), code: '012345' })).toBe(false);
    expect(ok({ receivedBy: 'Jane', code: '12345' })).toBe(false);
    expect(ok({ receivedBy: 'Jane', code: '12345a' })).toBe(false);
    expect(ok({ receivedBy: 'Jane', withoutCodeReason: 'ab' })).toBe(false);
    expect(ok({ receivedBy: 'Jane', code: '012345', withoutCodeReason: 'Phone off' })).toBe(false);
  });
});
