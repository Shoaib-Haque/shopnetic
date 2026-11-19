'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ArrowRight, ShoppingBag, AlertCircle } from 'lucide-react';
import { formatMoney, type OrderSummaryView } from '@shopnetic/contracts';
import { Button, StatusBadge, ResponsiveImage, Skeleton } from '@shopnetic/ui';
import { FadeIn } from '@shopnetic/ui/motion';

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
        setError('Failed to load your orders. Please try again.');
      })
      .finally(() => {
        if (!mounted) return;
        setLoadingInitial(false);
      });

    return () => {
      mounted = false;
    };
  }, [fetchOrders]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchOrders(nextCursor);
      setOrders((prev) => [...prev, ...res.data]);
      setNextCursor(res.meta.nextCursor);
    } catch {
      setError('Failed to load more orders');
    } finally {
      setLoadingMore(false);
    }
  };

  if (loadingInitial) {
    return (
      <div className="space-y-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="rounded-lg border border-border bg-card p-5 space-y-4">
            <div className="flex justify-between items-center">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-5 w-24" />
            </div>
            <div className="flex gap-3">
              <Skeleton className="h-16 w-16 rounded-md" />
              <Skeleton className="h-16 w-16 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (error && orders.length === 0) {
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-8 text-center space-y-4">
        <div className="h-12 w-12 rounded-full bg-destructive/10 text-destructive flex items-center justify-center mx-auto">
          <AlertCircle className="h-6 w-6" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-semibold text-foreground">{error}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setError(null);
            setLoadingInitial(true);
            fetchOrders()
              .then((res) => {
                setOrders(res.data);
                setNextCursor(res.meta.nextCursor);
              })
              .catch(() => setError('Failed to load your orders. Please try again.'))
              .finally(() => setLoadingInitial(false));
          }}
        >
          Try again
        </Button>
      </div>
    );
  }

  if (orders.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border p-12 text-center space-y-4 bg-card/40">
        <div className="h-14 w-14 rounded-full bg-primary/10 text-primary flex items-center justify-center mx-auto">
          <ShoppingBag className="h-7 w-7" />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-foreground">{t('empty.title')}</h2>
          <p className="text-sm text-muted-foreground max-w-sm mx-auto">{t('empty.description')}</p>
        </div>
        <div className="pt-2">
          <Link
            href={`/${locale}/search`}
            className="inline-flex h-10 min-h-[44px] items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors shadow-xs"
          >
            {t('empty.startShopping')}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <FadeIn className="space-y-4">
      {orders.map((order) => {
        const placedDate = new Intl.DateTimeFormat(locale, {
          dateStyle: 'medium',
          timeZone: 'UTC',
        }).format(new Date(order.placedAt));

        return (
          <div
            key={order.id}
            className="rounded-lg border border-border bg-card p-5 shadow-xs hover:border-primary/40 transition-colors space-y-4"
          >
            {/* Header: Number, Date, Total, Status */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-border/80 pb-3 gap-2 text-xs">
              <div className="space-y-0.5">
                <span className="font-bold text-foreground text-sm">
                  {t('orderCard.orderNumber', { orderNumber: order.orderNumber })}
                </span>
                <p className="text-muted-foreground">
                  {t('orderCard.placedOn', { date: placedDate })}
                </p>
              </div>

              <div className="flex items-center gap-4">
                <div className="text-left sm:text-right">
                  <span className="text-muted-foreground">{t('orderCard.total')}:</span>{' '}
                  <span className="font-bold text-foreground">
                    {formatMoney(order.grandTotalMinor, order.currency, locale)}
                  </span>
                </div>
                <StatusBadge tone="success">Placed</StatusBadge>
              </div>
            </div>

            {/* Thumbnails + Items summary */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-2.5 overflow-x-auto py-1">
                {order.itemThumbnails.slice(0, 4).map((thumb, idx) => (
                  <div
                    key={idx}
                    className="h-16 w-16 shrink-0 overflow-hidden rounded-md border border-border bg-muted/30"
                  >
                    <ResponsiveImage
                      fileKey={thumb}
                      alt="Order item"
                      className="h-full w-full object-contain"
                    />
                  </div>
                ))}
                {order.itemThumbnails.length > 4 && (
                  <div className="h-16 w-16 shrink-0 rounded-md border border-border bg-muted/60 flex items-center justify-center text-xs font-semibold text-muted-foreground">
                    +{order.itemThumbnails.length - 4}
                  </div>
                )}
              </div>

              <div>
                <Link
                  href={`/${locale}/account/orders/${order.orderNumber}`}
                  className="inline-flex h-9 min-h-[44px] items-center gap-1.5 rounded-full border border-border bg-background px-4 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
                >
                  <span>{t('orderCard.viewDetails')}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          </div>
        );
      })}

      {nextCursor && (
        <div className="text-center pt-4">
          <Button
            type="button"
            variant="outline"
            onClick={handleLoadMore}
            loading={loadingMore}
            className="h-10 px-6 font-semibold"
          >
            {loadingMore ? t('loadingMore') : t('loadMore')}
          </Button>
        </div>
      )}
    </FadeIn>
  );
}
