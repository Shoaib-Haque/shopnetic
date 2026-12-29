'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, AlertCircle, MessageSquare } from 'lucide-react';
import { formatMoney, type BuyerCancelReason, type OrderDetailView } from '@shopnetic/contracts';
import { VolumePriceNote } from '@/features/cart/components/volume-price-note';
import { Button, StatusBadge, ResponsiveImage, Skeleton, Spinner, notify } from '@shopnetic/ui';
import { useBuyerLiveUpdates } from '@/features/realtime/use-buyer-live-updates';
import { startBuyerOrderThread } from '@/features/messaging/messaging-api';
import { FadeIn } from '@shopnetic/ui/motion';
import { Container } from '@/components/layout/container';
import { arrivedLines } from '../arrived-lines';
import { cancelParcel, fetchOrder } from '../order-api';
import { PARCEL_TONE, dateTime } from '../order-status';
import { useOnline } from '../use-online';
import { CancelParcelDialog, type CancelTarget } from './cancel-parcel-dialog';
import { ParcelHistory, ParcelSteps } from './parcel-progress';
import { OrderCheckNotice } from './order-check-notice';
import { OrderStatusBadge } from './order-status-badge';
import { ParcelDocuments } from './parcel-documents';
import { DeliverBy } from './deliver-by';
import { CarrierLine, DeliveryCode, OrderBoxes } from './order-boxes';
import { CashNotice, ParcelNotice } from './parcel-notice';
import { ReviewFormModal } from '@/features/reviews/review-modal';
import { DigitalPart, digitalPartState } from '@/features/digital/components/digital-part';
import { OpenDisputeModal } from '@/features/reviews/dispute-modal';
import { OrderWalletRows, PaymentMethodLabel } from './order-wallet-rows';
import { OrderDiscountRows, OrderShippingDiscountRow } from './order-discount-rows';
import { LineBuyAgainButton } from '@/features/reco/components/line-buy-again-button';
import { linePictureClass } from '@/features/redesign/aisle-palette';
import { LineDepartment } from '@/features/redesign/components/line-department';

