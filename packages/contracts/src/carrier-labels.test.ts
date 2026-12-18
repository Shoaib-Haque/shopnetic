import { describe, expect, it } from 'vitest';
import { labelSizeHint, requestLabelSchema } from './carrier-labels.js';

const unit = (qty: number, weightG: number | null, dims: object | null = null) => ({
  qty,
  weightG,
  dims,
});

describe('labelSizeHint (plan/50 SH-T41)', () => {
  it('weighs the items; a variant without a weight counts the default', () => {
    expect(labelSizeHint([unit(2, 300), unit(1, null)], 500).weightG).toBe(1100);
  });

  it('gives the size only for one unit with all three sides', () => {
    const dims = { length: 300, width: 200, height: 100 };
    expect(labelSizeHint([unit(1, 900, dims)], 500)).toEqual({
      weightG: 900,
      lengthMm: 300,
      widthMm: 200,
      heightMm: 100,
    });
    for (const units of [
      [unit(2, 900, dims)],
      [unit(1, 900, dims), unit(1, 100, dims)],
      [unit(1, 900, { length: 300, width: 200 })],
      [unit(1, 900, { length: 300, width: 200, height: 5 })],
      [unit(1, 900, null)],
    ]) {
      expect(labelSizeHint(units, 500)).toMatchObject({
        lengthMm: null,
        widthMm: null,
        heightMm: null,
      });
    }
  });

  it('leaves the weight empty above what a carrier takes', () => {
    expect(labelSizeHint([unit(1, 68_000)], 500).weightG).toBe(68_000);
    expect(labelSizeHint([unit(2, 34_001)], 500).weightG).toBeNull();
  });

  it('the request takes 1 g to 68 kg and 10 to 2,740 mm per side', () => {
    const ok = {
      weightG: 1,
      lengthMm: 10,
      widthMm: 2740,
      heightMm: 10,
      expectedUpdatedAt: '2026-12-17T10:00:00.000Z',
    };
    expect(requestLabelSchema.safeParse(ok).success).toBe(true);
    for (const bad of [{ weightG: 0 }, { weightG: 68_001 }, { lengthMm: 9 }, { heightMm: 2741 }]) {
      expect(requestLabelSchema.safeParse({ ...ok, ...bad }).success).toBe(false);
    }
  });
});
