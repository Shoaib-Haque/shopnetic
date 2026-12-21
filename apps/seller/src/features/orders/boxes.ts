import {
  sellerOrderTabOf,
  type SellerOrderBox,
  type SellerOrderSummary,
  type SellerOrderTab,
} from '@shopnetic/contracts';

/** How often a page asks while a label waits for the bank or the carrier. */
export const LABEL_POLL_MS = 5000;

/** Boxes are named only when an order has several; with one box the order is the box. */
export function hasSeveralBoxes(order: Pick<SellerOrderSummary, 'boxes'>): boolean {
  return order.boxes.length > 1;
}

/** Still to be packed; another box of the order may already be on its way. */
export function waitingBoxes(order: Pick<SellerOrderSummary, 'boxes'>): SellerOrderBox[] {
  return order.boxes.filter((b) => b.status === 'waiting');
}

/** On the way back to the seller; another box of the order may have arrived. */
export function boxesComingBack(order: Pick<SellerOrderSummary, 'boxes'>): SellerOrderBox[] {
  return order.boxes.filter((b) => b.status === 'returning');
}

export function tabOfOrder(order: Pick<SellerOrderSummary, 'status' | 'boxes'>): SellerOrderTab {
  return sellerOrderTabOf(
    order.status,
    waitingBoxes(order).length > 0,
    boxesComingBack(order).length > 0,
  );
}

/** Only this box is refunded; the rest of the order goes on (plan/50 SH3). */
export function isBoxRefunded(
  order: Pick<SellerOrderSummary, 'status' | 'boxes'>,
  box: SellerOrderBox,
): boolean {
  if (!hasSeveralBoxes(order) || order.status === 'cancelled') return false;
  return box.cancelledBy !== null || box.status === 'returning' || box.status === 'returned';
}

/** The pack-by time only matters until the last box is packed. */
export function isToBePacked(order: Pick<SellerOrderSummary, 'status' | 'boxes'>): boolean {
  const tab = tabOfOrder(order);
  return tab === 'to_confirm' || tab === 'to_pack';
}

/**
 * A box can be packed once the order is confirmed, also after another box has left. A carrier box
 * is packed by its label instead (plan/50 SH-T37).
 */
export function boxesToPack(order: Pick<SellerOrderSummary, 'status' | 'boxes'>): SellerOrderBox[] {
  return order.status === 'pending' ? [] : waitingBoxes(order).filter((b) => b.way !== 'carrier');
}

/** Carrier boxes that wait for their label (plan/50 SH-T37). */
export function boxesNeedingLabel(
  order: Pick<SellerOrderSummary, 'status' | 'boxes'>,
): SellerOrderBox[] {
  return order.status === 'pending' ? [] : waitingBoxes(order).filter((b) => b.way === 'carrier');
}

/** The bank or the carrier has not answered yet: the page asks again by itself. */
export function isLabelInProgress(box: Pick<SellerOrderBox, 'label'>): boolean {
  return box.label?.status === 'pending' || box.label?.status === 'buying';
}

/** The boxes that one click on "packed" has just closed. */
export function justPacked(
  before: Pick<SellerOrderSummary, 'boxes'>,
  after: Pick<SellerOrderSummary, 'boxes'>,
): SellerOrderBox[] {
  const waited = new Set(waitingBoxes(before).map((b) => b.id));
  return after.boxes.filter((b) => waited.has(b.id) && b.status === 'packed');
}

export interface LabelBox {
  key: string;
  parcelCode: string;
  itemCount: number;
  /** null: the only box of the order. */
  boxNo: number | null;
}

/** Labels to print: one box, or every box that waits for pickup. */
export function labelBoxes(
  order: Pick<SellerOrderSummary, 'id' | 'status' | 'parcelCode' | 'itemCount' | 'boxes'>,
  boxId?: string,
): LabelBox[] {
  // A carrier box has the carrier's label instead (plan/50 SH-T44).
  if (!hasSeveralBoxes(order)) {
    return order.status === 'packed' && order.parcelCode && order.boxes[0]?.way !== 'carrier'
      ? [{ key: order.id, parcelCode: order.parcelCode, itemCount: order.itemCount, boxNo: null }]
      : [];
  }
  return order.boxes.flatMap((b) =>
    b.status === 'packed' &&
    b.parcelCode &&
    b.way !== 'carrier' &&
    (boxId === undefined || b.id === boxId)
      ? [
          {
            key: b.id,
            parcelCode: b.parcelCode,
            itemCount: b.items.reduce((n, i) => n + i.qty, 0),
            boxNo: b.boxNo,
          },
        ]
      : [],
  );
}
