'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Package } from 'lucide-react';
import { formatMoney, ordersListResponseSchema, type OrderSummaryView } from '@shopnetic/contracts';
import { Button, Skeleton } from '@shopnetic/ui';
import { dateTime } from '../order-status';
import { OrderStatusBadge } from './order-status-badge';

type State =
  | { kind: 'loading' }
  | { kind: 'error'; offline: boolean }
  | { kind: 'ready'; order: OrderSummaryView | null };

const offlineNow = () => typeof navigator !== 'undefined' && !navigator.onLine;

/** Account page card: the buyer's latest order with a link to all orders, or "No orders yet". */
export function LatestOrderCard({ locale }: { locale: string }) {
  const t = useTranslations('common.accountPage');
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(async () => {
    if (offlineNow()) {
      setState({ kind: 'error', offline: true });
      return;
    }
    setState({ kind: 'loading' });
    try {
      const res = await fetch('/api/orders?limit=1', {
        headers: { accept: 'application/json' },
        cache: 'no-store',
      });
      const parsed = ordersListResponseSchema.safeParse(await res.json().catch(() => null));
      if (!res.ok || !parsed.success) {
        setState({ kind: 'error', offline: false });
        return;
      }
      setState({ kind: 'ready', order: parsed.data.data[0] ?? null });
    } catch {
      setState({ kind: 'error', offline: offlineNow() });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const ordersHref = `/${locale}/account/orders`;
  const linkClass =
    'inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-2 hover:text-foreground';

  return (
    <section
      className="rounded-lg border border-border bg-background p-5"
      data-testid="latest-order"
    >
      <h2 className="flex items-center gap-2 font-semibold">
        <Package className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
        {t('ordersTitle')}
      </h2>

      {state.kind === 'loading' ? (
        <div className="mt-3 space-y-2" role="status" aria-label={t('ordersLoading')}>
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-28" />
        </div>
      ) : state.kind === 'error' ? (
        <div role="alert" className="mt-2 space-y-2">
          <p className="text-sm text-destructive">
            {state.offline ? t('ordersOffline') : t('ordersLoadFailed')}
          </p>
          <Button variant="outline" className="min-h-11" onClick={() => void load()}>
            {t('ordersRetry')}
          </Button>
        </div>
      ) : state.order ? (
        <div className="mt-2 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`${ordersHref}/${encodeURIComponent(state.order.orderNumber)}`}
              className={`${linkClass} tabular-nums`}
            >
              {t('latestOrder', { number: state.order.orderNumber })}
            </Link>
            <OrderStatusBadge
              status={state.order.status}
              allDigital={state.order.allDigital}
              isBeingChecked={state.order.isBeingChecked}
            />
          </div>
          <p className="text-sm text-muted-foreground">
            {t('latestOrderMeta', {
              date: dateTime(state.order.placedAt, locale),
              total: formatMoney(state.order.grandTotalMinor, state.order.currency, locale),
            })}
          </p>
          <Link href={ordersHref} className={linkClass}>
            {t('viewAllOrders')}
          </Link>
        </div>
      ) : (
        <div className="mt-2">
          <p className="text-sm text-muted-foreground">{t('noOrders')}</p>
          <Link href={`/${locale}/search`} className={linkClass}>
            {t('startShopping')}
          </Link>
        </div>
      )}
    </section>
  );
}
