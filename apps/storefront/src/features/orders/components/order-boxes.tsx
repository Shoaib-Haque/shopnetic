import { useLocale, useTranslations } from 'next-intl';
import { ExternalLink, Package } from 'lucide-react';
import { Button, StatusBadge, type StatusTone } from '@shopnetic/ui';
import {
  formatMoney,
  type BuyerOrderBox,
  type OrderBox,
  type SubOrderView,
} from '@shopnetic/contracts';
import { dateTime } from '../order-status';
import { RefundLine } from './parcel-notice';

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

/** Every box of the part goes by carrier (plan/50 SH-T52): no driver and no delivery code. */
export const partByCarrier = (parcel: Pick<SubOrderView, 'boxes'>): boolean =>
  parcel.boxes.length > 0 && parcel.boxes.every((b) => b.way === 'carrier');

/** "Delivered by carrier", with tracking number, link, status and scans once the label is bought. */
export function CarrierLine({
  box,
  locale,
}: {
  box: Pick<OrderBox, 'way' | 'trackingNo' | 'trackingUrl' | 'trackingEvents'>;
  locale?: string;
}) {
  const t = useTranslations('orders.detail.carrier');
  if (box.way !== 'carrier') return null;
  return (
    <CarrierTracking
      facts={box}
      title={box.trackingNo ? t('tracking', { tracking: box.trackingNo }) : t('by')}
      {...(locale ? { locale } : {})}
    />
  );
}

/** Title, link to the carrier, last news and scans (newest first) of a box or a return. */
export function CarrierTracking({
  facts,
  title,
  locale: localeProp,
}: {
  facts: Pick<OrderBox, 'trackingNo' | 'trackingUrl' | 'trackingEvents'>;
  title: string;
  locale?: string;
}) {
  const t = useTranslations('orders.detail.carrier');
  const fallbackLocale = useLocale();
  const locale = localeProp ?? fallbackLocale;
  const events = facts.trackingEvents ?? [];
  const latest = events[0];
  return (
    <div className="space-y-1.5" data-testid="carrier-tracking">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="break-words text-caption font-medium text-foreground">{title}</p>
        {facts.trackingUrl ? (
          <a
            href={facts.trackingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-8 items-center gap-1 text-caption font-medium text-primary underline underline-offset-2 hover:opacity-80"
          >
            {t('trackOnCarrier')}
            <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
          </a>
        ) : null}
      </div>
      {facts.trackingNo || events.length > 0 ? (
        latest ? (
          <div className="space-y-1 text-caption text-muted-foreground">
            <p className="font-medium text-foreground">
              <span>{t(`status.${latest.status}`)}</span>
              {' · '}
              <span>
                {t.rich('lastNews', {
                  when: dateTime(latest.time, locale),
                  time: (chunks) => <time dateTime={latest.time}>{chunks}</time>,
                })}
              </span>
            </p>
            <ul aria-label={t('scansLabel')} className="space-y-0.5 pl-3 border-l border-border">
              {events.map((ev, index) => {
                const place = [ev.city, ev.state, ev.country].filter(Boolean).join(', ');
                return (
                  <li key={`${ev.time}-${ev.status}-${index}`} className="break-words">
                    <time dateTime={ev.time}>{dateTime(ev.time, locale)}</time>
                    {place ? ` · ${place}` : ''}
                    {ev.substatus ? ` (${ev.substatus})` : ''}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <p className="text-caption text-muted-foreground">{t('noNews')}</p>
        )
      ) : null}
    </div>
  );
}

/**
 * Every box of one seller with its items, status and own delivery code (plan/50 section 4.4).
 * Nothing when there is one box: the parcel is the box then.
 */
export function OrderBoxes({
  parcel,
  currency,
  locale,
  disabled,
  onCancel,
}: {
  parcel: SubOrderView;
  currency: string;
  locale: string;
  disabled: boolean;
  onCancel: (box: BuyerOrderBox) => void;
}) {
  const t = useTranslations('orders.detail.boxes');
  const tDetail = useTranslations('orders.detail');
  const money = (minor: number) => formatMoney(minor, currency, locale);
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
              {box.late ? <StatusBadge tone="danger">{tDetail('late')}</StatusBadge> : null}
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
            <CarrierLine box={box} locale={locale} />
            <BoxNotes box={box} money={money} locale={locale} />
            {box.deliveryCode ? <DeliveryCode code={box.deliveryCode} /> : null}
            {box.canCancel ? (
              <Button
                variant="outline"
                className="min-h-11"
                disabled={disabled}
                aria-label={t('cancelNamed', { no: box.boxNo, seller: parcel.sellerName })}
                onClick={() => onCancel(box)}
              >
                {t('cancel')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** When the box is sent, who cancelled it, and the money that goes back for it. */
function BoxNotes({
  box,
  money,
  locale,
}: {
  box: BuyerOrderBox;
  money: (minor: number) => string;
  locale: string;
}) {
  const t = useTranslations('orders.detail.boxes');
  const tDetail = useTranslations('orders.detail');
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));
  return (
    <div className="space-y-1 text-caption text-foreground empty:hidden">
      {box.status === 'waiting' && box.packBy ? (
        <p>{t(box.late ? 'late' : 'sentBy', { date: date(box.packBy) })}</p>
      ) : null}
      {box.cancelledBy ? <p>{t(`cancelledBy.${box.cancelledBy}`)}</p> : null}
      {box.cancelledBy && box.cancelReason ? (
        <p>{tDetail(`cancelReason.${box.cancelReason}`)}</p>
      ) : null}
      {box.refund ? <RefundLine refund={box.refund} money={money} /> : null}
    </div>
  );
}
