import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type {
  LabelBoxSize,
  ReturnCondition,
  SellerCancelReason,
  SellerOrderBox,
  SellerOrderDetail,
  SellerOrderSplitRequest,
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
  requestBoxLabel,
  splitOrderBox,
  voidBoxLabel,
} from './api';
import { hasSeveralBoxes, justPacked } from './boxes';
import { isStale, orderErrorKey } from './error-copy';

export interface PackedOrder {
  order: SellerOrderSummary;
  /** Which boxes, when the order has several. */
  boxes: SellerOrderBox[];
}

/** What a dialog asks about: the order, or one of its boxes. */
export interface OrderTarget {
  order: SellerOrderSummary;
  box: SellerOrderBox | null;
}

export interface SplitTarget {
  order: SellerOrderSummary;
  box: SellerOrderBox;
}

/** What a button of an order or a box shows as busy. */
const busyKeyOf = ({ order, box }: OrderTarget): string => box?.id ?? order.id;

export interface OrderActions {
  /** The order, or the one box, that is being saved. */
  busyId: string | null;
  cancelling: OrderTarget | null;
  askCancel: (target: OrderTarget | null) => void;
  /** Just packed: the codes are shown. */
  packed: PackedOrder | null;
  closePacked: () => void;
  /** Came back; asked whether it is still good. */
  receiving: OrderTarget | null;
  askReceived: (target: OrderTarget | null) => void;
  receive: (target: OrderTarget, condition: ReturnCondition) => void;
  /** Asked which items of the box are sent later. */
  splitting: SplitTarget | null;
  askSplit: (target: SplitTarget | null) => void;
  split: (target: SplitTarget, items: SellerOrderSplitRequest['items']) => void;
  /** "Get label" of a carrier box (plan/50 SH-T37); the dialog shows its own error. */
  labelling: SplitTarget | null;
  askLabel: (target: SplitTarget | null) => void;
  /** Message key under `orders.errors` of the last failed "Get label"; null while none. */
  labelError: string | null;
  getLabel: (target: SplitTarget, size: LabelBoxSize) => void;
  /** "Void label" asks first (SH-T49). */
  voiding: SplitTarget | null;
  askVoid: (target: SplitTarget | null) => void;
  voidLabel: (target: SplitTarget) => void;
  confirm: (order: SellerOrderSummary) => void;
  /** One box, or everything that is still to be packed. */
  pack: (order: SellerOrderSummary, boxId?: string) => void;
  cancel: (target: OrderTarget, reason: SellerCancelReason, note: string) => void;
}

/** Confirm, pack and cancel, shared by the list and the detail page. One action at a time. */
export function useOrderActions(
  onChanged: (before: SellerOrderSummary, after: SellerOrderDetail) => void,
  onGone: (order: SellerOrderSummary) => void,
): OrderActions {
  const t = useTranslations('orders');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<OrderTarget | null>(null);
  const [packed, setPacked] = useState<PackedOrder | null>(null);
  const [receiving, setReceiving] = useState<OrderTarget | null>(null);
  const [splitting, setSplitting] = useState<SplitTarget | null>(null);
  const [labelling, setLabelling] = useState<SplitTarget | null>(null);
  const [labelError, setLabelError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<SplitTarget | null>(null);
  // State is too late for a second click in the same frame.
  const running = useRef(false);

  function closeDialogs(): void {
    setCancelling(null);
    setReceiving(null);
    setSplitting(null);
    setLabelling(null);
    setLabelError(null);
    setVoiding(null);
  }

  async function run(
    order: SellerOrderSummary,
    call: () => Promise<SellerOrderDetail>,
    done: (after: SellerOrderDetail) => void,
    busyKey: string = order.id,
    /** Show the error in the open dialog instead of a toast; the dialog keeps what was typed. */
    showError?: (key: string) => void,
  ): Promise<void> {
    if (running.current) return;
    running.current = true;
    setBusyId(busyKey);
    try {
      const after = await call();
      closeDialogs();
      onChanged(order, after);
      done(after);
    } catch (err: unknown) {
      const key = orderErrorKey(err);
      if (showError && !isStale(err)) showError(key);
      else notify.error(t(`errors.${key}`), 5000);
      if (isStale(err)) {
        closeDialogs();
        try {
          onChanged(order, await fetchOrder(order.id));
        } catch {
          // The message above already says to try again.
        }
      } else if (err instanceof OrdersApiError && err.code === 'ORDER_NOT_FOUND') {
        closeDialogs();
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
    receive: (target, condition) => {
      const { order, box } = target;
      void run(
        order,
        () => receiveOrderBack(order.id, order.updatedAt, condition, box?.id),
        () =>
          notify.saved(
            box
              ? t('toast.receivedBox', { no: box.boxNo, number: order.orderNumber })
              : t('toast.received', { number: order.orderNumber }),
          ),
        busyKeyOf(target),
      );
    },
    splitting,
    askSplit: setSplitting,
    split: (target, items) => {
      const { order, box } = target;
      void run(
        order,
        () => splitOrderBox(order.id, order.updatedAt, box.id, items),
        () => notify.saved(t('toast.split')),
        busyKeyOf(target),
      );
    },
    labelling,
    askLabel: (target) => {
      setLabelError(null);
      setLabelling(target);
    },
    labelError,
    getLabel: (target, size) => {
      const { order, box } = target;
      setLabelError(null);
      void run(
        order,
        () => requestBoxLabel(order.id, order.updatedAt, box.id, size),
        (after) => {
          const label = after.boxes.find((b) => b.id === box.id)?.label;
          if (label?.status === 'bought') {
            notify.saved(t('labels.toast.bought', { number: order.orderNumber }));
          }
        },
        box.id,
        setLabelError,
      );
    },
    voiding,
    askVoid: setVoiding,
    voidLabel: (target) => {
      const { order, box } = target;
      void run(
        order,
        () => voidBoxLabel(order.id, order.updatedAt, box.id),
        () => notify.saved(t('labels.toast.voided', { number: order.orderNumber })),
        box.id,
      );
    },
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
    cancel: (target, reason, note) => {
      const { order, box } = target;
      void run(
        order,
        () => cancelOrder(order.id, order.updatedAt, reason, note, box?.id),
        () =>
          notify.saved(
            box
              ? t('toast.cancelledBox', { no: box.boxNo, number: order.orderNumber })
              : t('toast.cancelled', { number: order.orderNumber }),
          ),
        busyKeyOf(target),
      );
    },
  };
}
