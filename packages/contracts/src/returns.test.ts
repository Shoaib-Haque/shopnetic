import { describe, expect, it } from 'vitest';
import { createReturnRequestSchema, reasonKindFor } from './returns.js';

const SUB_ORDER_ID = '01950000-0000-7000-8000-000000000001';
const ORDER_LINE_ID = '01950000-0000-7000-8000-000000000002';

describe('returns contracts (RT0)', () => {
  it('refuses seller-fault reason without photos (RT-P1)', () => {
    const res = createReturnRequestSchema.safeParse({
      subOrderId: SUB_ORDER_ID,
      resolution: 'refund',
      lines: [
        {
          orderLineId: ORDER_LINE_ID,
          qty: 1,
          reason: 'damaged',
          photos: [],
        },
      ],
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues.some((i) => i.path.includes('photos'))).toBe(true);
    }
  });

  it('allows changed-mind reason with 0 photos', () => {
    const res = createReturnRequestSchema.safeParse({
      subOrderId: SUB_ORDER_ID,
      resolution: 'refund',
      lines: [
        {
          orderLineId: ORDER_LINE_ID,
          qty: 1,
          reason: 'no_longer_needed',
          photos: [],
        },
      ],
    });
    expect(res.success).toBe(true);
    expect(reasonKindFor('no_longer_needed')).toBe('changed_mind');
    expect(reasonKindFor('damaged')).toBe('seller_fault');
  });

  it('refuses 6 photos (> 5 max)', () => {
    const res = createReturnRequestSchema.safeParse({
      subOrderId: SUB_ORDER_ID,
      resolution: 'refund',
      lines: [
        {
          orderLineId: ORDER_LINE_ID,
          qty: 1,
          reason: 'defective',
          photos: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
        },
      ],
    });
    expect(res.success).toBe(false);
  });

  it('refuses note longer than 500 characters', () => {
    const res = createReturnRequestSchema.safeParse({
      subOrderId: SUB_ORDER_ID,
      resolution: 'refund',
      lines: [
        {
          orderLineId: ORDER_LINE_ID,
          qty: 1,
          reason: 'no_longer_needed',
          note: 'a'.repeat(501),
          photos: [],
        },
      ],
    });
    expect(res.success).toBe(false);
  });
});
