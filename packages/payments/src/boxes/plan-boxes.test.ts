import { describe, expect, it } from 'vitest';
import { planBoxes, type BoxStockInput } from './plan-boxes.js';

/** `stock('dallas', { shirt: 2 })`; the warehouse called "default" is the default one. */
const stock = (warehouseId: string, offers: Record<string, number>): BoxStockInput[] =>
  Object.entries(offers).map(([offerId, available]) => ({
    stockId: `${warehouseId}:${offerId}`,
    offerId,
    warehouseId,
    isDefaultWarehouse: warehouseId === 'default',
    available,
  }));
const lines = (want: Record<string, number>) =>
  Object.entries(want).map(([offerId, qty]) => ({ lineId: `l-${offerId}`, offerId, qty }));

/** `{ warehouse: { offer: qty } }`, to read the result at a glance. */
function boxes(want: Record<string, number>, ...stocks: BoxStockInput[][]) {
  const plan = planBoxes(lines(want), stocks.flat());
  if (!plan.ok) throw new Error('short');
  return plan.boxes.map((b) => [
    b.warehouseId,
    Object.fromEntries(b.items.map((i) => [i.offerId, i.qty])),
  ]);
}

describe('planBoxes', () => {
  it('uses the default warehouse when it has everything', () => {
    expect(
      boxes({ a: 1, b: 1 }, stock('w1', { a: 9, b: 9 }), stock('default', { a: 1, b: 1 })),
    ).toEqual([['default', { a: 1, b: 1 }]]);
  });

  it('uses another warehouse when only that one has everything', () => {
    expect(boxes({ a: 2, b: 1 }, stock('default', { a: 5 }), stock('w1', { a: 2, b: 1 }))).toEqual([
      ['w1', { a: 2, b: 1 }],
    ]);
  });

  it('splits over two warehouses, default first', () => {
    expect(
      boxes({ mug: 1, shirt: 1 }, stock('a', { mug: 1 }), stock('default', { shirt: 1 })),
    ).toEqual([
      ['default', { shirt: 1 }],
      ['a', { mug: 1 }],
    ]);
  });

  it('then takes the warehouse that covers most of what is left', () => {
    expect(
      boxes(
        { a: 1, b: 1, c: 1 },
        stock('default', { a: 1 }),
        stock('w1', { b: 1 }),
        stock('w2', { b: 1, c: 1 }),
      ),
    ).toEqual([
      ['default', { a: 1 }],
      ['w2', { b: 1, c: 1 }],
    ]);
  });

  it('drops the default warehouse when the others do without it (fewest boxes)', () => {
    expect(
      boxes(
        { a: 2, b: 1 },
        stock('default', { a: 1 }),
        stock('w1', { a: 2 }),
        stock('w2', { b: 1 }),
      ),
    ).toEqual([
      ['w1', { a: 2 }],
      ['w2', { b: 1 }],
    ]);
  });

  it('drops it also when the rest of a line then comes from two warehouses', () => {
    expect(
      boxes(
        { a: 3, b: 1, c: 1 },
        stock('default', { a: 1 }),
        stock('w1', { a: 2, b: 1 }),
        stock('w2', { a: 1, c: 1 }),
      ),
    ).toEqual([
      ['w1', { a: 2, b: 1 }],
      ['w2', { a: 1, c: 1 }],
    ]);
  });

  it('finds the one warehouse with everything, even when it would lose the tie', () => {
    expect(
      boxes(
        { a: 1, b: 1 },
        stock('default', { a: 1 }),
        stock('w1', { b: 1 }),
        stock('w2', { a: 1, b: 1 }),
      ),
    ).toEqual([['w2', { a: 1, b: 1 }]]);
  });

  it('keeps a line in one box when one chosen warehouse has all of it', () => {
    expect(
      boxes({ a: 3, b: 1, c: 1 }, stock('default', { a: 1, c: 1 }), stock('w1', { a: 3, b: 1 })),
    ).toEqual([
      ['default', { c: 1 }],
      ['w1', { a: 3, b: 1 }],
    ]);
  });

  it('splits one line when no warehouse has all of it', () => {
    expect(boxes({ a: 3 }, stock('default', { a: 1 }), stock('w1', { a: 2 }))).toEqual([
      ['default', { a: 1 }],
      ['w1', { a: 2 }],
    ]);
  });

  it('gives the same boxes whatever the order of the stock rows', () => {
    const rows = [...stock('w2', { a: 1 }), ...stock('w1', { a: 1 }), ...stock('w3', { a: 1 })];
    const plan = planBoxes(lines({ a: 2 }), rows);
    expect(plan).toEqual(planBoxes(lines({ a: 2 }), [...rows].reverse()));
    expect(plan.ok && plan.boxes.map((b) => b.warehouseId)).toEqual(['w1', 'w2']);
  });

  it('says what is short, with the units of all warehouses', () => {
    expect(
      planBoxes(lines({ a: 4, b: 1, c: 1 }), [
        ...stock('default', { a: 1, b: 1 }),
        ...stock('w1', { a: 2, c: -3 }),
      ]),
    ).toEqual({
      ok: false,
      short: [
        { offerId: 'a', available: 3 },
        { offerId: 'c', available: 0 },
      ],
    });
  });

  it('counts two lines of the same offer together', () => {
    const two = [
      { lineId: 'l1', offerId: 'a', qty: 2 },
      { lineId: 'l2', offerId: 'a', qty: 2 },
    ];
    expect(planBoxes(two, stock('default', { a: 3 }))).toEqual({
      ok: false,
      short: [{ offerId: 'a', available: 3 }],
    });
    const plan = planBoxes(two, [...stock('default', { a: 3 }), ...stock('w1', { a: 1 })]);
    expect(
      plan.ok && plan.boxes.flatMap((b) => b.items.map((i) => [i.lineId, i.stockId, i.qty])),
    ).toEqual([
      ['l1', 'default:a', 2],
      ['l2', 'default:a', 1],
      ['l2', 'w1:a', 1],
    ]);
  });

  it('always adds up and never takes more than there is (500 random carts)', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    let planned = 0;
    for (let round = 0; round < 500; round++) {
      const want = lines(Object.fromEntries(['a', 'b', 'c'].map((o) => [o, 1 + rnd(4)])));
      const rows = ['default', 'w1', 'w2', 'w3'].flatMap((w) =>
        stock(w, { a: rnd(4), b: rnd(4), c: rnd(4) }),
      );
      const have = (offerId: string) =>
        rows.filter((r) => r.offerId === offerId).reduce((sum, r) => sum + r.available, 0);
      const plan = planBoxes(want, rows);
      expect(plan.ok).toBe(want.every((l) => have(l.offerId) >= l.qty));
      if (!plan.ok) continue;
      planned++;
      const items = plan.boxes.flatMap((b) => b.items);
      for (const l of want) {
        const got = items.filter((i) => i.lineId === l.lineId);
        expect(got.reduce((sum, i) => sum + i.qty, 0)).toBe(l.qty);
      }
      for (const r of rows) {
        const used = items.filter((i) => i.stockId === r.stockId);
        expect(used.reduce((sum, i) => sum + i.qty, 0)).toBeLessThanOrEqual(r.available);
      }
      expect(plan.boxes.every((b) => b.items.length > 0)).toBe(true);
    }
    expect(planned).toBeGreaterThan(100);
  });
});
