'use client';

import { useTranslations } from 'next-intl';
import type { SellerOrderSummary } from '@shopnetic/contracts';
import { Button } from '@shopnetic/ui';
import type { OrderActions } from './use-order-actions';
import { boxesComingBack, boxesToPack, hasSeveralBoxes } from './boxes';
import { useOnline } from './use-online';

/** The possible next steps of one order (plan/42 section 2); after pickup only what waits or comes back. */
export function OrderButtons({
  order,
  actions,
  boxesBelow = false,
}: {
  order: SellerOrderSummary;
  actions: OrderActions;
  /** The page lists the boxes with their own buttons: here only "pack all". */
  boxesBelow?: boolean;
}) {
  const t = useTranslations('orders');
  const online = useOnline();
  const { status } = order;
  const blocked = actions.busyId !== null || !online;
  const busy = actions.busyId === order.id && actions.cancelling === null;
  const several = hasSeveralBoxes(order);
  const toPack = boxesToPack(order);
  const [onlyBox] = toPack;
  const comingBack = boxesComingBack(order);
  const canReceive = several ? comingBack.length > 0 && !boxesBelow : status === 'returning';
  const canPack = several ? toPack.length > (boxesBelow ? 1 : 0) : status === 'confirmed';
  const canCancel = status === 'pending' || status === 'confirmed' || status === 'packed';
  // With several boxes each one has its own button below.
  const splitBox = boxesBelow && !several ? order.boxes.find((b) => b.canSplit) : undefined;
  if (!canReceive && !canPack && !canCancel) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canReceive ? (
        <Button
          onClick={() =>
            actions.askReceived({
              order,
              box: several && comingBack.length === 1 ? (comingBack[0] ?? null) : null,
            })
          }
          disabled={blocked}
          aria-label={t('actions.receivedNamed', { number: order.orderNumber })}
          className="min-h-11"
        >
          {t('actions.received')}
        </Button>
      ) : null}
      {status === 'pending' ? (
        <Button
          onClick={() => actions.confirm(order)}
          disabled={blocked}
          loading={busy}
          className="min-h-11"
        >
          {t('actions.confirm')}
        </Button>
      ) : null}
      {canPack ? (
        <Button
          onClick={() => actions.pack(order)}
          disabled={blocked}
          loading={busy}
          className="min-h-11"
        >
          {several && onlyBox
            ? toPack.length > 1
              ? t('actions.packAll')
              : t('actions.packBox', { no: onlyBox.boxNo })
            : t('actions.pack')}
        </Button>
      ) : null}
      {splitBox ? (
        <Button
          variant="outline"
          onClick={() => actions.askSplit({ order, box: splitBox })}
          disabled={blocked}
          className="min-h-11"
        >
          {t('actions.split')}
        </Button>
      ) : null}
      {canCancel ? (
        <Button
          variant="outline"
          onClick={() => actions.askCancel({ order, box: null })}
          disabled={blocked}
          className="min-h-11"
          aria-label={t('actions.cancelNamed', { number: order.orderNumber })}
        >
          {t('actions.cancel')}
        </Button>
      ) : null}
    </div>
  );
}
