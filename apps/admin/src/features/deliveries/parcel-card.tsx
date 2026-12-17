'use client';

import { useTranslations } from 'next-intl';
import {
  DELIVERY_MAX_ATTEMPTS,
  formatMoney,
  type DeliveryParcel,
  type DeliveryPlace,
} from '@shopnetic/contracts';
import { Button, StatusBadge } from '@shopnetic/ui';
import { MapPin, Phone, Store } from 'lucide-react';
import { LocalTime } from './local-time';
import { useParcelName } from './parcel-name';

export function ParcelCard({
  parcel,
  locale,
  busy,
  disabled,
  onTake,
  onPickUp,
  onRelease,
  onDeliver,
  onFailed,
}: {
  parcel: DeliveryParcel;
  locale: string;
  busy: boolean;
  disabled: boolean;
  onTake: () => void;
  onPickUp: () => void;
  onRelease: () => void;
  onDeliver: () => void;
  onFailed: () => void;
}) {
  const t = useTranslations('deliveries');
  const name = useParcelName()(parcel);
  const { receiver } = parcel;
  const waiting = parcel.status === 'packed';
  const onTheWay = parcel.mine && parcel.status === 'picked_up';
  const goingBack = parcel.status === 'returning';
  const checking = parcel.payment === 'checking';

  return (
    <li className="space-y-3 rounded-xl border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-semibold">{parcel.orderNumber}</span>
        {parcel.boxCount > 1 ? (
          <StatusBadge tone="neutral">
            {t('badge.box', { no: parcel.boxNo, count: parcel.boxCount })}
          </StatusBadge>
        ) : null}
        {parcel.replacementOfReturnNumber ? (
          <StatusBadge tone="neutral">{t('badge.replacement')}</StatusBadge>
        ) : null}
        {parcel.mine ? (
          <StatusBadge tone={waiting ? 'neutral' : goingBack ? 'warning' : 'success'}>
            {t(waiting ? 'badge.toPickUp' : `badge.${parcel.status}`)}
          </StatusBadge>
        ) : null}
        {checking ? <StatusBadge tone="warning">{t('badge.checking')}</StatusBadge> : null}
        {parcel.payment === 'declined' ? (
          <StatusBadge tone="danger">{t('badge.declined')}</StatusBadge>
        ) : null}
        {parcel.paymentMethodType === 'cod' &&
        !parcel.replacementOfReturnNumber &&
        parcel.walletPaidAll !== true ? (
          <StatusBadge tone="warning">{t('badge.cod')}</StatusBadge>
        ) : null}
        {parcel.parcelCode ? (
          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-sm font-semibold">
            {parcel.parcelCode}
          </span>
        ) : null}
      </div>

      <div className="flex gap-2 text-sm">
        <Store className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0">
          <p className="break-words font-medium">{parcel.shopName}</p>
          {waiting || goingBack
            ? parcel.pickupPlaces.map((place, i) => (
                <p key={i} className="break-words text-muted-foreground">
                  {addressLine(place)}
                </p>
              ))
            : null}
          <p className="text-xs text-muted-foreground">
            {t('items', { count: parcel.itemCount })}
            {waiting && parcel.packedAt ? (
              <>
                {' · '}
                {t('waitingSince')} <LocalTime iso={parcel.packedAt} locale={locale} />
              </>
            ) : null}
          </p>
        </div>
      </div>

      {goingBack ? (
        <p className="rounded-lg border border-warning bg-muted p-3 text-sm">{t('bringBack')}</p>
      ) : null}
      {onTheWay && parcel.attempts > 0 ? (
        <p className="text-sm font-medium">
          {t('attempt', { no: parcel.attempts + 1, max: DELIVERY_MAX_ATTEMPTS })}
          {parcel.nextAttemptAt ? (
            <span className="font-normal text-muted-foreground">
              {' · '}
              {t('nextAttempt')} <LocalTime iso={parcel.nextAttemptAt} locale={locale} />
            </span>
          ) : null}
        </p>
      ) : null}

      {onTheWay && parcel.cashMinor !== null ? (
        <p className="rounded-lg border border-warning bg-muted p-3 text-sm font-semibold">
          {t('cashDue', { amount: formatMoney(parcel.cashMinor, 'USD', locale) })}
        </p>
      ) : null}
      {goingBack ? null : (
        <div className="flex gap-2 text-sm">
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          {receiver ? (
            <div className="min-w-0">
              <p className="break-words font-medium">{receiver.name}</p>
              <p className="break-words text-muted-foreground">{addressLine(receiver)}</p>
            </div>
          ) : (
            <p className="break-words">{t('to', { city: parcel.toCity, state: parcel.toState })}</p>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2 empty:hidden">
        {!parcel.mine ? (
          <Button
            onClick={onTake}
            loading={busy}
            disabled={disabled}
            aria-label={t('actions.takeNamed', { number: name })}
            className="min-h-12 flex-1"
          >
            {t('actions.take')}
          </Button>
        ) : null}
        {parcel.mine && waiting ? (
          <>
            <Button
              onClick={onPickUp}
              disabled={disabled}
              aria-label={t('actions.pickUpNamed', { number: name })}
              className="min-h-12 flex-1"
            >
              {t(checking ? 'actions.seePayment' : 'actions.pickUp')}
            </Button>
            <Button
              variant="outline"
              onClick={onRelease}
              loading={busy}
              disabled={disabled || checking}
              aria-label={t('actions.releaseNamed', { number: name })}
              className="min-h-12"
            >
              {t('actions.release')}
            </Button>
          </>
        ) : null}
        {onTheWay ? (
          <>
            <Button
              onClick={onDeliver}
              disabled={disabled}
              aria-label={t('actions.deliverNamed', { number: name })}
              className="min-h-12 flex-1"
            >
              {t('actions.deliver')}
            </Button>
            <Button
              variant="outline"
              onClick={onFailed}
              disabled={disabled}
              aria-label={t('actions.failedNamed', { number: name })}
              className="min-h-12 flex-1"
            >
              {t('actions.failed')}
            </Button>
          </>
        ) : null}
        {receiver?.phone && !waiting ? (
          <a
            href={`tel:${receiver.phone}`}
            className="inline-flex min-h-12 items-center gap-2 rounded-md border border-input px-4 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Phone className="size-4" aria-hidden />
            {t('actions.call', { phone: receiver.phone })}
          </a>
        ) : null}
      </div>
    </li>
  );
}

function addressLine(place: DeliveryPlace): string {
  const region = [place.state, place.postalCode].filter(Boolean).join(' ');
  return [place.line1, place.line2, place.city, region].filter(Boolean).join(', ');
}
