import { useTranslations } from 'next-intl';
import { Package } from 'lucide-react';
import { StatusBadge, type StatusTone } from '@shopnetic/ui';
import type { BuyerOrderBox, SubOrderView } from '@shopnetic/contracts';
import { dateTime } from '../order-status';

const BOX_TONE: Record<BuyerOrderBox['status'], StatusTone> = {
  waiting: 'neutral',
  packed: 'neutral',
  picked_up: 'warning',
  delivered: 'success',
  returning: 'danger',
  returned: 'danger',
  cancelled: 'danger',
};

/** What the buyer tells our staff at the door. */
export function DeliveryCode({ code }: { code: string }) {
  const t = useTranslations('orders.detail.deliveryCode');
  return (
    <div className="space-y-1 rounded-control bg-muted p-4">
      <p className="text-caption font-semibold text-foreground">{t('title')}</p>
      <p className="text-h2 font-bold tabular-nums tracking-widest text-foreground">{code}</p>
      <p className="text-caption text-muted-foreground">{t('body')}</p>
    </div>
  );
}

/**
 * Every box of one seller with its items, status and own delivery code (plan/50 section 4.4).
 * Nothing when there is one box: the parcel is the box then.
 */
export function OrderBoxes({ parcel, locale }: { parcel: SubOrderView; locale: string }) {
  const t = useTranslations('orders.detail.boxes');
  if (parcel.boxes.length < 2) return null;
  return (
    <section aria-label={t('title')} className="space-y-3">
      <h4 className="text-body-sm font-semibold text-foreground">
        {t('heading', { count: parcel.boxes.length })}
      </h4>
      <ul className="space-y-3">
        {parcel.boxes.map((box) => (
          <li
            key={box.id}
            data-testid={`box-${box.boxNo}`}
            className="space-y-2 rounded-control border border-border p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Package className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="text-caption font-semibold text-foreground">
                {t('name', { no: box.boxNo, count: parcel.boxes.length })}
              </span>
              <StatusBadge tone={BOX_TONE[box.status]}>{t(`status.${box.status}`)}</StatusBadge>
              {box.deliveredAt ? (
                <time dateTime={box.deliveredAt} className="text-caption text-muted-foreground">
                  {dateTime(box.deliveredAt, locale)}
                </time>
              ) : null}
            </div>
            <ul className="space-y-0.5 text-caption text-muted-foreground">
              {box.items.map((item) => (
                <li key={item.lineId} className="break-words">
                  {t('item', { qty: item.qty, title: item.title })}
                </li>
              ))}
            </ul>
            {box.deliveryCode ? <DeliveryCode code={box.deliveryCode} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
