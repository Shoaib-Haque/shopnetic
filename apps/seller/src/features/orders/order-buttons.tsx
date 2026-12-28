'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { SellerOrderSummary } from '@shopnetic/contracts';
import { Button, buttonVariants, cn } from '@shopnetic/ui';
import { useSellerCan } from '@/features/common/access/seller-access-provider';
import type { OrderActions } from './use-order-actions';
import { boxesComingBack, boxesNeedingLabel, boxesToPack, hasSeveralBoxes } from './boxes';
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
  const locale = useLocale();
  const online = useOnline();
  // plan/53 SD-T46: labels and split boxes need their own tick.
  const canShip = useSellerCan()('seller:shipments:manage');
  const { status } = order;
  const blocked = actions.busyId !== null || !online;
  const busy = actions.busyId === order.id && actions.cancelling === null;
  const several = hasSeveralBoxes(order);
  const toPack = boxesToPack(order);
  const [onlyBox] = toPack;
  const comingBack = boxesComingBack(order);
  // plan/50 SH-T37: a carrier box is packed by its label, never by "pack all".
  const needLabel = boxesNeedingLabel(order);
  const canReceive = several ? comingBack.length > 0 && !boxesBelow : status === 'returning';
  const canPack = several
    ? toPack.length > (boxesBelow ? 1 : 0) && (needLabel.length === 0 || toPack.length === 1)
    : status === 'confirmed' && !order.boxes.some((b) => b.way === 'carrier');
  // On the list the label is got on the order page, where its form is.
  const labelLink = canShip && !boxesBelow && needLabel.length > 0;
  const canCancel = status === 'pending' || status === 'confirmed' || status === 'packed';
  // With several boxes each one has its own button below.
  const splitBox =
    canShip && boxesBelow && !several ? order.boxes.find((b) => b.canSplit) : undefined;
  if (!canReceive && !canPack && !canCancel && !labelLink) return null;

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
      {status === 'pending' && !order.paymentCheck ? (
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
          onClick={() => actions.pack(order, needLabel.length > 0 ? onlyBox?.id : undefined)}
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
      {labelLink ? (
        <Link
          href={`/${locale}/orders/${order.id}`}
          className={cn(buttonVariants({ variant: canPack ? 'outline' : 'primary' }), 'min-h-11')}
        >
          {needLabel.length > 1 ? t('labels.getAll') : t('labels.get')}
        </Link>
      ) : null}
      {boxesBelow && several && needLabel.length > 0 && toPack.length > 0 ? (
        <p className="w-full text-xs text-muted-foreground">{t('labels.packAllNote')}</p>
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
