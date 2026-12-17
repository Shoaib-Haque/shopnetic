import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type {
  ReturnCondition,
  SellerCancelReason,
  SellerOrderBox,
  SellerOrderDetail,
  SellerOrderSummary,
} from '@shopnetic/contracts';
import { notify } from '@shopnetic/ui';
import {
  OrdersApiError,
  cancelOrder,
  confirmOrder,
  fetchOrder,
  packOrder,
  receiveOrderBack,
} from './api';
import { hasSeveralBoxes, justPacked } from './boxes';
import { isStale, orderErrorKey } from './error-copy';

export interface PackedOrder {
  order: SellerOrderSummary;
  /** Which boxes, when the order has several. */
  boxes: SellerOrderBox[];
}

export interface OrderActions {
  /** The order, or the one box, that is being saved. */
  busyId: string | null;
  cancelling: SellerOrderSummary | null;
  askCancel: (order: SellerOrderSummary | null) => void;
  /** Just packed: the codes are shown. */
  packed: PackedOrder | null;
  closePacked: () => void;
  /** Came back; asked whether it is still good. */
  receiving: SellerOrderSummary | null;
  askReceived: (order: SellerOrderSummary | null) => void;
  receive: (order: SellerOrderSummary, condition: ReturnCondition) => void;
  confirm: (order: SellerOrderSummary) => void;
  /** One box, or everything that is still to be packed. */
  pack: (order: SellerOrderSummary, boxId?: string) => void;
  cancel: (order: SellerOrderSummary, reason: SellerCancelReason, note: string) => void;
}

/** Confirm, pack and cancel, shared by the list and the detail page. One action at a time. */
export function useOrderActions(
  onChanged: (before: SellerOrderSummary, after: SellerOrderDetail) => void,
  onGone: (order: SellerOrderSummary) => void,
): OrderActions {
  const t = useTranslations('orders');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<SellerOrderSummary | null>(null);
  const [packed, setPacked] = useState<PackedOrder | null>(null);
  const [receiving, setReceiving] = useState<SellerOrderSummary | null>(null);
  // State is too late for a second click in the same frame.
  const running = useRef(false);

  async function run(
    order: SellerOrderSummary,
    call: () => Promise<SellerOrderDetail>,
    done: (after: SellerOrderDetail) => void,
    busyKey: string = order.id,
  ): Promise<void> {
    if (running.current) return;
    running.current = true;
    setBusyId(busyKey);
    try {
      const after = await call();
      setCancelling(null);
      setReceiving(null);
      onChanged(order, after);
      done(after);
    } catch (err: unknown) {
      notify.error(t(`errors.${orderErrorKey(err)}`), 5000);
      if (isStale(err)) {
        setCancelling(null);
        setReceiving(null);
        try {
          onChanged(order, await fetchOrder(order.id));
        } catch {
          // The message above already says to try again.
        }
      } else if (err instanceof OrdersApiError && err.code === 'ORDER_NOT_FOUND') {
        setCancelling(null);
        setReceiving(null);
        onGone(order);
      }
    } finally {
      running.current = false;
      setBusyId(null);
    }
  }

  return {
    busyId,
    cancelling,
    askCancel: setCancelling,
    packed,
    closePacked: () => setPacked(null),
    receiving,
    askReceived: setReceiving,
    receive: (order, condition) =>
      void run(
        order,
        () => receiveOrderBack(order.id, order.updatedAt, condition),
        () => notify.saved(t('toast.received', { number: order.orderNumber })),
      ),
    confirm: (order) =>
      void run(
        order,
        () => confirmOrder(order.id, order.updatedAt),
        () => notify.saved(t('toast.confirmed', { number: order.orderNumber })),
      ),
    pack: (order, boxId) =>
      void run(
        order,
        () => packOrder(order.id, order.updatedAt, boxId),
        (after) =>
          setPacked({
            order: after,
            boxes: hasSeveralBoxes(after) ? justPacked(order, after) : [],
          }),
        boxId,
      ),
    cancel: (order, reason, note) =>
      void run(
        order,
        () => cancelOrder(order.id, order.updatedAt, reason, note),
        () => notify.saved(t('toast.cancelled', { number: order.orderNumber })),
      ),
  };
}
