import { describe, expect, it } from 'vitest';
import { normaliseSearchTerm, recoEventBatchSchema } from './reco.js';

const P = '0191c2b4-5a6e-7c3d-8e9f-0a1b2c3d4e5f';

describe('normaliseSearchTerm (RC-P13)', () => {
  it('lower-cases, trims and collapses spaces', () => {
    expect(normaliseSearchTerm('  Running   SHOES ')).toBe('running shoes');
  });

  it('takes out email addresses and long digit runs', () => {
    expect(normaliseSearchTerm('order 4242 4242 4242 for jane@example.com')).toBe('order for');
    expect(normaliseSearchTerm('call 555-123-4567')).toBe('call');
  });

  it('keeps short numbers such as sizes and model numbers', () => {
    expect(normaliseSearchTerm('iPhone 15 128 GB')).toBe('iphone 15 128 gb');
    expect(normaliseSearchTerm('size 10-12')).toBe('size 10-12');
  });

  it('cuts to 100 characters and returns null when nothing is left', () => {
    expect(normaliseSearchTerm('a'.repeat(150))).toHaveLength(100);
    expect(normaliseSearchTerm('   ')).toBeNull();
    expect(normaliseSearchTerm('jane@example.com')).toBeNull();
  });
});

describe('recoEventBatchSchema (RC-T12)', () => {
  it('accepts the four event types and defaults the view source', () => {
    const parsed = recoEventBatchSchema.parse({
      events: [
        { type: 'pdp_view', productId: P },
        { type: 'search', term: 'shoes', resultCount: 3 },
        { type: 'rail_impression', rail: 'also_viewed', surface: 'pdp', productIds: [P] },
        { type: 'rail_click', rail: 'also_viewed', surface: 'pdp', productId: P },
      ],
    });
    expect(parsed.events[0]).toMatchObject({ source: 'direct' });
  });

  it('refuses an empty batch, more than 20 events and unknown types', () => {
    expect(recoEventBatchSchema.safeParse({ events: [] }).success).toBe(false);
    const many = Array.from({ length: 21 }, () => ({ type: 'pdp_view', productId: P }));
    expect(recoEventBatchSchema.safeParse({ events: many }).success).toBe(false);
    expect(
      recoEventBatchSchema.safeParse({ events: [{ type: 'add_to_cart', productId: P }] }).success,
    ).toBe(false);
  });

  it('refuses a rail impression of more than 12 products', () => {
    const ids = Array.from({ length: 13 }, () => P);
    expect(
      recoEventBatchSchema.safeParse({
        events: [{ type: 'rail_impression', rail: 'trending', surface: 'home', productIds: ids }],
      }).success,
    ).toBe(false);
  });
});
