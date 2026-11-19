import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ArrowLeft, Clock, CheckCircle2 } from 'lucide-react';
import { formatMoney } from '@shopnetic/contracts';
import { StatusBadge, ResponsiveImage } from '@shopnetic/ui';
import { Container } from '@/components/layout/container';
import { fetchServerOrder } from '@/features/checkout/order-fetch';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Props = {
  params: Promise<{ locale: string; orderNumber: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { orderNumber } = await params;
  return {
    title: `Order ${orderNumber} Details | Shopnetic`,
    robots: { index: false, follow: false },
  };
}

export default async function AccountOrderDetailPage({ params }: Props) {
  const { locale, orderNumber } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'orders.detail' });
  const tConfirmation = await getTranslations({ locale, namespace: 'orders.confirmation' });

  const order = await fetchServerOrder(orderNumber);

  if (!order) {
    notFound();
  }

  const placedDate = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(new Date(order.placedAt));

  return (
    <main className="py-6 sm:py-10 min-h-[calc(100vh-140px)]">
      <Container className="max-w-4xl space-y-6">
        {/* Back Link */}
        <div>
          <Link
            href={`/${locale}/account/orders`}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors min-h-[44px]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t('backToOrders')}</span>
          </Link>
        </div>

        {/* Title Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-border pb-4 gap-2">
          <div className="space-y-0.5">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {t('orderNumber', { orderNumber: order.orderNumber })}
            </h1>
            <p className="text-xs text-muted-foreground">{t('placedOn', { date: placedDate })}</p>
          </div>

          <div>
            <StatusBadge tone="success">Placed</StatusBadge>
          </div>
        </div>

        {/* Order Timeline Block */}
        <div className="rounded-lg border border-border bg-card p-5 space-y-4 shadow-xs">
          <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
            <Clock className="h-4 w-4 text-primary" />
            <span>{t('timeline.heading')}</span>
          </h2>

          <div className="flex items-center gap-4 text-xs">
            {order.events.map((evt) => {
              const evtDate = new Intl.DateTimeFormat(locale, {
                dateStyle: 'short',
                timeStyle: 'short',
                timeZone: 'UTC',
              }).format(new Date(evt.createdAt));
              return (
                <div key={evt.id} className="flex items-center gap-2 text-foreground font-medium">
                  <CheckCircle2 className="h-4 w-4 text-success" />
                  <span>
                    {evt.type === 'placed' ? t('timeline.placed') : evt.type} ({evtDate})
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* SubOrders and Items */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-foreground">{tConfirmation('itemsOrdered')}</h2>

          <div className="space-y-4">
            {order.subOrders.map((subOrder) => (
              <div
                key={subOrder.id}
                className="rounded-lg border border-border bg-card p-5 space-y-4 shadow-xs"
              >
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-border pb-3 text-xs gap-1">
                  <span className="font-bold text-foreground text-sm">
                    {tConfirmation('soldBy', { sellerName: subOrder.sellerName })}
                  </span>
                  <span className="text-muted-foreground font-medium">
                    {tConfirmation('shipsInDays', { days: subOrder.handlingDays })}
                  </span>
                </div>

                <div className="divide-y divide-border/60">
                  {subOrder.lines.map((line) => {
                    const title = line.title;
                    return (
                      <div
                        key={line.id}
                        className="py-3 first:pt-0 last:pb-0 flex items-center gap-4"
                      >
                        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-md border border-border bg-muted/30">
                          <ResponsiveImage
                            fileKey={line.mediaKey}
                            alt={title}
                            className="h-full w-full object-contain"
                          />
                        </div>

                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-foreground line-clamp-2">
                            {title}
                          </p>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {tConfirmation('qty', { qty: line.qty })} •{' '}
                            {formatMoney(line.unitPriceMinor, order.currency, locale)}
                          </p>
                        </div>

                        <div className="text-right text-sm font-semibold text-foreground shrink-0">
                          {formatMoney(line.lineTotalMinor, order.currency, locale)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Address and Financial Totals */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div className="rounded-lg border border-border bg-card p-5 shadow-xs space-y-2">
            <h3 className="text-sm font-bold text-foreground border-b border-border pb-2">
              {tConfirmation('shippingTo')}
            </h3>
            <div className="text-xs text-muted-foreground space-y-0.5 pt-1">
              <p className="font-semibold text-foreground text-sm">
                {order.shippingAddress.fullName}
              </p>
              <p>{order.shippingAddress.line1}</p>
              {order.shippingAddress.line2 && <p>{order.shippingAddress.line2}</p>}
              <p>
                {order.shippingAddress.city}, {order.shippingAddress.state}{' '}
                {order.shippingAddress.postalCode}
              </p>
              {order.shippingAddress.phone && <p>{order.shippingAddress.phone}</p>}
            </div>
          </div>

          <div className="rounded-lg border border-border bg-card p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-foreground border-b border-border pb-2">
              {tConfirmation('paymentSummary')}
            </h3>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Items subtotal</span>
                <span className="font-medium text-foreground">
                  {formatMoney(order.itemsSubtotalMinor, order.currency, locale)}
                </span>
              </div>

              <div className="flex justify-between">
                <span className="text-muted-foreground">Shipping</span>
                <span className="font-medium text-foreground">
                  {order.shippingTotalMinor === 0
                    ? 'FREE'
                    : formatMoney(order.shippingTotalMinor, order.currency, locale)}
                </span>
              </div>

              <div className="flex justify-between">
                <span className="text-muted-foreground">Estimated tax</span>
                <span className="font-medium text-foreground">
                  {formatMoney(order.taxTotalMinor, order.currency, locale)}
                </span>
              </div>

              <div className="border-t border-border pt-2 flex justify-between text-sm font-bold">
                <span className="text-foreground">Grand Total</span>
                <span className="text-primary text-base font-extrabold">
                  {formatMoney(order.grandTotalMinor, order.currency, locale)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </Container>
    </main>
  );
}
