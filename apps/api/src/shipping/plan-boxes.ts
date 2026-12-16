/** One item line of a seller part. */
export interface BoxLineInput {
  lineId: string;
  offerId: string;
  qty: number;
}

/** A stock row of one of those offers. */
export interface BoxStockInput {
  stockId: string;
  offerId: string;
  warehouseId: string;
  isDefaultWarehouse: boolean;
  available: number;
}

export interface PlannedBox {
  warehouseId: string;
  items: { lineId: string; offerId: string; stockId: string; qty: number }[];
}

export type BoxPlan =
  | { ok: true; boxes: PlannedBox[] }
  | { ok: false; short: { offerId: string; available: number }[] };

interface WarehouseStock {
  id: string;
  isDefault: boolean;
  stocks: BoxStockInput[];
}

/**
 * Which warehouse sends what, for one seller part (plan/50 SH-P5, SH-T12). One warehouse that has
 * everything wins, the default one first. Otherwise: the default warehouse, then each time the one
 * that covers most of what is left; a warehouse the others can do without is dropped again. Ties go
 * by id, so the same stock always gives the same boxes.
 */
export function planBoxes(
  lines: readonly BoxLineInput[],
  stocks: readonly BoxStockInput[],
): BoxPlan {
  const need = sumByOffer(lines.map((l) => ({ offerId: l.offerId, qty: l.qty })));
  const warehouses = groupByWarehouse(stocks.filter((s) => need.has(s.offerId) && s.available > 0));

  const total = stockByOffer(warehouses);
  const short = [...need]
    .filter(([offerId, qty]) => (total.get(offerId) ?? 0) < qty)
    .map(([offerId]) => ({ offerId, available: total.get(offerId) ?? 0 }));
  if (short.length > 0) return { ok: false, short };

  const single = warehouses.find((w) => coversAll([w], need));
  const chosen = single ? [single] : chooseWarehouses(warehouses, need);
  return { ok: true, boxes: fillBoxes(lines, chosen) };
}

function chooseWarehouses(
  warehouses: readonly WarehouseStock[],
  need: ReadonlyMap<string, number>,
): WarehouseStock[] {
  const left = new Map(need);
  const chosen: WarehouseStock[] = [];
  const open = [...warehouses];
  const covers = (w: WarehouseStock): number =>
    [...stockByOffer([w])].reduce((sum, [id, qty]) => sum + Math.min(qty, left.get(id) ?? 0), 0);

  while ([...left.values()].some((qty) => qty > 0)) {
    let pick = 0;
    if (!open[0]?.isDefault) {
      open.forEach((w, i) => {
        const best = open[pick];
        if (best && covers(w) > covers(best)) pick = i;
      });
    }
    const [next] = open.splice(pick, 1);
    if (!next) throw new Error('planBoxes: stock ran out after the total was checked');
    for (const [id, qty] of stockByOffer([next])) {
      const missing = left.get(id) ?? 0;
      left.set(id, missing - Math.min(qty, missing));
    }
    chosen.push(next);
  }

  // The default one is tried last: it only goes when the others really do without it.
  let kept = chosen;
  for (const w of [...chosen].reverse()) {
    const without = kept.filter((k) => k !== w);
    if (coversAll(without, need)) kept = without;
  }
  return kept;
}

/** A line stays in one box when one of the chosen warehouses has all of it. */
function fillBoxes(
  lines: readonly BoxLineInput[],
  warehouses: readonly WarehouseStock[],
): PlannedBox[] {
  const free = new Map(warehouses.flatMap((w) => w.stocks.map((s) => [s.stockId, s.available])));
  const boxes = warehouses.map((w): PlannedBox => ({ warehouseId: w.id, items: [] }));

  for (const line of lines) {
    const rows = warehouses.flatMap((w, i) =>
      w.stocks.filter((s) => s.offerId === line.offerId).map((s) => ({ ...s, box: boxes[i] })),
    );
    const whole = rows.find((r) => (free.get(r.stockId) ?? 0) >= line.qty);
    let left = line.qty;
    for (const row of whole ? [whole] : rows) {
      const qty = Math.min(left, free.get(row.stockId) ?? 0);
      if (qty === 0) continue;
      row.box?.items.push({
        lineId: line.lineId,
        offerId: line.offerId,
        stockId: row.stockId,
        qty,
      });
      free.set(row.stockId, (free.get(row.stockId) ?? 0) - qty);
      left -= qty;
    }
  }
  return boxes.filter((b) => b.items.length > 0);
}

/** Default warehouse first, then by id. */
function groupByWarehouse(stocks: readonly BoxStockInput[]): WarehouseStock[] {
  const byId = new Map<string, WarehouseStock>();
  for (const s of [...stocks].sort((a, b) => compare(a.stockId, b.stockId))) {
    const w = byId.get(s.warehouseId);
    if (w) w.stocks.push(s);
    else
      byId.set(s.warehouseId, { id: s.warehouseId, isDefault: s.isDefaultWarehouse, stocks: [s] });
  }
  return [...byId.values()].sort(
    (a, b) => Number(b.isDefault) - Number(a.isDefault) || compare(a.id, b.id),
  );
}

function coversAll(
  warehouses: readonly WarehouseStock[],
  need: ReadonlyMap<string, number>,
): boolean {
  const have = stockByOffer(warehouses);
  return [...need].every(([offerId, qty]) => (have.get(offerId) ?? 0) >= qty);
}

function stockByOffer(warehouses: readonly WarehouseStock[]): Map<string, number> {
  return sumByOffer(
    warehouses.flatMap((w) => w.stocks.map((s) => ({ offerId: s.offerId, qty: s.available }))),
  );
}

function sumByOffer(rows: readonly { offerId: string; qty: number }[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const r of rows) sums.set(r.offerId, (sums.get(r.offerId) ?? 0) + r.qty);
  return sums;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
