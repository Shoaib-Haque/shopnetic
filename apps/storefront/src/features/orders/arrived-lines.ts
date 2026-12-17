import { arrivedUnits, type OrderLineView, type SubOrderView } from '@shopnetic/contracts';

/** The lines the buyer already has, with that many units: of several boxes some may still come. */
export function arrivedLines(
  parcel: Pick<SubOrderView, 'status' | 'boxes' | 'lines'>,
): OrderLineView[] {
  if (parcel.boxes.length < 2) return parcel.status === 'delivered' ? parcel.lines : [];
  const units = arrivedUnits(parcel.boxes);
  return parcel.lines.flatMap((line) => {
    const qty = units.get(line.id) ?? 0;
    return qty > 0 ? [{ ...line, qty }] : [];
  });
}
