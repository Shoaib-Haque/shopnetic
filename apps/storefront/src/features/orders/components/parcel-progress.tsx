'use client';

import { useTranslations } from 'next-intl';
import { Check, ChevronDown } from 'lucide-react';
import {
  boxNoOf,
  deliveryAttemptReasonSchema,
  type OrderEventView,
  type SubOrderView,
} from '@shopnetic/contracts';
import { cn } from '@shopnetic/ui';
import { dateTime } from '../order-status';

const STEPS = ['placed', 'confirmed', 'packed', 'picked_up', 'delivered'] as const;
const REACHED: Partial<Record<SubOrderView['status'], number>> = {
  pending: 0,
  confirmed: 1,
  packed: 2,
  picked_up: 3,
  delivered: 4,
};

/** Steps of one parcel; nothing for cancelled parcels and those going back. */
export function ParcelSteps({
  parcel,
  placedAt,
  locale,
}: {
  parcel: SubOrderView;
  placedAt: string;
  locale: string;
}) {
  const t = useTranslations('orders.detail.steps');
  const reached = REACHED[parcel.status];
  if (reached === undefined) return null;
  const at = [
    placedAt,
    parcel.confirmedAt,
    parcel.packedAt,
    parcel.pickedUpAt,
    parcel.deliveredAt,
  ] as const;

  return (
    <ol aria-label={t('label')} className="grid gap-3 sm:grid-cols-5 sm:gap-2">
      {STEPS.map((step, i) => {
        const done = i <= reached;
        const when = at[i];
        return (
          <li
            key={step}
            aria-current={i === reached ? 'step' : undefined}
            className="flex items-start gap-2 text-caption sm:flex-col"
          >
            <span
              aria-hidden="true"
              className={cn(
                'flex size-5 shrink-0 items-center justify-center rounded-full border',
                done
                  ? 'border-success bg-success-muted text-success'
                  : 'border-border text-muted-foreground',
              )}
            >
              {done ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className="flex flex-1 justify-between gap-2 sm:block">
              <span
                className={cn(done ? 'font-semibold text-foreground' : 'text-muted-foreground')}
              >
                {t(step)}
                {done ? <span className="sr-only"> ({t('done')})</span> : null}
              </span>
              {done && when ? (
                <time dateTime={when} className="text-muted-foreground sm:block">
                  {dateTime(when, locale)}
                </time>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const SIMPLE_EVENTS = [
  'placed',
  'confirmed',
  'packed',
  'picked_up',
  'delivered',
  'returning',
  'returned',
  'cancelled',
  'box_split',
] as const;

/** Everything that happened to one parcel, oldest first. */
export function ParcelHistory({
  events,
  parcelId,
  locale,
}: {
  events: OrderEventView[];
  parcelId: string;
  locale: string;
}) {
  const t = useTranslations('orders.detail.history');

  const textOf = (event: OrderEventView): string | null => {
    if (event.type === 'attempt_failed') {
      const reason = deliveryAttemptReasonSchema.safeParse(event.payload['reason']);
      return t('attempt', { reason: t(`reason.${reason.success ? reason.data : 'other'}`) });
    }
    const simple = SIMPLE_EVENTS.find((type) => type === event.type);
    return simple ? t(simple) : null;
  };
  const rows = events.flatMap((event) => {
    const mine = event.subOrderId === parcelId || event.subOrderId === null;
    const text = mine ? textOf(event) : null;
    const boxNo = boxNoOf(event.payload);
    return text
      ? [
          {
            id: event.id,
            text: boxNo === null ? text : t('ofBox', { text, no: boxNo }),
            at: event.createdAt,
          },
        ]
      : [];
  });
  if (rows.length === 0) return null;

  return (
    <details className="group border-t border-border pt-1">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-control text-body-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronDown
          className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
          aria-hidden="true"
        />
        {t('title')}
      </summary>
      <ol className="space-y-2 pb-1 text-caption">
        {rows.map((row) => (
          <li key={row.id} className="flex justify-between gap-3">
            <span className="text-foreground">{row.text}</span>
            <time dateTime={row.at} className="shrink-0 text-muted-foreground">
              {dateTime(row.at, locale)}
            </time>
          </li>
        ))}
      </ol>
    </details>
  );
}
