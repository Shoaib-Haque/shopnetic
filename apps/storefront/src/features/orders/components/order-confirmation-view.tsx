'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { AlertCircle } from 'lucide-react';
import { formatMoney, type OrderDetailView } from '@shopnetic/contracts';
import { Button, ResponsiveImage, Skeleton } from '@shopnetic/ui';
import { SuccessCheckBurst, FadeIn } from '@shopnetic/ui/motion';
import { Container } from '@/components/layout/container';

export function OrderConfirmationView({
  locale,
  orderNumber,
}: {
  locale: string;
  orderNumber: string;
}) {
  const t = useTranslations('orders.confirmation');
  const [order, setOrder] = useState<OrderDetailView | null>(null);
  const [buyerEmail, setBuyerEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isNotFound, setIsNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsNotFound(false);
    try {
      const [orderRes, sessionRes] = await Promise.all([
        fetch(`/api/orders/${encodeURIComponent(orderNumber)}`, {
          headers: { accept: 'application/json' },
        }),
        fetch('/api/auth/session', {
          headers: { accept: 'application/json' },
        }).catch(() => null),
      ]);

      if (orderRes.status === 404) {
        setIsNotFound(true);
        return;
      }

      if (!orderRes.ok) {
        throw new Error('Failed to load order');
      }

      const orderJson = (await orderRes.json()) as { data?: OrderDetailView };
      if (orderJson.data) {
        setOrder(orderJson.data);
      } else {
        throw new Error('Invalid order payload');
      }

      if (sessionRes && sessionRes.ok) {
        const sessionJson = (await sessionRes.json().catch(() => null)) as {
          data?: { user?: { email?: string } };
        } | null;
        if (sessionJson?.data?.user?.email) {
          setBuyerEmail(sessionJson.data.user.email);
        }
      }
    } catch {
      setError('Failed to load order confirmation. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [orderNumber]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (isNotFound) {
      document.title = 'Order not found | Shopnetic';
    } else if (order) {
      document.title = `Order ${order.orderNumber} Confirmed | Shopnetic`;
    }
  }, [isNotFound, order]);

  if (loading) {
    return (
      <main className="py-8 sm:py-12 min-h-[calc(100vh-140px)]">
        <Container className="max-w-4xl space-y-8">
          <div className="rounded-xl border border-border bg-card p-6 sm:p-8 text-center space-y-4 shadow-xs">
            <div className="flex justify-center">
              <Skeleton className="h-16 w-16 rounded-full" />
            </div>
            <div className="space-y-2 max-w-sm mx-auto">
              <Skeleton className="h-8 w-3/4 mx-auto" />
              <Skeleton className="h-4 w-1/2 mx-auto" />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2 space-y-4">
              <Skeleton className="h-48 w-full rounded-lg" />
            </div>
            <div className="space-y-4">
              <Skeleton className="h-32 w-full rounded-lg" />
              <Skeleton className="h-40 w-full rounded-lg" />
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
          <h1 className="text-xl font-bold text-foreground">{t('notFound')}</h1>
          <p className="text-sm text-muted-foreground">{t('notFoundDesc')}</p>
          <div className="pt-2">
            <Link
              href={`/${locale}/account/orders`}
              className="inline-flex h-11 min-h-[44px] items-center justify-center rounded-full border border-border bg-background px-6 text-sm font-semibold text-foreground hover:bg-muted transition-colors shadow-xs"
            >
              {t('viewOrders')}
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
          <h1 className="text-lg font-bold text-foreground">{error ?? 'Something went wrong'}</h1>
          <Button onClick={() => void loadData()} variant="outline">
            Try again
          </Button>
        </Container>
      </main>
    );
  }

  const placedDate = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(new Date(order.placedAt));

  return (
    <main className="py-8 sm:py-12 min-h-[calc(100vh-140px)]">
      <Container className="max-w-4xl space-y-8">
        <FadeIn className="space-y-8">
          {/* Success Header with Motion Burst */}
          <div className="rounded-xl border border-border bg-card p-6 sm:p-8 text-center space-y-4 shadow-xs">
            <div className="flex justify-center">
              <SuccessCheckBurst size={64} />
            </div>

            <div className="space-y-1">
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
                {t('heading')}
              </h1>
              <p className="text-sm text-muted-foreground">
                {buyerEmail
                  ? t('subheading', { email: buyerEmail })
                  : 'Your order has been placed and confirmed.'}
              </p>
            </div>

            <div className="inline-flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground pt-2 border-t border-border/60">
              <span className="font-mono font-bold text-foreground">
                {t('orderNumber', { orderNumber: order.orderNumber })}
              </span>
              <span>•</span>
              <span>{t('placedAt', { date: placedDate })}</span>
            </div>
          </div>

          {/* Action Links */}
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              href={`/${locale}`}
              className="inline-flex h-11 min-h-[44px] items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors shadow-xs"
            >
              {t('continueShopping')}
            </Link>
            <Link
              href={`/${locale}/account/orders`}
              className="inline-flex h-11 min-h-[44px] items-center justify-center rounded-full border border-border bg-background px-6 text-sm font-semibold text-foreground hover:bg-muted transition-colors shadow-xs"
            >
              {t('viewOrders')}
            </Link>
          </div>

          {/* Order Details Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Left 2 Cols: Sub-orders / Items */}
            <div className="md:col-span-2 space-y-4">
              <h2 className="text-base font-bold text-foreground">{t('itemsOrdered')}</h2>

              {order.subOrders.map((sub, idx) => (
                <div
                  key={sub.id}
                  className="rounded-lg border border-border bg-card p-5 space-y-4 shadow-xs"
                >
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <span className="text-xs font-semibold text-foreground">
                      {t('soldBy', { sellerName: sub.sellerName })}
                    </span>
                    {order.subOrders.length > 1 && (
                      <span className="text-xs text-muted-foreground font-medium">
                        {t('shipmentCount', {
                          current: idx + 1,
                          total: order.subOrders.length,
                        })}
                      </span>
                    )}
                  </div>

                  <div className="divide-y divide-border/60">
                    {sub.lines.map((line) => (
                      <div key={line.id} className="py-3 first:pt-0 last:pb-0 flex gap-4">
                        <div className="h-16 w-16 rounded-md bg-muted shrink-0 overflow-hidden border border-border/40">
                          <ResponsiveImage
                            fileKey={line.mediaKey}
                            alt={line.title}
                            className="h-full w-full object-contain"
                          />
                        </div>

                        <div className="flex-1 min-w-0 space-y-1">
                          <p className="text-sm font-semibold text-foreground line-clamp-2">
                            {line.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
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
                          <span className="text-sm font-bold text-foreground">
                            {formatMoney(line.lineTotalMinor, order.currency, locale)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Right Col: Shipping & Payment Summary */}
            <div className="space-y-4">
              {/* Shipping Address */}
              <div className="rounded-lg border border-border bg-card p-5 shadow-xs space-y-2">
                <h3 className="text-sm font-bold text-foreground border-b border-border pb-2">
                  {t('shippingTo')}
                </h3>
                <div className="text-xs text-muted-foreground space-y-0.5 pt-1">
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
              <div className="rounded-lg border border-border bg-card p-5 shadow-xs space-y-3">
                <h3 className="text-sm font-bold text-foreground border-b border-border pb-2">
                  {t('paymentSummary')}
                </h3>

                <div className="space-y-2 text-xs">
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

                  <div className="border-t border-border pt-2 flex justify-between text-sm font-bold">
                    <span className="text-foreground">{t('total')}</span>
                    <span className="text-primary text-base font-extrabold">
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
