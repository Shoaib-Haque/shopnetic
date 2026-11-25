'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Clock, CheckCircle2, AlertCircle } from 'lucide-react';
import { formatMoney, type OrderDetailView } from '@shopnetic/contracts';
import { Button, StatusBadge, ResponsiveImage, Skeleton } from '@shopnetic/ui';
import { FadeIn } from '@shopnetic/ui/motion';
import { Container } from '@/components/layout/container';

export function OrderDetailView({ locale, orderNumber }: { locale: string; orderNumber: string }) {
  const t = useTranslations('orders.detail');
  const [order, setOrder] = useState<OrderDetailView | null>(null);
  const [loading, setLoading] = useState(true);
  const [isNotFound, setIsNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsNotFound(false);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderNumber)}`, {
        headers: { accept: 'application/json' },
      });

      if (res.status === 404) {
        setIsNotFound(true);
        return;
      }

      if (!res.ok) {
        throw new Error('Failed to load order');
      }

      const json = (await res.json()) as { data?: OrderDetailView };
      if (json.data) {
        setOrder(json.data);
      } else {
        throw new Error('Invalid order payload');
      }
    } catch {
      setError('Failed to load order details. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [orderNumber]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (loading) {
    return (
      <main className="py-6 sm:py-10 min-h-[calc(100vh-140px)]">
        <Container className="max-w-4xl space-y-6">
          <Skeleton variant="shimmer" className="h-6 w-32" />
          <div className="border-b border-border pb-4 space-y-2">
            <Skeleton variant="shimmer" className="h-8 w-64" />
            <Skeleton variant="shimmer" className="h-4 w-40" />
          </div>
          <Skeleton variant="shimmer" className="h-28 w-full rounded-card" />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2 space-y-4">
              <Skeleton variant="shimmer" className="h-48 w-full rounded-card" />
            </div>
            <div className="space-y-4">
              <Skeleton variant="shimmer" className="h-32 w-full rounded-card" />
              <Skeleton variant="shimmer" className="h-40 w-full rounded-card" />
            </div>
          </div>
        </Container>
      </main>
    );
  }

  if (isNotFound) {
    return (
      <main className="py-12 min-h-[calc(100vh-140px)]">
        <Container className="max-w-md text-center space-y-4">
          <AlertCircle className="h-12 w-12 text-muted-foreground mx-auto" />
          <h1 className="text-h2 text-foreground">{t('notFound')}</h1>
          <p className="text-body-sm text-muted-foreground">{t('notFoundDesc')}</p>
          <div className="pt-2">
            <Link
              href={`/${locale}/account/orders`}
              className="inline-flex h-11 min-h-[44px] items-center justify-center rounded-control border border-border bg-background px-6 text-body-sm font-semibold text-foreground hover:bg-muted transition-colors shadow-1"
            >
              {t('backToOrders')}
            </Link>
          </div>
        </Container>
      </main>
    );
  }

  if (error || !order) {
    return (
      <main className="py-12 min-h-[calc(100vh-140px)]">
        <Container className="max-w-md text-center space-y-4">
          <AlertCircle className="h-12 w-12 text-destructive mx-auto" />
          <h1 className="text-h3 text-foreground">{error ?? 'Something went wrong'}</h1>
          <Button onClick={() => void loadData()} variant="outline">
            Try again
          </Button>
        </Container>
      </main>
    );
  }

  const placedDate = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(new Date(order.placedAt));

  return (
    <main className="py-6 sm:py-10 min-h-[calc(100vh-140px)]">
      <Container className="max-w-4xl space-y-6">
        <FadeIn className="space-y-6">
          {/* Back Link */}
          <div>
            <Link
              href={`/${locale}/account/orders`}
              className="inline-flex items-center gap-1.5 text-body-sm font-medium text-muted-foreground hover:text-foreground transition-colors min-h-[44px]"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>{t('backToOrders')}</span>
            </Link>
          </div>

          {/* Title Header */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-border pb-4 gap-2">
            <div className="space-y-0.5">
              <h1 className="text-h1 tabular-nums text-foreground">
                {t('orderNumber', { orderNumber: order.orderNumber })}
              </h1>
              <p className="text-caption text-muted-foreground">
                {t('placedOn', { date: placedDate })}
              </p>
            </div>

            <StatusBadge tone="success">Placed</StatusBadge>
          </div>

          {/* Status Tracker */}
          <div className="rounded-card bg-surface p-5 shadow-1 space-y-4">
            <h2 className="text-body-sm font-bold text-foreground flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" />
              <span>{t('timeline.heading')}</span>
            </h2>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-caption pt-1">
              <div className="flex items-center gap-2 text-foreground font-semibold">
                <CheckCircle2 className="h-4 w-4 text-success shrink-0" />
                <span>{t('timeline.placed')}</span>
              </div>
              <div className="flex items-center gap-2 text-muted-foreground">
                <div className="size-4.5 rounded-full border border-border flex items-center justify-center shrink-0">
                  <span className="text-caption font-bold leading-none">2</span>
                </div>
                <span>{t('timeline.confirmed')}</span>
              </div>
              <div className="flex items-center gap-2 text-muted-foreground">
                <div className="size-4.5 rounded-full border border-border flex items-center justify-center shrink-0">
                  <span className="text-caption font-bold leading-none">3</span>
                </div>
                <span>{t('timeline.shipped')}</span>
              </div>
              <div className="flex items-center gap-2 text-muted-foreground">
                <div className="size-4.5 rounded-full border border-border flex items-center justify-center shrink-0">
                  <span className="text-caption font-bold leading-none">4</span>
                </div>
                <span>{t('timeline.delivered')}</span>
              </div>
            </div>
          </div>

          {/* Details Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Left 2 Cols: Sub-orders / Lines */}
            <div className="md:col-span-2 space-y-4">
              <h2 className="text-h3 text-foreground">{t('itemsOrdered')}</h2>

              {order.subOrders.map((sub, idx) => (
                <div key={sub.id} className="rounded-card bg-surface p-5 space-y-4 shadow-1">
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <span className="text-caption font-semibold text-foreground">
                      {t('soldBy', { sellerName: sub.sellerName })}
                    </span>
                    {order.subOrders.length > 1 && (
                      <span className="text-caption text-muted-foreground font-medium">
                        {t('shipmentCount', {
                          current: idx + 1,
                          total: order.subOrders.length,
                        })}
                      </span>
                    )}
                  </div>

                  {sub.deliveryCode ? (
                    <div className="rounded-control bg-muted p-4 space-y-1">
                      <p className="text-caption font-semibold text-foreground">
                        {t('deliveryCode.title')}
                      </p>
                      <p className="text-h2 font-bold tabular-nums tracking-widest text-foreground">
                        {sub.deliveryCode}
                      </p>
                      <p className="text-caption text-muted-foreground">{t('deliveryCode.body')}</p>
                    </div>
                  ) : null}

                  <div className="divide-y divide-border/60">
                    {sub.lines.map((line) => (
                      <div key={line.id} className="py-3 first:pt-0 last:pb-0 flex gap-4">
                        <div className="h-16 w-16 rounded-control bg-muted shrink-0 overflow-hidden border border-border/40">
                          <ResponsiveImage
                            fileKey={line.mediaKey}
                            alt={line.title}
                            className="h-full w-full object-contain"
                          />
                        </div>

                        <div className="flex-1 min-w-0 space-y-1">
                          <p className="text-body-sm font-semibold text-foreground line-clamp-2">
                            {line.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-3 text-caption text-muted-foreground">
                            <span>
                              {t('unitPrice', {
                                price: formatMoney(line.unitPriceMinor, order.currency, locale),
                              })}
                            </span>
                            <span>•</span>
                            <span>{t('qty', { qty: line.qty })}</span>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <span className="text-body-sm font-bold text-foreground">
                            {formatMoney(line.lineTotalMinor, order.currency, locale)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Right Col: Address & Payment Summary */}
            <div className="space-y-4">
              {/* Shipping Address */}
              <div className="rounded-card bg-surface p-5 shadow-1 space-y-2">
                <h3 className="text-body-sm font-bold text-foreground border-b border-border pb-2">
                  {t('shippingTo')}
                </h3>
                <div className="text-caption text-muted-foreground space-y-0.5 pt-1">
                  <p className="font-semibold text-foreground">{order.shippingAddress.fullName}</p>
                  <p>{order.shippingAddress.line1}</p>
                  {order.shippingAddress.line2 && <p>{order.shippingAddress.line2}</p>}
                  <p>
                    {order.shippingAddress.city}, {order.shippingAddress.state}{' '}
                    {order.shippingAddress.postalCode}
                  </p>
                  {order.shippingAddress.phone && <p>{order.shippingAddress.phone}</p>}
                </div>
              </div>

              {/* Payment Summary */}
              <div className="rounded-card bg-surface p-5 shadow-1 space-y-3">
                <h3 className="text-body-sm font-bold text-foreground border-b border-border pb-2">
                  {t('paymentSummary')}
                </h3>

                <div className="space-y-2 text-caption">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('subtotal')}</span>
                    <span className="font-medium text-foreground">
                      {formatMoney(order.itemsSubtotalMinor, order.currency, locale)}
                    </span>
                  </div>

                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('shipping')}</span>
                    <span className="font-medium text-foreground">
                      {order.shippingTotalMinor === 0
                        ? t('free')
                        : formatMoney(order.shippingTotalMinor, order.currency, locale)}
                    </span>
                  </div>

                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('tax')}</span>
                    <span className="font-medium text-foreground">
                      {formatMoney(order.taxTotalMinor, order.currency, locale)}
                    </span>
                  </div>

                  <div className="border-t border-border pt-2 flex justify-between text-body-sm font-bold">
                    <span className="text-foreground">{t('total')}</span>
                    <span className="text-primary text-body font-extrabold">
                      {formatMoney(order.grandTotalMinor, order.currency, locale)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </FadeIn>
      </Container>
    </main>
  );
}
