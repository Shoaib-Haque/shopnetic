import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { formatMoney } from '@shopnetic/contracts';
import { SuccessCheckBurst, ResponsiveImage } from '@shopnetic/ui';
import { Container } from '@/components/layout/container';
import { fetchServerOrder, fetchServerBuyerEmail } from '@/features/checkout/order-fetch';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Props = {
  params: Promise<{ locale: string; orderNumber: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { orderNumber } = await params;
  return {
    title: `Order ${orderNumber} Confirmed | Shopnetic`,
    robots: { index: false, follow: false },
  };
}

export default async function OrderConfirmationPage({ params }: Props) {
  const { locale, orderNumber } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'orders.confirmation' });

  const [order, buyerEmail] = await Promise.all([
    fetchServerOrder(orderNumber),
    fetchServerBuyerEmail(),
  ]);

  if (!order) {
    notFound();
  }

  const placedDate = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(new Date(order.placedAt));

  return (
    <main className="py-8 sm:py-12 min-h-[calc(100vh-140px)]">
      <Container className="max-w-4xl space-y-8">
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
                : `We sent a confirmation email for your order.`}
            </p>
          </div>

          <div className="inline-flex items-center gap-3 rounded-full bg-muted/60 px-4 py-1.5 text-xs font-semibold text-foreground">
            <span>{t('orderNumber', { orderNumber: order.orderNumber })}</span>
            <span>•</span>
            <span>{t('placedAt', { date: placedDate })}</span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-4">
            <Link
              href={`/${locale}/search`}
              className="inline-flex h-11 min-h-[44px] items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors shadow-xs"
            >
              {t('continueShopping')}
            </Link>
            <Link
              href={`/${locale}/account/orders`}
              className="inline-flex h-11 min-h-[44px] items-center justify-center rounded-full border border-border bg-background px-6 text-sm font-semibold text-foreground hover:bg-muted transition-colors"
            >
              {t('viewOrders')}
            </Link>
          </div>
        </div>

        {/* Order Details Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Column: SubOrders and Items */}
          <div className="lg:col-span-8 space-y-6">
            <h2 className="text-lg font-bold text-foreground">{t('itemsOrdered')}</h2>

            <div className="space-y-4">
              {order.subOrders.map((subOrder) => (
                <div
                  key={subOrder.id}
                  className="rounded-lg border border-border bg-card p-5 space-y-4 shadow-xs"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-border pb-3 text-xs gap-1">
                    <span className="font-bold text-foreground text-sm">
                      {t('soldBy', { sellerName: subOrder.sellerName })}
                    </span>
                    <span className="text-muted-foreground font-medium">
                      {t('shipsInDays', { days: subOrder.handlingDays })}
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
                              {t('qty', { qty: line.qty })} •{' '}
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

          {/* Right Column: Address & Summary */}
          <div className="lg:col-span-4 space-y-6">
            {/* Shipping Address */}
            <div className="rounded-lg border border-border bg-card p-5 shadow-xs space-y-2">
              <h3 className="text-sm font-bold text-foreground border-b border-border pb-2">
                {t('shippingTo')}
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

            {/* Payment Summary */}
            <div className="rounded-lg border border-border bg-card p-5 shadow-xs space-y-3">
              <h3 className="text-sm font-bold text-foreground border-b border-border pb-2">
                {t('paymentSummary')}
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
        </div>
      </Container>
    </main>
  );
}
