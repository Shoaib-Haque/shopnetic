'use client';

import { ClientRecoRails } from '@/features/reco/components/client-reco-rails';
import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { AlertCircle } from 'lucide-react';
import { formatMoney, type OrderDetailView } from '@shopnetic/contracts';
import { Button, ResponsiveImage, Skeleton, cn } from '@shopnetic/ui';
import { SuccessCheckBurst, FadeIn } from '@shopnetic/ui/motion';
import { Container } from '@/components/layout/container';
import { OrderWalletRows, PaymentMethodLabel } from './order-wallet-rows';
import { OrderDiscountRows, OrderShippingDiscountRow } from './order-discount-rows';
import { DeliverBy } from './deliver-by';
import { OrderCheckNotice } from './order-check-notice';
import { linePictureClass } from '@/features/redesign/aisle-palette';
import { LineDepartment } from '@/features/redesign/components/line-department';
import { AisleOrderTick } from '@/features/redesign/components/aisle-order-tick';

export function OrderConfirmationView({
  locale,
  orderNumber,
  aisles = false,
}: {
  locale: string;
  orderNumber: string;
  /** The redesign (plan/54): the thank-you is a colour band. */
  aisles?: boolean;
}) {
  const t = useTranslations('orders.confirmation');
  const tDetail = useTranslations('orders.detail');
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
      setError(t('errorLoad'));
    } finally {
      setLoading(false);
    }
  }, [orderNumber]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (isNotFound) {
      document.title = t('titleNotFound');
    } else if (order) {
      document.title = t('title', { orderNumber: order.orderNumber });
    }
  }, [isNotFound, order, t]);

  if (loading) {
    return (
      <main className="py-8 sm:py-12 min-h-[calc(100vh-140px)]">
        <Container className="max-w-4xl space-y-8">
          <div className="rounded-card bg-surface p-6 sm:p-8 text-center space-y-4 shadow-1">
            <div className="flex justify-center">
              <Skeleton variant="shimmer" className="h-16 w-16 rounded-full" />
            </div>
            <div className="space-y-2 max-w-sm mx-auto">
              <Skeleton variant="shimmer" className="h-8 w-3/4 mx-auto" />
              <Skeleton variant="shimmer" className="h-4 w-1/2 mx-auto" />
            </div>
          </div>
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
          <h1 className="text-h3 text-foreground">{error ?? t('errorGeneric')}</h1>
          <Button onClick={() => void loadData()} variant="outline">
            {t('tryAgain')}
          </Button>
        </Container>
      </main>
    );
  }

  // plan/51 DG3: nothing is shipped, so the address is the billing address.
  const allDigital =
    order.subOrders.length > 0 && order.subOrders.every((s) => s.kind === 'digital');
  // The order loads in the browser, so this is the reader's own time zone, as on the order page.
  const placedDate = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(order.placedAt));

  return (
    <main className={cn('min-h-[calc(100vh-140px)]', aisles ? 'pb-12' : 'py-8 sm:py-12')}>
      {/* Only once the order is found: never "thank you" above an error (plan/54 L20). */}
      {aisles ? (
        <section className="a-home mb-10 flex flex-wrap items-center gap-x-10 gap-y-6 bg-[var(--a)] px-[var(--gut)] py-14 text-[var(--on)]">
          <AisleOrderTick size={88} />
          <div className="min-w-0">
            <h1 className="aisle-heading max-w-[16ch] text-[clamp(2.4rem,6vw,5rem)]">
              {t('heading')}
            </h1>
            <p className="mt-3 break-words text-base">
              {buyerEmail ? t('subheading', { email: buyerEmail }) : t('subheadingPlaced')}
            </p>
            <p className="mt-3 font-semibold tabular-nums">
              {t('orderNumber', { orderNumber: order.orderNumber })} &middot;{' '}
              {t('placedAt', { date: placedDate })}
            </p>
          </div>
        </section>
      ) : null}
      <Container className="max-w-4xl space-y-8">
        <FadeIn className="space-y-8">
          {/* Success Header with Motion Burst */}
          {aisles ? null : (
            <div className="rounded-card bg-surface p-6 sm:p-8 text-center space-y-4 shadow-1">
              <div className="flex justify-center">
                <SuccessCheckBurst size={64} />
              </div>

              <div className="space-y-1">
                <h1 className="text-h1 text-foreground">{t('heading')}</h1>
                <p className="text-body-sm text-muted-foreground">
                  {buyerEmail ? t('subheading', { email: buyerEmail }) : t('subheadingPlaced')}
                </p>
              </div>

              {/* Order number in text-h2, tabular (plan/40 section 5.6). */}
              <div className="flex flex-col items-center gap-1 border-t border-border pt-4">
                <p className="text-h2 tabular-nums text-foreground">
                  {t('orderNumber', { orderNumber: order.orderNumber })}
                </p>
                <p className="text-body-sm text-muted-foreground">
                  {t('placedAt', { date: placedDate })}
                </p>
              </div>
            </div>
          )}

          {order.isBeingChecked ? <OrderCheckNotice /> : null}

          {/* Action Links */}
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              href={`/${locale}`}
              className="inline-flex h-11 min-h-[44px] items-center justify-center rounded-control bg-primary px-6 text-body-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors shadow-1"
            >
              {t('continueShopping')}
            </Link>
            <Link
              href={`/${locale}/account/orders`}
              className="inline-flex h-11 min-h-[44px] items-center justify-center rounded-control border border-border bg-background px-6 text-body-sm font-semibold text-foreground hover:bg-muted transition-colors shadow-1"
            >
              {t('viewOrders')}
            </Link>
          </div>

          {/* Order Details Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Left 2 Cols: Sub-orders / Items */}
            <div className="md:col-span-2 space-y-4">
              <h2 className="text-h3 text-foreground">{t('itemsOrdered')}</h2>

              {order.subOrders.map((sub, idx) => (
                <div key={sub.id} className="rounded-card bg-surface p-5 space-y-4 shadow-1">
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <div>
                      <span className="text-caption font-semibold text-foreground">
                        {t('soldBy', { sellerName: sub.sellerName })}
                      </span>
                      {sub.kind === 'digital' ? (
                        <p className="text-caption text-muted-foreground">{t('digitalPart')}</p>
                      ) : (
                        <DeliverBy parcel={sub} locale={locale} />
                      )}
                      {sub.boxes.some((b) => b.way === 'carrier') ? (
                        <p className="text-caption font-medium text-foreground">
                          {tDetail('carrier.by')}
                        </p>
                      ) : null}
                      {sub.boxes.length > 1 ? (
                        <p className="text-caption text-muted-foreground">
                          {tDetail('boxes.arrives', { count: sub.boxes.length })}
                        </p>
                      ) : null}
                    </div>
                    {order.subOrders.length > 1 && (
                      <span className="text-caption text-muted-foreground font-medium">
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
                        <div
                          className={`${linePictureClass(line.department)} h-16 w-16 rounded-control bg-muted shrink-0 overflow-hidden border border-border/40`}
                        >
                          <ResponsiveImage
                            fileKey={line.mediaKey}
                            alt={line.title}
                            className="h-full w-full object-contain"
                          />
                        </div>

                        <div className="flex-1 min-w-0 space-y-1">
                          <LineDepartment department={line.department} locale={locale} />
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
                          {line.campaignName ? (
                            <p className="text-caption font-medium text-primary">
                              {tDetail('campaignSaving', { name: line.campaignName })}
                            </p>
                          ) : null}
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

            {/* Right Col: Shipping & Payment Summary */}
            <div className="space-y-4">
              {/* Shipping Address */}
              <div className="rounded-card bg-surface p-5 shadow-1 space-y-2">
                <h3 className="text-body-sm font-bold text-foreground border-b border-border pb-2">
                  {allDigital ? t('billingTo') : t('shippingTo')}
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
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">{t('paymentMethod')}</span>
                    <span className="font-medium text-foreground">
                      <PaymentMethodLabel order={order} />
                    </span>
                  </div>
                  {order.paymentMethodType === 'cod' ? (
                    <p className="text-foreground">
                      {t('codHint', { count: order.subOrders.length })}
                    </p>
                  ) : null}

                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('subtotal')}</span>
                    <span className="font-medium text-foreground">
                      {formatMoney(order.itemsSubtotalMinor, order.currency, locale)}
                    </span>
                  </div>

                  <OrderDiscountRows order={order} locale={locale} />

                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('shipping')}</span>
                    <span className="font-medium text-foreground">
                      {allDigital
                        ? t('noShipping')
                        : order.shippingTotalMinor === 0
                          ? t('free')
                          : formatMoney(order.shippingTotalMinor, order.currency, locale)}
                    </span>
                  </div>

                  <OrderShippingDiscountRow order={order} locale={locale} />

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

                  <OrderWalletRows order={order} locale={locale} />
                </div>
              </div>
            </div>
          </div>
        </FadeIn>
        {/* plan/52 RC-T34: "Buyers of these items also got" at the bottom; absent without pairs. */}
        <ClientRecoRails
          query={{ surface: 'confirmation', orderNumber }}
          locale={locale}
          aisles={aisles}
          {...(aisles ? { className: 'aisle-inset' } : {})}
        />
      </Container>
    </main>
  );
}
