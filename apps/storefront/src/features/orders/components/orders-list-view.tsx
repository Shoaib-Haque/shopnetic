'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { formatMoney, type OrderSummaryView } from '@shopnetic/contracts';
import {
  Button,
  EmptyState,
  ResponsiveImage,
  Skeleton,
  Surface,
  buttonVariants,
  cn,
} from '@shopnetic/ui';
import { FadeIn } from '@shopnetic/ui/motion';
import { OrderStatusBadge } from './order-status-badge';
import { linePictureClass } from '@/features/redesign/aisle-palette';
import { LineDepartment } from '@/features/redesign/components/line-department';

export function OrdersListView({ locale }: { locale: string }) {
  const t = useTranslations('orders.account');
  const [orders, setOrders] = useState<OrderSummaryView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchOrders = useCallback(async (cursor?: string) => {
    const url = cursor
      ? `/api/orders?cursor=${encodeURIComponent(cursor)}&limit=10`
      : '/api/orders?limit=10';
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    if (!res.ok) {
      throw new Error('Failed to load orders');
    }
    const json = (await res.json()) as {
      data: OrderSummaryView[];
      meta: { nextCursor: string | null };
    };
    return json;
  }, []);

  useEffect(() => {
    let mounted = true;
    fetchOrders()
      .then((res) => {
        if (!mounted) return;
        setOrders(res.data);
        setNextCursor(res.meta.nextCursor);
      })
      .catch(() => {
        if (!mounted) return;
        setError(t('loadFailed'));
      })
      .finally(() => {
        if (!mounted) return;
        setLoadingInitial(false);
      });

    return () => {
      mounted = false;
    };
  }, [fetchOrders, t]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchOrders(nextCursor);
      setOrders((prev) => [...prev, ...res.data]);
      setNextCursor(res.meta.nextCursor);
    } catch {
      setError(t('loadMoreFailed'));
    } finally {
      setLoadingMore(false);
    }
  };

  const retryInitial = () => {
    setError(null);
    setLoadingInitial(true);
    fetchOrders()
      .then((res) => {
        setOrders(res.data);
        setNextCursor(res.meta.nextCursor);
      })
      .catch(() => setError(t('loadFailed')))
      .finally(() => setLoadingInitial(false));
  };

  if (loadingInitial) {
    return (
      <div className="space-y-4" aria-busy="true">
        {[1, 2, 3].map((i) => (
          <div key={i} className="space-y-4 rounded-card bg-surface p-4 shadow-1 md:p-6">
            <div className="flex items-center justify-between">
              <Skeleton variant="shimmer" className="h-5 w-40" />
              <Skeleton variant="shimmer" className="h-5 w-24" />
            </div>
            <div className="flex gap-3">
              <Skeleton variant="shimmer" className="size-16 rounded-control" />
              <Skeleton variant="shimmer" className="size-16 rounded-control" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (error && orders.length === 0) {
    return (
      <Surface role="alert" className="py-6">
        <EmptyState
          illustration="error"
          title={error}
          description={t('subtitle')}
          action={{ label: t('retry'), onClick: retryInitial }}
        />
      </Surface>
    );
  }

  if (orders.length === 0) {
    return (
      <Surface className="py-6">
        <EmptyState
          illustration="orders"
          title={t('empty.title')}
          description={t('empty.description')}
          action={{ href: `/${locale}/search`, label: t('empty.startShopping') }}
        />
      </Surface>
    );
  }

  const dateOf = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso));
  const detailsHref = (n: string) => `/${locale}/account/orders/${n}`;
  const thumbs = (order: OrderSummaryView, max: number) => (
    <div className="space-y-1">
      <LineDepartment department={order.departments?.[0]} locale={locale} />
      <div className="flex items-center gap-2">
        {order.itemThumbnails.slice(0, max).map((thumb, idx) => (
          <div
            key={idx}
            className={`${linePictureClass(order.departments?.[0])} size-14 shrink-0 overflow-hidden rounded-control bg-surface-sunken`}
          >
            <ResponsiveImage
              fileKey={thumb}
              alt={t('itemImageAlt', { orderNumber: order.orderNumber })}
              className="h-full w-full object-contain p-1"
            />
          </div>
        ))}
        {order.itemThumbnails.length > max && (
          <div className="flex size-14 shrink-0 items-center justify-center rounded-control bg-surface-sunken text-caption text-muted-foreground">
            +{order.itemThumbnails.length - max}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <FadeIn className="space-y-4">
      {/* Below lg: one card per order (plan/40 section 5.6). */}
      <ul className="space-y-4 lg:hidden">
        {orders.map((order) => (
          <li key={order.id}>
            <Surface className="space-y-4 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-body-sm font-semibold tabular-nums text-foreground">
                    {t('orderCard.orderNumber', { orderNumber: order.orderNumber })}
                  </p>
                  <p className="text-caption text-muted-foreground">
                    {t('orderCard.placedOn', { date: dateOf(order.placedAt) })}
                  </p>
                </div>
                <OrderStatusBadge
                  status={order.status}
                  allDigital={order.allDigital}
                  isBeingChecked={order.isBeingChecked}
                />
              </div>
              {thumbs(order, 4)}
              <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
                <p className="text-body-sm">
                  <span className="text-muted-foreground">{t('orderCard.total')}: </span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {formatMoney(order.grandTotalMinor, order.currency, locale)}
                  </span>
                </p>
                <Link
                  href={detailsHref(order.orderNumber)}
                  className={cn(buttonVariants({ variant: 'outline' }), 'gap-1.5')}
                >
                  {t('orderCard.viewDetails')}
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </div>
            </Surface>
          </li>
        ))}
      </ul>

      {/* lg+: a table (plan/40 section 5.6). */}
      <Surface className="hidden overflow-hidden lg:block">
        <table className="w-full text-left text-body-sm">
          <thead className="border-b border-border bg-surface-sunken text-caption text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">
                {t('table.order')}
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                {t('table.placed')}
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                {t('table.items')}
              </th>
              <th scope="col" className="px-4 py-3 text-right font-medium">
                {t('orderCard.total')}
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                {t('orderCard.status')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {orders.map((order) => (
              <tr key={order.id} className="align-middle">
                {/* The order number links to its details; no separate action column, so
                    nothing wraps at the 4xl container width. */}
                <th scope="row" className="whitespace-nowrap px-4 py-3">
                  <Link
                    href={detailsHref(order.orderNumber)}
                    aria-label={`${t('orderCard.orderNumber', { orderNumber: order.orderNumber })} — ${t('orderCard.viewDetails')}`}
                    className="inline-flex min-h-11 items-center gap-1 font-semibold tabular-nums text-foreground hover:text-primary hover:underline"
                  >
                    {order.orderNumber}
                    <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
                  </Link>
                </th>
                <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                  {dateOf(order.placedAt)}
                </td>
                <td className="px-4 py-3">{thumbs(order, 2)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-foreground">
                  {formatMoney(order.grandTotalMinor, order.currency, locale)}
                </td>
                <td className="px-4 py-3">
                  <OrderStatusBadge
                    status={order.status}
                    allDigital={order.allDigital}
                    isBeingChecked={order.isBeingChecked}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Surface>

      {error && (
        <p role="alert" className="text-center text-body-sm text-destructive">
          {error}
        </p>
      )}

      {nextCursor && (
        <div className="pt-2 text-center">
          <Button
            type="button"
            variant="outline"
            onClick={handleLoadMore}
            loading={loadingMore}
            className="px-6 font-semibold"
          >
            {loadingMore ? t('loadingMore') : t('loadMore')}
          </Button>
        </div>
      )}
    </FadeIn>
  );
}
