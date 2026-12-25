'use client';

import { useTranslations } from 'next-intl';
import type { SellerOrderBox, SellerOrderDetail } from '@shopnetic/contracts';
import { Button, StatusBadge, type StatusTone } from '@shopnetic/ui';
import { Package } from 'lucide-react';
import { useSellerCan } from '@/features/common/access/seller-access-provider';
import { boxesToPack, hasSeveralBoxes, isBoxRefunded } from './boxes';
import { CarrierLabelPanel } from './carrier-label';
import { LocalTime } from './local-time';
import { CodeTag, PrintLabelLink } from './status';
import { useOnline } from './use-online';
import type { OrderActions } from './use-order-actions';

const BOX_TONE: Record<SellerOrderBox['status'], StatusTone> = {
  waiting: 'warning',
  packed: 'neutral',
  picked_up: 'neutral',
  delivered: 'success',
  returning: 'warning',
  returned: 'danger',
  cancelled: 'danger',
};

/** Every box of the order with its warehouse (plan/50 section 4.4); nothing when there is one. */
export function OrderBoxes({
  order,
  actions,
  locale,
}: {
  order: SellerOrderDetail;
  actions: OrderActions;
  locale: string;
}) {
  const t = useTranslations('orders');
  const online = useOnline();
  const canShip = useSellerCan()('seller:shipments:manage');
  if (!hasSeveralBoxes(order)) return null;
  const blocked = actions.busyId !== null || !online;
  const toPack = new Set(boxesToPack(order).map((b) => b.id));

  return (
    <section className="space-y-3" aria-label={t('boxes.title')}>
      <h2 className="text-lg font-semibold">{t('boxes.title')}</h2>
      <p className="text-sm text-muted-foreground">{t('boxes.hint')}</p>
      <ul className="space-y-3">
        {order.boxes.map((box) => (
          <li
            key={box.id}
            data-testid={`box-${box.boxNo}`}
            className="space-y-3 rounded-xl border bg-card p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Package className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <h3 className="text-sm font-semibold">
                {t('boxes.name', { no: box.boxNo, count: order.boxes.length })}
              </h3>
              <StatusBadge tone={BOX_TONE[box.status]}>
                {t(`boxes.status.${box.status}`)}
              </StatusBadge>
            </div>
            {box.warehouseName ? (
              <p className="break-words text-sm text-muted-foreground">
                {t('boxes.warehouse', { name: box.warehouseName })}
              </p>
            ) : null}
            <ul className="space-y-1 text-sm">
              {box.items.map((item) => (
                <li key={item.lineId} className="break-words">
                  {t('items', { count: item.qty, title: item.title })}
                </li>
              ))}
            </ul>
            {box.parcelCode ? (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <CodeTag code={box.parcelCode} />
                {box.status === 'packed' ? (
                  <PrintLabelLink
                    id={order.id}
                    number={order.orderNumber}
                    locale={locale}
                    box={box}
                  />
                ) : null}
              </p>
            ) : null}
            <BoxNotes order={order} box={box} locale={locale} />
            {box.way === 'carrier' ? (
              <CarrierLabelPanel order={order} box={box} actions={actions} />
            ) : null}
            <div className="flex flex-wrap items-center gap-2 empty:hidden">
              {toPack.has(box.id) ? (
                <Button
                  onClick={() => actions.pack(order, box.id)}
                  disabled={blocked}
                  loading={
                    actions.busyId === box.id &&
                    actions.cancelling === null &&
                    actions.splitting === null
                  }
                  className="min-h-11"
                >
                  {t('actions.packBox', { no: box.boxNo })}
                </Button>
              ) : null}
              {box.canSplit && canShip ? (
                <Button
                  variant="outline"
                  onClick={() => actions.askSplit({ order, box })}
                  disabled={blocked}
                  aria-label={t('actions.splitNamed', { no: box.boxNo })}
                  className="min-h-11"
                >
                  {t('actions.split')}
                </Button>
              ) : null}
              {box.status === 'returning' ? (
                <Button
                  onClick={() => actions.askReceived({ order, box })}
                  disabled={blocked}
                  aria-label={t('actions.receivedBoxNamed', { no: box.boxNo })}
                  className="min-h-11"
                >
                  {t('actions.received')}
                </Button>
              ) : null}
              {box.canCancel ? (
                <Button
                  variant="outline"
                  onClick={() => actions.askCancel({ order, box })}
                  disabled={blocked}
                  aria-label={t('actions.cancelBoxNamed', { no: box.boxNo })}
                  className="min-h-11"
                >
                  {t('actions.cancelBox')}
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The day it must be packed, why it was cancelled, and that the buyer is refunded for it. */
function BoxNotes({
  order,
  box,
  locale,
}: {
  order: SellerOrderDetail;
  box: SellerOrderBox;
  locale: string;
}) {
  const t = useTranslations('orders');
  return (
    <>
      {box.status === 'waiting' && box.packBy ? (
        <p
          className={`text-sm ${box.late ? 'font-medium text-destructive' : 'text-muted-foreground'}`}
        >
          {t('shipBy')} <LocalTime iso={box.packBy} locale={locale} />
        </p>
      ) : null}
      {box.cancelledBy && box.cancelReason ? (
        <p className="text-sm text-muted-foreground">
          {t('boxes.cancelled', {
            actor: box.cancelledBy,
            reason: t(`reason.${box.cancelReason}`),
          })}
        </p>
      ) : null}
      {isBoxRefunded(order, box) ? (
        <p className="text-sm text-muted-foreground">{t('boxes.refunded')}</p>
      ) : null}
    </>
  );
}

/** One box: the order is the box. Its carrier label is shown near the top of the page. */
export function SingleBoxLabel({
  order,
  actions,
}: {
  order: SellerOrderDetail;
  actions: OrderActions;
}) {
  const [only] = order.boxes;
  if (hasSeveralBoxes(order) || only?.way !== 'carrier') return null;
  return <CarrierLabelPanel order={order} box={only} actions={actions} />;
}