export function OrderDetailView({ locale, orderNumber }: { locale: string; orderNumber: string }) {
  const t = useTranslations('orders.detail');
  const tDigital = useTranslations('common.digital');
  const tStatus = useTranslations('orders.status');
  const [order, setOrder] = useState<OrderDetailView | null>(null);
  const [loading, setLoading] = useState(true);
  const [isNotFound, setIsNotFound] = useState(false);
  const [error, setError] = useState<'load' | 'offline' | null>(null);
  const [cancelling, setCancelling] = useState<CancelTarget | null>(null);
  const [reviewingLine, setReviewingLine] = useState<{
    productId: string;
    variantId: string;
  } | null>(null);
  const [disputingParcel, setDisputingParcel] = useState<{
    subOrderId: string;
    sellerName: string;
    returnHref: string | null;
    digitalHref: string | null;
  } | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [messagingParcelId, setMessagingParcelId] = useState<string | null>(null);
  const router = useRouter();
  // State is too late for a second click in the same moment.
  const sending = useRef(false);
  const online = useOnline();

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsNotFound(false);
    try {
      const found = await fetchOrder(orderNumber);
      setOrder(found);
      setIsNotFound(found === null);
    } catch {
      setError(navigator.onLine ? 'load' : 'offline');
    } finally {
      setLoading(false);
    }
  }, [orderNumber]);

  const closeDialog = () => {
    setCancelling(null);
    setCancelError(null);
  };

  async function submitCancel(
    { parcel, box }: CancelTarget,
    reason: BuyerCancelReason,
    note: string,
  ) {
    if (!order || sending.current) return;
    sending.current = true;
    setBusy(true);
    setCancelError(null);
    const result = await cancelParcel(order.orderNumber, parcel.id, {
      expectedUpdatedAt: parcel.updatedAt,
      reason,
      ...(note ? { note } : {}),
      ...(box ? { boxId: box.id } : {}),
    });
    if ('order' in result) {
      setOrder(result.order);
      closeDialog();
      const key =
        parcel.walletPaidMinor > 0
          ? 'cancel.doneWallet'
          : order.paymentMethodType === 'card'
            ? 'cancel.done'
            : 'cancel.doneCod';
      notify.saved(
        box ? t('cancel.doneBox', { no: box.boxNo }) : t(key, { seller: parcel.sellerName }),
      );
    } else if (result.error === 'changed' || result.error === 'notAllowed') {
      // The page shows an old state: load the new one, the dialog no longer fits.
      const fresh = await fetchOrder(order.orderNumber).catch(() => null);
      if (fresh) setOrder(fresh);
      closeDialog();
      notify.error(t(`errors.${result.error}`));
    } else {
      setCancelError(result.error === 'offline' ? t('offline') : t(`errors.${result.error}`));
    }
    sending.current = false;
    setBusy(false);
  }

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const readAgain = useCallback(async () => {
    const fresh = await fetchOrder(orderNumber).catch(() => null);
    if (fresh) setOrder(fresh);
  }, [orderNumber]);
  useBuyerLiveUpdates('order.updated', 'orderNumber', orderNumber, readAgain);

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
          <h1 className="text-h3 text-foreground">
            {error === 'offline' ? t('offline') : t('errorLoad')}
          </h1>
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
  const isCard = order.paymentMethodType === 'card';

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
              <h1 className="aisle-h1-code text-h1 tabular-nums text-foreground">
                {t('orderNumber', { orderNumber: order.orderNumber })}
              </h1>
              <p className="text-caption text-muted-foreground">
                {t('placedOn', { date: dateTime(order.placedAt, locale) })}
              </p>
            </div>

            <OrderStatusBadge
              status={order.status}
              allDigital={allDigital}
              isBeingChecked={order.isBeingChecked}
              className="self-start sm:self-auto"
            />
          </div>

          {order.isBeingChecked ? <OrderCheckNotice /> : null}

          {/* Details Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Left 2 Cols: Sub-orders / Lines */}
            <div className="md:col-span-2 space-y-4">
              <h2 className="text-h3 text-foreground">{t('itemsOrdered')}</h2>

              {order.subOrders.map((sub, idx) => (
                <div key={sub.id} className="rounded-card bg-surface p-5 space-y-4 shadow-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                    <div>
                      <h3 className="text-caption font-semibold text-foreground">
                        {t('soldBy', { sellerName: sub.sellerName })}
                      </h3>
                      {sub.kind === 'digital' ? (
                        <p className="text-caption text-muted-foreground">
                          {tDigital('part.title')}
                        </p>
                      ) : (
                        <DeliverBy parcel={sub} locale={locale} />
                      )}
                      {order.subOrders.length > 1 && (
                        <p className="text-caption text-muted-foreground">
                          {t('shipmentCount', {
                            current: idx + 1,
                            total: order.subOrders.length,
                          })}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {sub.replacementOfReturnNumber ? (
                        <StatusBadge tone="neutral" data-testid="replacement-badge">
                          {t('replacementBadge')}
                        </StatusBadge>
                      ) : null}
                      {sub.late ? <StatusBadge tone="danger">{t('late')}</StatusBadge> : null}
                      {order.isBeingChecked && sub.status === 'pending' ? (
                        // plan/55: the seller cannot start yet, so not "Waiting for seller".
                        <StatusBadge tone="warning">{tStatus('being_checked')}</StatusBadge>
                      ) : sub.kind === 'digital' ? (
                        <StatusBadge tone={PARCEL_TONE[sub.status]}>
                          {tDigital(`part.status.${digitalPartState(sub)}`)}
                        </StatusBadge>
                      ) : (
                        <StatusBadge tone={PARCEL_TONE[sub.status]}>
                          {t(`parcelStatus.${sub.status}`)}
                        </StatusBadge>
                      )}
                    </div>
                  </div>

                  {/* plan/51 DG3: no steps, boxes or delivery notes for a digital part. */}
                  {sub.kind === 'digital' ? (
                    <DigitalPart sub={sub} orderNumber={order.orderNumber} locale={locale} />
                  ) : null}

                  {/* One strip cannot tell the truth about several boxes; each has its own status. */}
                  {sub.kind === 'digital' || sub.boxes.length > 1 ? null : (
                    <ParcelSteps parcel={sub} placedAt={order.placedAt} locale={locale} />
                  )}
                  {sub.kind === 'digital' ? null : (
                    <ParcelNotice
                      parcel={sub}
                      isCard={isCard}
                      currency={order.currency}
                      locale={locale}
                    />
                  )}

                  {sub.kind === 'digital' || (isCard && !sub.replacementOfReturnNumber) ? null : (
                    <CashNotice parcel={sub} currency={order.currency} locale={locale} />
                  )}

                  {sub.pointsEarned ? (
                    <p className="text-caption font-medium text-success">
                      {t('pointsEarned', { points: sub.pointsEarned })}
                    </p>
                  ) : null}

                  {sub.kind === 'digital' ? null : sub.boxes.length > 1 ? (
                    <OrderBoxes
                      parcel={sub}
                      currency={order.currency}
                      locale={locale}
                      disabled={!online || busy}
                      onCancel={(box) => setCancelling({ parcel: sub, box })}
                    />
                  ) : (
                    <>
                      {sub.boxes[0] ? <CarrierLine box={sub.boxes[0]} locale={locale} /> : null}
                      {sub.deliveryCode ? <DeliveryCode code={sub.deliveryCode} /> : null}
                    </>
                  )}

                  <div className="divide-y divide-border/60">
                    {sub.lines.map((line) => (
                      <div key={line.id} className="py-3 first:pt-0 last:pb-0 flex flex-wrap gap-4">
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
                          <VolumePriceNote
                            volumeBps={line.volumeBps}
                            listUnitPriceMinor={line.listUnitPriceMinor}
                            locale={locale}
                            currency={order.currency}
                          />
                          {line.campaignEntryId && line.campaignName ? (
                            <p className="text-caption font-medium text-primary">
                              {t('campaignSaving', { name: line.campaignName })}
                            </p>
                          ) : null}
                        </div>

                        <div className="text-right shrink-0 space-y-2">
                          <span className="block text-body-sm font-bold text-foreground">
                            {formatMoney(line.lineTotalMinor, order.currency, locale)}
                          </span>
                          {line.dealDiscountMinor > 0 ? (
                            <span className="block text-caption font-semibold text-success">
                              {t('dealSaving', {
                                amount: formatMoney(line.dealDiscountMinor, order.currency, locale),
                              })}
                            </span>
                          ) : null}
                        </div>

                        {/* Own row, so two buttons never push the price off a phone screen. */}
                        <div className="flex w-full flex-wrap justify-end gap-2 empty:hidden">
                          {sub.kind === 'digital' ? null : (
                            // plan/52 RC-T30: one more of the same offer.
                            <LineBuyAgainButton offerId={line.offerId} title={line.title} />
                          )}
                          {arrivedLines(sub).some((l) => l.id === line.id) ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="min-h-11"
                              onClick={() =>
                                setReviewingLine({
                                  productId: line.productId,
                                  variantId: line.variantId,
                                })
                              }
                            >
                              {t('writeReview')}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Points have their own row (plan/34 LP7). */}
                  {sub.platformDiscountMinor + sub.sellerDiscountMinor - sub.pointsDiscountMinor >
                  0 ? (
                    <div className="flex justify-between border-t border-border/60 pt-2 text-caption font-medium text-success">
                      <span>{t('parcelDiscount')}</span>
                      <span>
                        -
                        {formatMoney(
                          sub.platformDiscountMinor +
                            sub.sellerDiscountMinor -
                            sub.pointsDiscountMinor,
                          order.currency,
                          locale,
                        )}
                      </span>
                    </div>
                  ) : null}

                  {sub.pointsDiscountMinor > 0 ? (
                    <div className="flex justify-between border-t border-border/60 pt-2 text-caption font-medium text-success">
                      <span>{t('parcelPoints')}</span>
                      <span>-{formatMoney(sub.pointsDiscountMinor, order.currency, locale)}</span>
                    </div>
                  ) : null}

                  {sub.shippingDiscountMinor > 0 ? (
                    <div className="flex justify-between border-t border-border/60 pt-2 text-caption font-medium text-success">
                      <span>{t('parcelShippingDiscount')}</span>
                      <span>-{formatMoney(sub.shippingDiscountMinor, order.currency, locale)}</span>
                    </div>
                  ) : null}

                  {sub.kind === 'digital' ? null : (
                    <ParcelHistory events={order.events} parcelId={sub.id} locale={locale} />
                  )}

                  <ParcelDocuments
                    orderNumber={order.orderNumber}
                    documents={sub.documents ?? []}
                    documentStatus={sub.documentStatus ?? 'none'}
                    locale={locale}
                    online={online}
                  />

                  {(sub.returns?.length ?? 0) > 0 ? (
                    <div className="border-t border-border pt-3 space-y-1.5">
                      <p className="text-caption font-semibold text-muted-foreground">
                        {t('parcelReturnsTitle')}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {sub.returns!.map((ret) => (
                          <Link
                            key={ret.id}
                            href={`/${locale}/account/returns/${encodeURIComponent(ret.returnNumber)}`}
                            className="inline-flex min-h-11 items-center rounded-control border border-border px-3 py-1.5 text-caption font-medium text-primary hover:bg-muted"
                          >
                            {t('viewReturn', { number: ret.returnNumber })}
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      disabled={!online || busy || messagingParcelId !== null}
                      onClick={() => {
                        if (messagingParcelId !== null) return;
                        setMessagingParcelId(sub.id);
                        void startBuyerOrderThread(sub.id)
                          .then((thread) => {
                            router.push(
                              `/${locale}/account/messages?threadId=${encodeURIComponent(thread.id)}`,
                            );
                          })
                          .catch(() => {
                            notify.error(t('messageSellerError'));
                            setMessagingParcelId(null);
                          });
                      }}
                    >
                      {messagingParcelId === sub.id ? (
                        <Spinner className="mr-1.5 h-4 w-4" />
                      ) : (
                        <MessageSquare className="mr-1.5 h-4 w-4" aria-hidden="true" />
                      )}
                      {t('messageSeller')}
                    </Button>
                    {sub.canReturn ? (
                      <Link
                        href={`/${locale}/account/orders/${encodeURIComponent(order.orderNumber)}/parcels/${encodeURIComponent(sub.id)}/return`}
                        className="inline-flex min-h-11 items-center justify-center rounded-control border border-border bg-surface px-4 text-body-sm font-medium text-foreground hover:bg-muted"
                      >
                        {t('returnOrReplace')}
                      </Link>
                    ) : null}
                    {sub.canDispute ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11"
                        disabled={!online || busy}
                        onClick={() =>
                          setDisputingParcel({
                            subOrderId: sub.id,
                            sellerName: sub.sellerName,
                            returnHref: sub.canReturn
                              ? `/${locale}/account/orders/${encodeURIComponent(order.orderNumber)}/parcels/${encodeURIComponent(sub.id)}/return`
                              : null,
                            digitalHref:
                              sub.kind === 'digital' ? `/${locale}/account/downloads` : null,
                          })
                        }
                      >
                        {t('openDispute')}
                      </Button>
                    ) : null}
                    {sub.paidNoCancel ? (
                      <p className="w-full text-caption text-muted-foreground">
                        {t('cancel.paidNoCancel')}
                      </p>
                    ) : null}
                    {sub.canCancel ? (
                      <Button
                        variant="outline"
                        className="min-h-11"
                        disabled={!online || busy}
                        aria-label={t('cancel.buttonNamed', { seller: sub.sellerName })}
                        onClick={() => setCancelling({ parcel: sub, box: null })}
                      >
                        {t('cancel.button')}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            {/* Right Col: Address & Payment Summary */}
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
      </Container>

      <CancelParcelDialog
        target={cancelling}
        isCard={isCard}
        hasOthers={order.subOrders.length > 1}
        busy={busy}
        error={cancelError}
        onClose={closeDialog}
        onCancelParcel={(target, reason, note) => void submitCancel(target, reason, note)}
      />

      {reviewingLine ? (
        <ReviewFormModal
          open={Boolean(reviewingLine)}
          onOpenChange={(v) => {
            if (!v) setReviewingLine(null);
          }}
          productId={reviewingLine.productId}
          variantId={reviewingLine.variantId}
          onSaved={() => setReviewingLine(null)}
        />
      ) : null}

      {disputingParcel ? (
        <OpenDisputeModal
          open={Boolean(disputingParcel)}
          onOpenChange={(v) => {
            if (!v) setDisputingParcel(null);
          }}
          subOrderId={disputingParcel.subOrderId}
          sellerName={disputingParcel.sellerName}
          returnHref={disputingParcel.returnHref}
          digitalHref={disputingParcel.digitalHref}
        />
      ) : null}
    </main>
  );
}
